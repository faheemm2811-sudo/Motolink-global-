module.exports = async function handler(req, res) {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return res.status(500).json({
      error: "GEMINI_API_KEY is not configured in Vercel Environment Variables."
    });
  }

  const callGemini = async (payload) => {
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify(payload)
      }
    );
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data?.error?.message || "Gemini API error");
    }
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  };

  if (req.method === "GET") {
    if (req.query && req.query.test === "1") {
      try {
        const reply = await callGemini({
          contents: [{ role: "user", parts: [{ text: "Reply with OK" }] }]
        });
        return res.status(200).json({ ok: true, reply });
      } catch (err) {
        console.error("API_CHAT_TEST_ERR:", err.message || err);
        return res.status(500).json({ ok: false, error: err.message || "Gemini test failed" });
      }
    }
    return res.status(405).json({ error: "Method not allowed" });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const parsedBody = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const { mode = "chat", message, history = [], lang = "ar", imageBase64, mimeType, symptom, vehicle, mileage, part } = parsedBody;

    if (mode === "part_lookup") {
      if (!part || typeof part !== "string") {
        return res.status(400).json({ error: "Part name is required." });
      }
      const prompt = [
        `Vehicle/VIN context: "${String(vehicle || vin || "Unknown Vehicle").trim()}". Requested part: "${part.trim()}".`,
        "Identify the most accurate OEM or Tier-1 manufacturer part number (e.g., Denso, NGK, Bosch, Aisin, Genuine OEM code) for this vehicle and part, plus a realistic US/global online market price range in USD (never invent inflated dealer prices; if uncertain, give a realistic range like '$25 - $45'), realistic savings percentage vs dealer (e.g. '~45%' or '~55%'), weight class ('light' under 1kg vs 'medium' vs 'heavy'), and one concise genuine-vs-counterfeit verification tip.",
        "Respond ONLY with valid JSON (no markdown fences) in this exact shape:",
        '{"oemPartNumber":"","estMarketUsd":"","estSavingsPct":"","weightClass":"light","genuineTip":"","searchQuery":""}',
        `Write genuineTip concisely in ${lang === "ar" ? "formal Arabic" : "English"}. Put the exact OEM/Tier-1 part number + short English part name inside searchQuery for Amazon search.`
      ].join(" ");

      const raw = await callGemini({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 450 }
      });
      const parsed = extractJsonObject(raw) || {};
      return res.status(200).json({
        oemPartNumber: parsed.oemPartNumber || "",
        estMarketUsd: parsed.estMarketUsd || "",
        estSavingsPct: parsed.estSavingsPct || "~45%",
        weightClass: parsed.weightClass || "light",
        genuineTip: parsed.genuineTip || "",
        searchQuery: parsed.searchQuery || `${parsed.oemPartNumber || ""} ${part}`.trim()
      });
    }

    if (mode === "vision") {
      if (!imageBase64 || typeof imageBase64 !== "string") {
        return res.status(400).json({ error: "Image data is required." });
      }
      const prompt = [
        "Analyze this automotive image (it may be a vehicle registration card/mulkiya, windshield VIN plate, dealer/workshop paper quote or invoice, mechanic handwritten note, or a car spare part).",
        "Extract any 17-character VIN (uppercase alphanumeric, excluding I, O, Q) if clearly visible, and identify the main spare part name or OEM part number if shown.",
        "If the image is a dealer or workshop quotation/invoice listing one or more spare parts, set isQuote=true and list up to 5 parts in quoteItems with name, oemHint (exact OEM/manufacturer part number if inferable or empty), dealerPrice (price string from invoice or empty), and estSavingsPct (e.g. '~50%').",
        "Respond ONLY with valid JSON (no markdown fences) in this exact shape:",
        '{"vin":"","part":"","summary":"","isQuote":false,"quoteItems":[]}',
        `Write "summary" concisely in ${lang === "ar" ? "formal Arabic" : "English"}. If a single spare part is identified, write "part" in ${lang === "ar" ? "formal Arabic (e.g. مضخة المياه, وسادات المكابح الأمامية)" : "English"}. Leave missing fields as "".`
      ].join(" ");

      const raw = await callGemini({
        contents: [{
          role: "user",
          parts: [
            { text: prompt },
            { inlineData: { mimeType: mimeType || "image/jpeg", data: imageBase64 } }
          ]
        }],
        generationConfig: { responseMimeType: "application/json" }
      });

      let parsed = { vin: "", part: "", summary: "" };
      try {
        parsed = JSON.parse(raw.replace(/```json|```/g, "").trim());
      } catch (_) {
        parsed.summary = raw || "لم يتم استخراج بيانات واضحة من الصورة.";
      }
      return res.status(200).json(parsed);
    }

    if (mode === "diagnose") {
      if (!symptom || typeof symptom !== "string") {
        return res.status(400).json({ error: "Symptom description is required." });
      }
      const prompt = [
        "You are an expert automotive mechanic assistant for MotoLink Global.",
        vehicle ? `Vehicle: ${vehicle}.` : "",
        `Customer symptom: "${symptom}".`,
        "Diagnose the most likely cause concisely and suggest 2 to 4 specific spare parts that may need inspection or replacement.",
        "Respond ONLY with valid JSON (no markdown fences) in this exact shape:",
        '{"diagnosis":"","parts":[],"safetyNote":""}',
        `Use ${lang === "ar" ? "clear formal Arabic for diagnosis, parts (formal Arabic spare part names), and safetyNote" : "English"}. Always advise verifying with a certified mechanic before ordering safety-critical parts.`
      ].join(" ");

      const raw = await callGemini({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json" }
      });

      let parsed = { diagnosis: "", parts: [], safetyNote: "" };
      try {
        parsed = JSON.parse(raw.replace(/```json|```/g, "").trim());
      } catch (_) {
        parsed.diagnosis = raw || "يرجى فحص المركبة لدى فني مختص.";
      }
      return res.status(200).json(parsed);
    }

    if (mode === "mileage") {
      const kmNum = Number(String(mileage || "").replace(/[^0-9]/g, ""));
      if (!kmNum || kmNum < 1000) {
        return res.status(400).json({ error: "Valid mileage in km is required." });
      }
      const prompt = [
        "You are a preventive automotive maintenance advisor for MotoLink Global.",
        vehicle ? `Vehicle: ${vehicle}.` : "Vehicle: standard passenger car.",
        `Current odometer reading: ${kmNum} km.`,
        "Based on standard OEM maintenance intervals, list 2 to 3 critical parts that typically need inspection or replacement around this mileage, and 2 upcoming wear parts to watch next.",
        "Respond ONLY with valid JSON (no markdown fences) in this exact shape:",
        '{"summary":"","criticalParts":[],"upcomingParts":[],"safetyNote":""}',
        `Use ${lang === "ar" ? "clear formal Arabic for summary, criticalParts (formal Arabic spare part names), upcomingParts, and safetyNote" : "English"}. Keep it concise and advise confirming with a certified mechanic.`
      ].join(" ");

      const raw = await callGemini({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json" }
      });

      let parsed = { summary: "", criticalParts: [], upcomingParts: [], safetyNote: "" };
      try {
        parsed = JSON.parse(raw.replace(/```json|```/g, "").trim());
      } catch (_) {
        parsed.summary = raw || "يرجى مراجعة جدول الصيانة مع فني مختص.";
      }
      return res.status(200).json(parsed);
    }

    if (mode === "crossmatch") {
      if (!part || typeof part !== "string") {
        return res.status(400).json({ error: "Part name is required." });
      }
      const prompt = [
        "You are an automotive OEM cross-compatibility and parts-sourcing specialist for MotoLink Global (serving Bahrain/GCC and global buyers).",
        vehicle ? `Vehicle: ${vehicle}.` : "Vehicle: not specified (give general OEM group examples if relevant).",
        `Requested part: "${part}".`,
        "Identify 3 to 5 likely cheaper OEM-equivalent options: include both Tier-1 OEM manufacturers (e.g. Denso, Bosch, NGK, Aisin, Mahle, Brembo, Valeo, Motorcraft) AND shared-platform sister-brand vehicle models (e.g. Toyota for Lexus, VW/Audi for Porsche, Nissan for Infiniti, Chevy/GMC).",
        "Also classify the part shipping weight as 'light' (<=1 kg like sensors, coils, spark plugs, injectors, switches), 'medium' (1-3 kg like water pump, alternator), or 'heavy' (>3 kg like brake rotors, struts, bumpers).",
        "Respond ONLY with valid JSON (no markdown fences) in this exact shape:",
        '{"summary":"","weightClass":"light","matches":[{"brandModel":"","oemHint":"","estSavingsPct":"","searchQuery":""}],"safetyNote":""}',
        `Write "summary" and "safetyNote" in ${lang === "ar" ? "clear formal Arabic" : "English"}. ALWAYS include the exact OEM or Tier-1 brand part number (e.g. "Denso 234-4260" or "90919-02255") in "oemHint" and inside "searchQuery" so the Amazon link opens the exact matching part directly. Keep "estSavingsPct" short like "35%-55%" as an approximate illustrative range vs dealer prices. Always state in safetyNote that prices are approximate and the user must verify the exact OEM part number and live Amazon price + shipping before ordering.`
      ].join(" ");

      const raw = await callGemini({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json" }
      });

      let parsed = { summary: "", matches: [], safetyNote: "" };
      try {
        parsed = JSON.parse(raw.replace(/```json|```/g, "").trim());
      } catch (_) {
        parsed.summary = raw || "يرجى التحقق من رقم القطعة الأصلي (OEM) لمطابقة البدائل.";
      }
      return res.status(200).json(parsed);
    }

    if (!message || typeof message !== "string") {
      return res.status(400).json({ error: "Message is required." });
    }

    const systemInstruction = [
      "You are the smart AI customer assistant and mechanic advisor for MotoLink Global, an automotive spare parts sourcing platform.",
      "Reply naturally, helpfully, and concisely in the same language the user writes in (default language hint: " + lang + ").",
      "You can diagnose common car symptoms, suggest matching spare parts, explain OEM vs aftermarket quality, 17-character VIN numbers, and ordering on MotoLink Global.",
      "Payment methods on MotoLink Global: Direct purchase via Amazon (Visa, Mastercard, Apple Pay) or local quote request / Cash on Delivery within policy limits. Do NOT mention PayPal.",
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

    const reply = await callGemini({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents
    }) || "عذراً، لم أتمكن من توليد رد حالياً.";

    return res.status(200).json({ reply });
  } catch (err) {
    console.error("API_CHAT_ERR:", err.message || err);
    return res.status(500).json({ error: err.message || "Internal server error" });
  }
}
