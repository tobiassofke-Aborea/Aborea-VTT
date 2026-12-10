// Supabase Edge Function "discord-token"
// Tauscht den Code aus der Discord-Anmeldung gegen ein Access Token und
// liefert die eigene Discord-ID mit.
//   - aus der Activity: { code }
//   - aus der Großansicht im Browser: { code, redirect_uri }
// Braucht die Secrets DISCORD_CLIENT_ID und DISCORD_CLIENT_SECRET.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// Nur diese Weiterleitungs-Adresse ist erlaubt (muss auch im Discord Developer Portal stehen)
const ERLAUBT = 'https://tobiassofke-aborea.github.io/Aborea-VTT/';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  try {
    const { code, redirect_uri } = await req.json();
    if (!code) return Response.json({ error: 'code fehlt' }, { status: 400, headers: CORS });
    if (redirect_uri && redirect_uri !== ERLAUBT) {
      return Response.json({ error: 'redirect_uri nicht erlaubt' }, { status: 400, headers: CORS });
    }

    const body = new URLSearchParams({
      client_id: Deno.env.get('DISCORD_CLIENT_ID') ?? '',
      client_secret: Deno.env.get('DISCORD_CLIENT_SECRET') ?? '',
      grant_type: 'authorization_code',
      code,
    });
    if (redirect_uri) body.set('redirect_uri', redirect_uri);

    const r = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const data = await r.json();
    if (!r.ok) return Response.json({ error: data }, { status: 400, headers: CORS });

    // Wer ist angemeldet?
    const u = await fetch('https://discord.com/api/users/@me', {
      headers: { Authorization: 'Bearer ' + data.access_token },
    });
    const user = u.ok ? await u.json() : null;

    return Response.json({
      access_token: data.access_token,
      user: user ? { id: user.id, username: user.username, global_name: user.global_name } : null,
    }, { headers: CORS });
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500, headers: CORS });
  }
});
