import express from 'express';
import cors from 'cors';

const app = express();

// Explicit CORS for Vercel (fixes preflight redirects)
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type']
}));
app.options('*', cors());

app.use(express.json({ limit: '10mb' }));

const PORT = process.env.PORT || 3000;

function buildMasterPrompt(user) {
  const { teacher, eduLevel, subject, problemCount, difficulty, topic, details } = user;
  const count = Math.min(30, Math.max(5, parseInt(problemCount) || 6));
  return `You are EduEngine AI. Generate an RPG-style interactive quiz in strict JSON format.

CONTEXT:
- Teacher: ${teacher}
- Education Level: ${eduLevel}
- Subject: ${subject}
- Topic: "${topic}"
- Difficulty: ${difficulty}
- Number of challenges: ${count}
- Teacher notes: "${details || 'None'}"

INSTRUCTIONS:
Create exactly ${count} multiple-choice questions. Each question is a "stage" with:
- "story": short narrative (1‑2 sentences)
- "question": educational question about "${topic}"
- "choices": array of 4 strings
- "correct": exact string matching the correct choice

Output ONLY valid JSON. No extra text. Format:
{
  "gameData": [
    { "story": "...", "question": "...", "choices": ["A","B","C","D"], "correct": "A" }
  ]
}`;
}

async function callGemini(userApiKey, prompt) {
  // ✅ Fixed model name – use gemini-1.5-pro (stable) or gemini-3.1-flash-exp
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent?key=${userApiKey}`;
  
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.7, maxOutputTokens: 4096 }
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini error ${response.status}: ${errText}`);
  }

  const data = await response.json();
  const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!raw) throw new Error('Empty response from Gemini');

  let jsonStr = raw.trim();
  const match = jsonStr.match(/```json\s*([\s\S]*?)\s*```/i) || jsonStr.match(/```\s*([\s\S]*?)\s*```/i);
  if (match) jsonStr = match[1];
  const first = jsonStr.indexOf('{');
  const last = jsonStr.lastIndexOf('}');
  if (first === -1 || last === -1) throw new Error('No JSON object found');
  jsonStr = jsonStr.substring(first, last + 1);

  const parsed = JSON.parse(jsonStr);
  if (!parsed.gameData || !Array.isArray(parsed.gameData)) throw new Error('Invalid gameData array');
  
  for (let i = 0; i < parsed.gameData.length; i++) {
    const s = parsed.gameData[i];
    if (!s.story || !s.question || !Array.isArray(s.choices) || s.choices.length !== 4 || !s.correct)
      throw new Error(`Invalid stage ${i+1}`);
    if (!s.choices.includes(s.correct))
      throw new Error(`Correct answer not in choices for stage ${i+1}`);
  }
  
  return parsed.gameData;
}

app.post('/generate-game', async (req, res) => {
  try {
    const { apiKey, teacher, eduLevel, subject, problemCount, difficulty, materialTopic, materialDetails } = req.body;
    
    if (!apiKey) return res.status(400).json({ error: 'Gemini API key is required' });
    if (!teacher || !materialTopic) return res.status(400).json({ error: 'Teacher name and topic are required' });

    const userInput = {
      teacher, eduLevel, subject, problemCount,
      difficulty, topic: materialTopic, details: materialDetails
    };

    const prompt = buildMasterPrompt(userInput);
    const gameData = await callGemini(apiKey, prompt);
    
    res.json({ success: true, gameData });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.listen(PORT, () => console.log(`Backend running on port ${PORT}`));
