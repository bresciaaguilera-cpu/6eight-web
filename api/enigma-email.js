const { createHmac } = require("node:crypto");

const origins = new Set(["https://68inspired.com", "https://www.68inspired.com"]);
const riddle = [
  "Un billete está escondido en una de tres taquillas: 1, 2 o 3.",
  "La taquilla 1 dice «Está en la 2».",
  "La taquilla 2 dice «No está aquí».",
  "La taquilla 3 dice «No está en la 1».",
  "Solo una de las frases es verdadera. ¿Dónde está el billete?",
  "",
  "Pensad la respuesta antes de seguir leyendo.",
  "",
  "Solución: en la taquilla 1. Solo la frase de la taquilla 2 es verdadera. Si el billete estuviera en la 2 o en la 3, habría dos frases verdaderas.",
  "",
  "68Inspired",
].join("\n");

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  if (!origins.has(req.headers.origin)) return res.status(403).end();
  const input = req.body?.email;
  const email = typeof input === "string" ? input.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[^\s@<>(),;:]+$/.test(email)) {
    return res.status(400).end();
  }

  const secret = process.env.RESEND_API_KEY;
  const from = process.env.PERSONALIZED_EMAIL_FROM;
  if (!secret || !from || process.env.VERCEL_ENV !== "production") return res.status(503).end();

  const key = createHmac("sha256", secret).update(email).digest("hex");
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `68-enigma-${key}`,
      },
      body: JSON.stringify({ from, to: [email], subject: "Vuestro enigma gratis: las tres taquillas", text: riddle }),
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 429) return res.status(429).end();
    return res.status(response.ok ? 204 : 502).end();
  } catch {
    return res.status(502).end();
  }
};
