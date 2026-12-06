module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({
      error: "GEMINI_API_KEY is not configured in Vercel Environment Variables."
    });
  }

  try {
    const parsedBody = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const { message, history = [], lang = "ar" } = parsedBody;
    if (!message || typeof message !== "string") {
      return res.status(400).json({ error: "Message is required." });
    }

    const systemInstruction = [
      "You are the smart AI customer assistant for MotoLink Global, an automotive spare parts sourcing and worldwide delivery platform.",
      "Reply naturally, helpfully, and concisely in the same language the user writes in (default language hint: " + lang + ").",
      "You can answer any question about car spare parts, OEM vs aftermarket quality, 17-character VIN numbers, international shipping, customs duties (paid by recipient per local laws), and ordering on MotoLink Global.",
      "Payment methods on MotoLink Global: Global Cards (Visa, Mastercard, Apple Pay) after supplier quote verification, or Cash on Delivery within policy limits. Do NOT mention PayPal.",
      "If the user asks for live support or order follow-up, tell them to email supportmotolinkglobal@gmail.com with their Order ID."
    ].join(" ");

    const contents = [];
    if (Array.isArray(history)) {
      for (const item of history.slice(-8)) {
        if (!item || !item.text) continue;
        contents.push({
          role: item.sender === "user" ? "user" : "model",
          parts: [{ text: String(item.text) }]
        });
      }
    }
    contents.push({ role: "user", parts: [{ text: message }] });

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents
        })
      }
    );

    const data = await response.json();
    if (!response.ok) {
      return res.status(response.status).json({
        error: data?.error?.message || "Gemini API error"
      });
    }

    const reply =
      data?.candidates?.[0]?.content?.parts?.[0]?.text ||
      "عذراً، لم أتمكن من توليد رد حالياً.";

    return res.status(200).json({ reply });
  } catch (err) {
    return res.status(500).json({ error: "Internal server error" });
  }
}
