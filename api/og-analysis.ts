// api/og-analysis.ts
//
// Serves /analisis to link-preview crawlers (WhatsApp, Facebook, ...) with a
// Swing Analysis Open Graph card. Same approach as api/og-plan.ts: vercel.json
// rewrites ONLY crawler User-Agents on /analisis here; we fetch the SPA shell
// (index.html), swap the OG/Twitter tags and return it. Real browsers never
// reach this function and get the SPA as usual.

import type { IncomingMessage, ServerResponse } from 'http';

const OG = {
  title: 'Análisis de Swing — Margea Golf Academy',
  description:
    'Sube tu video de swing y recibe el análisis del Coach en 1 día hábil. $550 MXN.',
  // ?v= busts WhatsApp's image cache when the picture changes.
  image: '/share-analisis.jpg?v=1',
};

const CRAWLER_UA =
  /whatsapp|facebookexternalhit|twitterbot|linkedinbot|telegrambot|slackbot|discordbot|pinterestbot|googlebot/i;

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function setMeta(
  html: string,
  attrName: 'property' | 'name',
  attrValue: string,
  content: string,
): string {
  const pattern = new RegExp(
    `(<meta\\s+${attrName}="${attrValue}"\\s+content=")[^"]*(")`,
    'i',
  );
  // Replacement as a function: the content contains "$" (e.g. "$14,999"),
  // which String.replace would read as a $-pattern in a plain string.
  return html.replace(
    pattern,
    (_match, prefix, suffix) => `${prefix}${escapeHtmlAttr(content)}${suffix}`,
  );
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const host = req.headers.host ?? 'www.margeagolfacademy.com';
  const isCrawler = CRAWLER_UA.test(req.headers['user-agent'] ?? '');

  try {
    const protocol =
      host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https';
    const shellRes = await fetch(`${protocol}://${host}/index.html`);
    if (!shellRes.ok) throw new Error(`index.html fetch failed: ${shellRes.status}`);
    let html = await shellRes.text();

    if (isCrawler) {
      const canonical = `https://${host}/analisis`;
      const imageUrl = `https://${host}${OG.image}`;
      html = setMeta(html, 'property', 'og:title', OG.title);
      html = setMeta(html, 'property', 'og:description', OG.description);
      html = setMeta(html, 'name', 'twitter:title', OG.title);
      html = setMeta(html, 'name', 'twitter:description', OG.description);
      html = setMeta(html, 'property', 'og:image', imageUrl);
      html = setMeta(html, 'name', 'twitter:image', imageUrl);
      html = html.replace(/<title>[^<]*<\/title>/i, () => `<title>${escapeHtmlAttr(OG.title)}</title>`);
      if (/property="og:url"/i.test(html)) {
        html = setMeta(html, 'property', 'og:url', canonical);
      } else {
        html = html.replace(
          /(<meta\s+property="og:site_name"[^>]*\/>)/i,
          (_m, tag) => `${tag}\n    <meta property="og:url" content="${escapeHtmlAttr(canonical)}" />`,
        );
      }
    }

    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=600, s-maxage=600',
      Vary: 'User-Agent',
    });
    res.end(html);
  } catch (err) {
    res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`og-analysis: could not load index.html (${(err as Error).message})`);
  }
}
