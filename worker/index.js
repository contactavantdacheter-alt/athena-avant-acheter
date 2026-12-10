/**
 * ATHENA AI gateway — protected Cloudflare Worker.
 * This Worker intentionally fails closed until Access, D1, and pricing
 * configuration are supplied. Never put provider credentials in the PWA.
 */
const MAX_BODY_BYTES = 100_000;
const MAX_PROMPT_CHARS = 50_000;
const MAX_OUTPUT_TOKENS = 2_500;
const MONTHLY_LIMIT_CENTS = 500;
const SYSTEM_PROMPT = "Tu es ATHENA, assistant d'aide à l'analyse pré-achat immobilier. Sois prudent, factuel, distingue faits, déclarations, hypothèses et points à vérifier. Ne pose aucun diagnostic réglementaire ou structurel. N'invente aucune information. Rédige une synthèse interne détaillée puis une formulation client claire, mesurée et rassurante sans minimiser les risques.";


const ACCESS_ISSUER = "https://gentle-cherry-49ca.cloudflareaccess.com";
const ACCESS_AUDIENCE = "66865209825fed59f5185e8a67ca5e9f09ad31fa114cd3c430d1037444d6058e";
let accessJwksCache = { keys: null, expiresAt: 0 };

function decodeBase64Url(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function getAccessJwks() {
  if (accessJwksCache.keys && accessJwksCache.expiresAt > Date.now()) return accessJwksCache.keys;
  const response = await fetch(ACCESS_ISSUER + "/cdn-cgi/access/certs", {
    headers: { "Accept": "application/json" },
    cf: { cacheTtl: 300, cacheEverything: true }
  });
  if (!response.ok) throw new Error("Clés publiques Cloudflare Access indisponibles.");
  const data = await response.json();
  if (!Array.isArray(data.keys) || !data.keys.length) throw new Error("Clés publiques Cloudflare Access invalides.");
  accessJwksCache = { keys: data.keys, expiresAt: Date.now() + 5 * 60 * 1000 };
  return data.keys;
}

async function verifyAccessIdentity(request) {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return { error: "missing_access_header" };
  const parts = token.split(".");
  if (parts.length !== 3) return { error: "malformed_token" };

  let header, claims;
  try {
    header = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1])));
  } catch {
    return { error: "invalid_token_encoding" };
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string") return { error: "unexpected_signing_algorithm" };
  if (claims.iss !== ACCESS_ISSUER) return { error: "issuer_mismatch" };
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(ACCESS_AUDIENCE)) return { error: "audience_mismatch", received_audiences: audiences.filter(value => typeof value === "string"), expected_audience: ACCESS_AUDIENCE };
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(claims.exp) || claims.exp <= now) return { error: "token_expired_or_missing_exp" };
  if (Number.isFinite(claims.nbf) && claims.nbf > now) return { error: "token_not_yet_valid" };
  if (typeof claims.email !== "string" || !claims.email.trim()) return { error: "email_claim_missing" };

  const keys = await getAccessJwks();
  const jwk = keys.find(key => key.kid === header.kid && key.kty === "RSA" && key.alg === "RS256");
  if (!jwk) return { error: "signing_key_not_found" };
  const publicKey = await crypto.subtle.importKey(
    "jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]
  );
  const signedContent = new TextEncoder().encode(parts[0] + "." + parts[1]);
  const signature = decodeBase64Url(parts[2]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, signature, signedContent);
  return valid ? { email: claims.email } : { error: "signature_invalid" };
}

const json = (data, status = 200) => Response.json(data, {
  status,
  headers: { "Cache-Control": "no-store" }
});

function monthKey() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit"
  }).formatToParts(new Date());
  const year = parts.find(part => part.type === "year")?.value;
  const month = parts.find(part => part.type === "month")?.value;
  if (!year || !month) throw new Error("Impossible de déterminer le mois local.");
  return `${year}-${month}`;
}

function requiredPositiveNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function costCents(inputTokens, outputTokens, env) {
  const inputRate = requiredPositiveNumber(env.MISTRAL_INPUT_USD_PER_MILLION);
  const outputRate = requiredPositiveNumber(env.MISTRAL_OUTPUT_USD_PER_MILLION);
  const usdToEur = requiredPositiveNumber(env.USD_TO_EUR_MAX);
  if (!inputRate || !outputRate || !usdToEur) return null;
  // 15% safety margin covers small billing/rounding variations.
  const usd = (inputTokens * inputRate + outputTokens * outputRate) / 1_000_000;
  return Math.ceil(usd * usdToEur * 1.15 * 100);
}

async function reserveBudget(env, month, reservationId, cents) {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO athena_monthly_budget (month_key, limit_cents, spent_cents, reserved_cents) VALUES (?, ?, 0, 0)"
  ).bind(month, MONTHLY_LIMIT_CENTS).run();

  // D1 trigger increments the reserved balance in the same SQLite transaction
  // as this insert, and aborts the insert if the monthly cap would be exceeded.
  await env.DB.prepare(
    "INSERT INTO athena_ai_reservations (id, month_key, reserved_cents, status) VALUES (?, ?, ?, 'reserved')"
  ).bind(reservationId, month, cents).run();

  return await budgetSnapshot(env, month);
}

async function settleBudget(env, reservationId, reservedCents, actualCents) {
  if (!Number.isSafeInteger(actualCents) || actualCents < 0 || actualCents > reservedCents) {
    return false;
  }
  // D1 trigger moves reserved -> spent atomically with the reservation status.
  const result = await env.DB.prepare(
    "UPDATE athena_ai_reservations SET actual_cents = ?, status = 'settled', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'reserved' AND reserved_cents = ?"
  ).bind(actualCents, reservationId, reservedCents).run();
  if (result?.meta?.changes === 1) return true;

  // Idempotence: a previous successful settlement must not be reported as a failure.
  const existing = await env.DB.prepare(
    "SELECT status, actual_cents, reserved_cents FROM athena_ai_reservations WHERE id = ?"
  ).bind(reservationId).first();
  return existing?.status === "settled" &&
    existing?.reserved_cents === reservedCents &&
    existing?.actual_cents === actualCents;
}

async function budgetSnapshot(env, month) {
  const row = await env.DB.prepare(
    "SELECT limit_cents, spent_cents, reserved_cents FROM athena_monthly_budget WHERE month_key = ?"
  ).bind(month).first();
  return row || { limit_cents: MONTHLY_LIMIT_CENTS, spent_cents: 0, reserved_cents: 0 };
}

export default {
  async fetch(request, env, ctx) {
    // Static Assets' internal router does not forward the Access context.
    // Validate Cloudflare Access's signed JWT directly; never trust an email header alone.
    let identity = null;
    try { identity = await verifyAccessIdentity(request); }
    catch { return json({ error: "Échec de vérification Access.", diagnostic: "jwks_or_crypto_error" }, 401); }
    if (!identity || identity.error) return json({
      error: "Connexion Cloudflare Access obligatoire ou jeton invalide.",
      diagnostic: identity?.error || "unknown_auth_error",
      ...(identity?.received_audiences ? { received_audiences: identity.received_audiences, expected_audience: identity.expected_audience } : {})
    }, 401);
    const allowedEmail = (env.ACCESS_ALLOWED_EMAIL || "").trim().toLowerCase();
    const userEmail = (identity.email || "").trim().toLowerCase();
    if (!allowedEmail || !userEmail || userEmail !== allowedEmail) {
      return json({
        error: "Compte non autorisé.",
        diagnostic: !allowedEmail ? "allowed_email_not_configured" : !userEmail ? "email_claim_missing" : "email_mismatch",
        email_configured: Boolean(allowedEmail),
        email_received: Boolean(userEmail),
        email_matches: Boolean(allowedEmail && userEmail && userEmail === allowedEmail)
      }, 403);
    }

    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") {
      const aiConfigured = Boolean(
        env.DB && env.MISTRAL_API_KEY &&
        requiredPositiveNumber(env.MISTRAL_INPUT_USD_PER_MILLION) &&
        requiredPositiveNumber(env.MISTRAL_OUTPUT_USD_PER_MILLION) &&
        requiredPositiveNumber(env.USD_TO_EUR_MAX)
      );
      return json({
        status: "ok",
        access: "authenticated",
        ai: aiConfigured ? "ready-to-test" : "disabled-until-configured",
        checks: {
          database: Boolean(env.DB),
          mistralKey: Boolean(env.MISTRAL_API_KEY),
          inputRate: Boolean(requiredPositiveNumber(env.MISTRAL_INPUT_USD_PER_MILLION)),
          outputRate: Boolean(requiredPositiveNumber(env.MISTRAL_OUTPUT_USD_PER_MILLION)),
          exchangeRate: Boolean(requiredPositiveNumber(env.USD_TO_EUR_MAX))
        }
      });
    }
    if (url.pathname === "/budget" && request.method === "GET") {
      if (!env.DB) return json({ error: "Registre de budget D1 non configuré." }, 503);
      try {
        const snapshot = await budgetSnapshot(env, monthKey());
        return json({
          month: monthKey(),
          limitCents: snapshot.limit_cents,
          spentCents: snapshot.spent_cents,
          reservedCents: snapshot.reserved_cents,
          remainingCents: Math.max(0, snapshot.limit_cents - snapshot.spent_cents - snapshot.reserved_cents)
        });
      } catch {
        return json({ error: "Registre de budget indisponible. Analyse bloquée." }, 503);
      }
    }
    if (url.pathname !== "/analyze" || request.method !== "POST") {
      if ((request.method === "GET" || request.method === "HEAD") && env.ASSETS) {
        return env.ASSETS.fetch(request);
      }
      return json({ error: "Route inconnue." }, 404);
    }

    if (!env.DB || !env.MISTRAL_API_KEY) {
      return json({ error: "Service non configuré : aucun appel IA n'a été lancé." }, 503);
    }
    const inputRate = requiredPositiveNumber(env.MISTRAL_INPUT_USD_PER_MILLION);
    const outputRate = requiredPositiveNumber(env.MISTRAL_OUTPUT_USD_PER_MILLION);
    const usdToEur = requiredPositiveNumber(env.USD_TO_EUR_MAX);
    if (!inputRate || !outputRate || !usdToEur) {
      return json({ error: "Tarifs et conversion monétaire non configurés. Analyse bloquée sans coût." }, 503);
    }

    const declaredLength = Number(request.headers.get("Content-Length") || 0);
    if (declaredLength > MAX_BODY_BYTES) return json({ error: "Demande trop volumineuse." }, 413);
    let rawBody;
    try {
      rawBody = await request.text();
      if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) return json({ error: "Demande trop volumineuse." }, 413);
    } catch {
      return json({ error: "Corps de requête illisible." }, 400);
    }
    let body;
    try { body = JSON.parse(rawBody); } catch { return json({ error: "Corps JSON invalide." }, 400); }
    const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) return json({ error: "Le texte d'analyse est vide." }, 400);
    if (prompt.length > MAX_PROMPT_CHARS) return json({ error: "Le texte dépasse la limite autorisée." }, 413);

    // UTF-8 bytes are used as a deliberately conservative upper bound for
    // input tokens. If actual usage exceeds the reservation, keep it locked.
    const inputBytes = new TextEncoder().encode(SYSTEM_PROMPT + prompt).length + 512;
    const reserveCents = costCents(inputBytes, MAX_OUTPUT_TOKENS, env);
    if (reserveCents === null || reserveCents <= 0 || reserveCents > MONTHLY_LIMIT_CENTS) {
      return json({ error: "Impossible de calculer une réservation sûre. Analyse bloquée." }, 503);
    }

    const month = monthKey();
    const reservationId = crypto.randomUUID();
    let reservation;
    try {
      reservation = await reserveBudget(env, month, reservationId, reserveCents);
    } catch {
      let snapshot;
      try { snapshot = await budgetSnapshot(env, month); }
      catch { return json({ error: "Registre de budget indisponible. Analyse bloquée." }, 503); }
      const remaining = Math.max(0, snapshot.limit_cents - snapshot.spent_cents - snapshot.reserved_cents);
      if (remaining < reserveCents) {
        return json({
          error: "Plafond mensuel ATHENA de 5 € atteint ou réservation impossible.",
          limitCents: snapshot.limit_cents,
          spentCents: snapshot.spent_cents,
          reservedCents: snapshot.reserved_cents
        }, 429);
      }
      return json({ error: "Réservation impossible. Analyse bloquée par sécurité." }, 503);
    }

    try {
      const upstream = await fetch("https://api.mistral.ai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${env.MISTRAL_API_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: "mistral-small-latest",
          temperature: 0.2,
          max_tokens: MAX_OUTPUT_TOKENS,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: prompt }
          ]
        })
      });
      const result = await upstream.json().catch(() => ({}));
      if (!upstream.ok) {
        // A provider 4xx is an explicit rejection; release the reservation at zero cost.
        // Keep the reservation for 5xx because the provider-side outcome may be uncertain.
        if (upstream.status >= 400 && upstream.status < 500) {
          try { await settleBudget(env, reservationId, reserveCents, 0); } catch {}
        }
        const message = upstream.status === 402
          ? "Mistral demande des crédits API prépayés (HTTP 402). Aucun résultat IA n'a été généré."
          : "Mistral a refusé la demande. Vérifie les crédits, les autorisations et les paramètres.";
        return json({ error: message, providerStatus: upstream.status }, upstream.status);
      }
      const analysis = result?.choices?.[0]?.message?.content;
      const usage = result?.usage;
      if (typeof analysis !== "string" || !analysis.trim() ||
          !Number.isSafeInteger(usage?.prompt_tokens) ||
          !Number.isSafeInteger(usage?.completion_tokens)) {
        return json({ error: "Usage fournisseur absent ou réponse invalide. Réservation conservée par sécurité." }, 502);
      }

      const actualCents = costCents(usage.prompt_tokens, usage.completion_tokens, env);
      if (actualCents === null || actualCents > reserveCents) {
        return json({ error: "Coût réel supérieur à la réservation. Analyse non restituée et réservation conservée pour contrôle." }, 502);
      }
      let settled = false;
      let settlementError = null;
      try {
        settled = await settleBudget(env, reservationId, reserveCents, actualCents);
      } catch (error) {
        settlementError = error;
      }
      if (!settled) {
        // Keep the reservation locked, but return the already-paid-for result so
        // the app can display and save it. Never trigger an automatic retry.
        console.error("ATHENA_BUDGET_SETTLEMENT_FAILED", {
          reservationId,
          reservedCents: reserveCents,
          actualCents,
          errorName: settlementError?.name || "SettlementNotConfirmed"
        });
        return json({
          error: "Analyse reçue, mais régularisation du compteur en attente. Le résultat est disponible et la réservation reste bloquée pour contrôle. Ne relance pas l’analyse.",
          analysis,
          model: result.model || "mistral-small-latest",
          usage,
          costCents: actualCents,
          billingStatus: "settlement_pending"
        }, 503);
      }
      let snapshot = null;
      try { snapshot = await budgetSnapshot(env, month); } catch {}
      return json({
        analysis,
        model: result.model || "mistral-small-latest",
        usage,
        costCents: actualCents,
        budget: snapshot ? {
          month,
          limitCents: snapshot.limit_cents,
          spentCents: snapshot.spent_cents,
          reservedCents: snapshot.reserved_cents,
          remainingCents: Math.max(0, snapshot.limit_cents - snapshot.spent_cents - snapshot.reserved_cents)
        } : null
      });
    } catch {
      // Keep the reservation when provider or settlement outcome is uncertain.
      return json({ error: "Résultat incertain. Réservation conservée par sécurité ; réessaie uniquement après vérification." }, 502);
    }
  }
};
