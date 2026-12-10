// Supabase Edge Function "discord-token"
// Tauscht den Code aus der Discord-Activity gegen ein Access Token.
// Braucht die Secrets DISCORD_CLIENT_ID und DISCORD_CLIENT_SECRET.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  try {
    const { code } = await req.json();
    if (!code) return Response.json({ error: 'code fehlt' }, { status: 400, headers: CORS });

    const body = new URLSearchParams({
      client_id: Deno.env.get('DISCORD_CLIENT_ID') ?? '',
      client_secret: Deno.env.get('DISCORD_CLIENT_SECRET') ?? '',
      grant_type: 'authorization_code',
      code,
    });

    const r = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const data = await r.json();

    if (!r.ok) return Response.json({ error: data }, { status: 400, headers: CORS });
    return Response.json({ access_token: data.access_token }, { headers: CORS });
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500, headers: CORS });
  }
});
