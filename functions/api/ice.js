// Cloudflare Pages Function: /api/ice
// Mints short-lived WebRTC TURN/STUN credentials without exposing secrets to the browser.
//
// Supported free providers (configure via Cloudflare Pages -> Settings -> Environment variables):
//   Option A — Cloudflare Realtime TURN (1,000 GB/month free; requires billing profile on Cloudflare):
//     TURN_KEY_ID
//     TURN_KEY_API_TOKEN
//
//   Option B — Metered.ca Free Tier (20 GB/month free; NO credit card required):
//     METERED_APP_NAME   (e.g. "biliardino" -> https://biliardino.metered.live/api/v1/turn/credentials)
//     METERED_API_KEY    (from Metered dashboard)

const FALLBACK_STUN = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
    },
  });
}

async function fetchCloudflareTurn(env) {
  const keyId = env.TURN_KEY_ID?.trim();
  const token = env.TURN_KEY_API_TOKEN?.trim();
  if (!keyId || !token) return null;

  const res = await fetch(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ttl: 43200 }), // 12 hours
    }
  );

  if (!res.ok) {
    throw new Error(`Cloudflare TURN HTTP ${res.status}`);
  }

  const data = await res.json();
  const servers = Array.isArray(data?.iceServers)
    ? data.iceServers
    : data?.iceServers
      ? [data.iceServers]
      : [];

  if (!servers.length) {
    throw new Error('Cloudflare TURN returned empty iceServers');
  }

  return {
    provider: 'cloudflare-turn',
    hasTurn: true,
    iceServers: [...FALLBACK_STUN, ...servers],
  };
}

async function fetchMeteredTurn(env) {
  const apiKey = env.METERED_API_KEY?.trim();
  if (!apiKey) return null;

  const rawApp = (env.METERED_APP_NAME || '').trim();
  const host = rawApp
    ? (rawApp.includes('.') ? rawApp : `${rawApp}.metered.live`)
    : 'global.metered.live';

  const res = await fetch(
    `https://${host}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`,
    { method: 'GET' }
  );

  if (!res.ok) {
    throw new Error(`Metered TURN HTTP ${res.status}`);
  }

  const servers = await res.json();
  if (!Array.isArray(servers) || !servers.length) {
    throw new Error('Metered TURN returned empty iceServers');
  }

  return {
    provider: 'metered-turn',
    hasTurn: true,
    iceServers: [...FALLBACK_STUN, ...servers],
  };
}

export async function onRequestGet(context) {
  const { env } = context;

  try {
    const cf = await fetchCloudflareTurn(env);
    if (cf) return jsonResponse(cf);
  } catch (err) {
    console.error('[api/ice] Cloudflare TURN error:', err?.message || err);
  }

  try {
    const metered = await fetchMeteredTurn(env);
    if (metered) return jsonResponse(metered);
  } catch (err) {
    console.error('[api/ice] Metered TURN error:', err?.message || err);
  }

  return jsonResponse({
    provider: 'stun-only',
    hasTurn: false,
    iceServers: FALLBACK_STUN,
  });
}
