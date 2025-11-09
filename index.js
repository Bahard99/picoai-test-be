import expressPkg from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import OpenAI from 'openai'
import axios from "axios"

dotenv.config()

const express = expressPkg.default || expressPkg
const app = express()

app.use(cors())
app.use(express.json())

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })

app.post('/api/recommendation', async (req, res) => {
    try {
        // Check query from frontend if exists
        const { query } = req.body
        if (!query) {
            return res.status(400).json({ error: "Missing query" })
        }

        // Ask LLM to extract the intent (category) and location
        const prompt = `
            User said: "${query}".
            Extract the type of place they are looking for (e.g., "restaurant", "burger", "museum")
            and the city or area name.
            Respond in JSON only with keys: { "category": "...", "location": "..." }
        `
        const completion = await openai.chat.completions.create({
            model: "gpt-4o-mini",
            temperature: 0,
            messages: [{ role: "system", content: "You are a location query parser." },
                        { role: "user", content: prompt }
                      ]
        })

        // Trim raw result from LLM
        let text = completion.choices[0]?.message?.content.trim() || ""
        console.log("Raw Text:", text)

        // Clean up Markdown code fences (like ```json ... ```)
        text = text.replace(/```json|```/g, "").trim()

        // Try to extract just the JSON array or object
        const jsonMatch = text.match(/\[[\s\S]*\]|\{[\s\S]*\}/)
        if (!jsonMatch) {
            console.error("No JSON found in:", text)
            return res.status(400).json({ error: "No valid JSON found", raw: text })
        }

        // Parsed json
        let data
        try {
            data = JSON.parse(jsonMatch[0])
        } catch (err) {
            console.error("JSON parse error:", err.message)
            console.error("Cleaned text:", jsonMatch[0])
            return res.status(400).json({ error: "Invalid JSON format", raw: text })
        }
        console.log("Parsed query:", data)

        // Search on openstreetmap for category and location from parsed data
        //Get coordinates of the location first (e.g. "Malang")
        const geoRes = await axios.get("https://photon.komoot.io/api/", {
            params: { q: data.location, limit: 1 },
            timeout: 5000,
        });

        if (!geoRes.data.features?.length) {
            throw new Error("Location not found");
        }

        const loc = geoRes.data.features[0];
        const lat = loc.geometry.coordinates[1];
        const lon = loc.geometry.coordinates[0];

        // Search for category (e.g. “bakso”) near that city’s coordinates
        const searchRes = await axios.get("https://photon.komoot.io/api/", {
            params: {
                q: data.category,
                lat,
                lon,
                limit: 10,
            },
            timeout: 8000,
        });
        console.log(searchRes.data.features)

        // Get data for list location from maps search results
        const listLocation = searchRes.data.features.map((f) => {
            // Safely build address (handle undefined values)
            const addressParts = [
                f.properties.street,
                f.properties.district,
                f.properties.city,
            ].filter(Boolean); // removes undefined or empty values

            const address = addressParts.join(", ");

            return {
                name: f.properties.name || "Unknown place",
                lat: f.geometry.coordinates[1],
                lng: f.geometry.coordinates[0],
                address,
                link: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${f.properties.name || ""} ${address}`)}`,
            };
        });

        return res.json(listLocation)
    } catch (err) {
        console.error(err)
        res.status(500).json({ success: false, message: 'Error getting location' })
    }
})

app.listen(process.env.PORT, () =>
    console.log(`🚀 Server running on port ${process.env.PORT}`)
)