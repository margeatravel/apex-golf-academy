// Vercel Edge Function behind /c/:token (see vercel.json).
// WhatsApp / Instagram / iMessage crawlers don't run JS, so the SPA can't give
// them a preview. This returns a tiny HTML page with Open Graph tags for the
// lesson (thumbnail + 1-2 lines of notes) and a JS redirect that sends real
// people to the SPA page /clase/:token. No secrets: it calls the public
// lesson-share edge function, which only returns preview data without login.
export const config = { runtime: 'edge' };

const SUPABASE_URL =
  (typeof process !== 'undefined' && process.env?.VITE_SUPABASE_URL) ||
  'https://qitqwtuqcgyedgqcyojq.supabase.co';
const SUPABASE_KEY =
  (typeof process !== 'undefined' && process.env?.VITE_SUPABASE_PUBLISHABLE_KEY) || '';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function fmtDate(d: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ''));
  if (!m) return '';
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

export default async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const token = (url.searchParams.get('token') || '').trim();
  const origin = `${url.protocol}//${url.host}`;
  const target = `${origin}/clase/${encodeURIComponent(token)}`;

  let title = 'Clase en Margea Golf Academy';
  let description = 'Entra para ver los videos y las notas de tu Coach.';
  let image = `${origin}/share-cover.jpg?v=3`;

  if (/^[a-f0-9]{16,64}$/i.test(token)) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (SUPABASE_KEY) { headers.apikey = SUPABASE_KEY; }
      const r = await fetch(`${SUPABASE_URL}/functions/v1/lesson-share`, {
        method: 'POST', headers, body: JSON.stringify({ token }),
      });
      if (r.ok) {
        const { preview: p } = await r.json();
        if (p) {
          const coachFirst = String(p.coach_name || '').trim().split(/\s+/)[0];
          const who = p.student_first_name ? `Clase de ${p.student_first_name}` : 'Clase de golf';
          title = coachFirst ? `${who} con Coach ${coachFirst}` : who;
          const date = fmtDate(p.lesson_date);
          const vids = p.video_count ? `${p.video_count} video${p.video_count === 1 ? '' : 's'}` : '';
          const head = [date, vids].filter(Boolean).join(' · ');
          description = [head, p.notes_snippet].filter(Boolean).join(' — ') || description;
          if (p.thumbnail_url) image = p.thumbnail_url;
        }
      }
    } catch { /* fall back to generic preview */ }
  }

  const html = `<!doctype html>
<html lang="es"><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Margea Golf Academy" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:image" content="${esc(image)}" />
<meta property="og:url" content="${esc(`${origin}/c/${token}`)}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(description)}" />
<meta name="twitter:image" content="${esc(image)}" />
<meta name="robots" content="noindex" />
<script>location.replace(${JSON.stringify(target)});</script>
</head><body style="background:#0d1410;color:#F5F0E8;font-family:sans-serif;text-align:center;padding:48px">
<p><a href="${esc(target)}" style="color:#F0C040">Abrir clase</a></p>
</body></html>`;

  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=0, s-maxage=300',
    },
  });
}
