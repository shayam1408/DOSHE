/**
 * Cloudflare Pages Function: GET /api/yt-search?q=...
 * Queries YouTube Data API v3 using env.YOUTUBE_API_KEY and returns top 5 clean embeddable results.
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const reqUrl = new URL(request.url);
  const query = String(reqUrl.searchParams.get('q') || '').trim();

  const json = (payload, status = 200) =>
    new Response(JSON.stringify(payload), {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      }
    });

  if (!query) {
    return json({ ok: false, configured: Boolean(env && env.YOUTUBE_API_KEY), results: [], error: 'Missing search query (q).' }, 400);
  }

  const apiKey = env && typeof env.YOUTUBE_API_KEY === 'string' ? env.YOUTUBE_API_KEY.trim() : '';
  if (!apiKey) {
    return json({
      ok: true,
      configured: false,
      results: [],
      message: 'YOUTUBE_API_KEY is not configured. Paste any YouTube song or playlist URL above, or choose a preset.'
    });
  }

  try {
    const endpoint =
      `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=5` +
      `&q=${encodeURIComponent(query)}&key=${encodeURIComponent(apiKey)}`;
    const ytRes = await fetch(endpoint);
    const ytData = await ytRes.json().catch(() => ({}));

    if (!ytRes.ok) {
      const detail = ytData.error?.message || '';
      return json({
        ok: false,
        configured: true,
        results: [],
        message: detail
          ? `YouTube API error (${ytRes.status}): ${detail}`
          : `YouTube search unavailable (${ytRes.status}). Paste a YouTube URL or pick a preset.`
      });
    }

    const results = Array.isArray(ytData.items)
      ? ytData.items
          .filter((item) => item?.id?.videoId)
          .slice(0, 5)
          .map((item) => ({
            videoId: item.id.videoId,
            title: item.snippet?.title || `Stream (${item.id.videoId})`,
            channel: item.snippet?.channelTitle || ''
          }))
      : [];

    return json({ ok: true, configured: true, results });
  } catch (_) {
    return json({
      ok: false,
      configured: true,
      results: [],
      message: 'Unable to reach YouTube Data API right now. Paste a YouTube URL or pick a preset.'
    });
  }
}
