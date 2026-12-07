/**
 * ATHENA AI gateway — Cloudflare Worker
 * Never expose MISTRAL_API_KEY in the PWA or repository.
 * Required Worker secrets: MISTRAL_API_KEY, ATHENA_ACCESS_TOKEN
 * Required variable: ALLOWED_ORIGIN (exact GitHub Pages origin)
 */
const json = (data, status = 200, origin = "") => new Response(JSON.stringify(data), {
  status,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...(origin ? {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Vary": "Origin"
    } : {})
  }
});

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    diff |= (a.charCodeAt(i % a.length) || 0) ^ (b.charCodeAt(i % b.length) || 0);
  }
  return diff === 0;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowedOrigin = env.ALLOWED_ORIGIN || "";
    if (!allowedOrigin || origin !== allowedOrigin) return json({ error: "Origine non autorisée." }, 403);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": allowedOrigin,
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
          "Access-Control-Max-Age": "86400",
          "Vary": "Origin"
        }
      });
    }

    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") {
      return json({ status: "ok", provider: "mistral", mode: "text-only" }, 200, allowedOrigin);
    }
    if (url.pathname !== "/analyze" || request.method !== "POST") {
      return json({ error: "Route inconnue." }, 404, allowedOrigin);
    }

    const suppliedToken = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!constantTimeEqual(suppliedToken, env.ATHENA_ACCESS_TOKEN)) {
      return json({ error: "Accès refusé." }, 401, allowedOrigin);
    }
    if (!env.MISTRAL_API_KEY) return json({ error: "La clé API Mistral n'est pas configurée côté serveur." }, 503, allowedOrigin);

    const declaredLength = Number(request.headers.get("Content-Length") || 0);
    const MAX_BODY_BYTES = 100000;
    if (declaredLength > MAX_BODY_BYTES) return json({ error: "Demande trop volumineuse." }, 413, allowedOrigin);

    let rawBody;
    try {
      rawBody = await request.text();
      if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) {
        return json({ error: "Demande trop volumineuse." }, 413, allowedOrigin);
      }
    } catch {
      return json({ error: "Corps de requête illisible." }, 400, allowedOrigin);
    }

    let body;
    try { body = JSON.parse(rawBody); }
    catch { return json({ error: "Corps JSON invalide." }, 400, allowedOrigin); }

    const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) return json({ error: "Le texte d'analyse est vide." }, 400, allowedOrigin);
    if (prompt.length > 50000) return json({ error: "Le texte dépasse la limite de 50 000 caractères." }, 413, allowedOrigin);

    try {
      const upstream = await fetch("https://api.mistral.ai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${env.MISTRAL_API_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: env.MISTRAL_MODEL || "mistral-small-latest",
          temperature: 0.2,
          max_tokens: 2500,
          messages: [
            { role: "system", content: "Tu es ATHENA, assistant d'aide à l'analyse pré-achat immobilier. Sois prudent, factuel, distingue faits, déclarations, hypothèses et points à vérifier. Ne pose aucun diagnostic réglementaire ou structurel. N'invente aucune information. Rédige une synthèse interne détaillée puis une formulation client claire, mesurée et rassurante sans minimiser les risques." },
            { role: "user", content: prompt }
          ]
        })
      });

      const result = await upstream.json().catch(() => ({}));
      if (!upstream.ok) {
        const status = upstream.status === 429 ? 429 : upstream.status >= 500 ? 502 : 400;
        return json({
          error: status === 429 ? "Limite temporaire du fournisseur IA atteinte." : "Le fournisseur IA a refusé la demande.",
          providerStatus: upstream.status
        }, status, allowedOrigin);
      }
      const analysis = result?.choices?.[0]?.message?.content;
      if (typeof analysis !== "string" || !analysis.trim()) {
        return json({ error: "Réponse IA vide ou non reconnue." }, 502, allowedOrigin);
      }
      return json({
        analysis,
        model: result.model || env.MISTRAL_MODEL || "mistral-small-latest",
        usage: result.usage || null
      }, 200, allowedOrigin);
    } catch {
      return json({ error: "Connexion au fournisseur IA impossible. Réessaie lorsque le réseau sera disponible." }, 502, allowedOrigin);
    }
  }
};
