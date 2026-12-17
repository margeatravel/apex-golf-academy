// api/og-plan.ts
//
// Serves /plans?plan=<tier> to link-preview crawlers (WhatsApp, Facebook,
// Twitter/X, LinkedIn, Telegram...) with plan-specific Open Graph tags.
//
// Why this exists: crawlers do NOT run JavaScript, so the plan banner React
// renders is invisible to them — the only tags they see are the ones in the
// HTML the server returns. index.html carries the generic site card, which
// is why a shared Pro link showed just the logo and generic text.
//
// How it works: vercel.json rewrites ONLY crawler User-Agents on /plans to
// this function. The function fetches the site's own index.html (the SPA
// shell, unchanged), swaps og:title / og:description / twitter:title /
// twitter:description (and adds og:url) for the requested plan, and returns
// it. Normal browsers never reach this function — they get the SPA exactly
// as before, same app, same login flow.
//
// Plans are keyed by the billing_plans tier_key used in the share links
// (?plan=pro). Unknown or missing plan -> the generic index.html, unchanged.

import type { IncomingMessage, ServerResponse } from 'http';

interface PlanOg {
  title: string;
  description: string;
  // Optional plan-specific preview image (path on the site, e.g. '/share-pro.jpg').
  // Plans without one keep the generic share-cover.jpg.
  image?: string;
}

// Display names and monthly prices are the live ones (verified 1 Dec 2026:
// Gratis $0, Familiar $59, Scratch $99, Pro $999, Apex Level $14,999).
// Benefit lines come from the plan copy in src/i18n/extra/misc.ts.
const PLANS: Record<string, PlanOg> = {
  // All plans at once (/plans?tab=plans&plan=all): the app shows every plan
  // card with none highlighted, since "all" matches no plan id.
  all: {
    title: 'Únete a Margea Golf Academy — Todos los planes',
    description:
      'Elige tu plan: Familiar $59, Scratch $99, Pro $999 (el más popular, baja hasta $499) y Apex Level $14,999 MXN/mes.',
    // ?v= busts WhatsApp's image cache when the picture changes.
    image: '/share-planes.jpg?v=4',
  },
  free: {
    title: 'Únete gratis — Margea Golf Academy',
    description:
      'Únete gratis a Margea Golf Academy: reserva clases y explora la academia.',
    image: '/share-gratis.jpg',
  },
  family: {
    title: 'Únete al plan Familiar — Margea Golf Academy',
    description:
      'Suscríbete al plan Familiar por $59 MXN/mes: videos y reportes de tu hijo, calendario y torneos.',
    image: '/share-familiar.jpg',
  },
  scratch: {
    title: 'Únete al plan Scratch — Margea Golf Academy',
    description:
      'Suscríbete al plan Scratch por $99 MXN/mes: acceso digital completo y Pro Zone con 15 categorías de videos y fotos.',
    image: '/share-scratch.jpg',
  },
  pro: {
    title: 'Únete al plan Pro — Margea Golf Academy',
    description:
      'Suscríbete al plan Pro por $999 MXN/mes: horario fijo, Pro Zone, análisis de swing y reportes de avance.',
    image: '/share-pro.jpg',
  },
  apex: {
    title: 'Únete al plan Apex Level — Margea Golf Academy',
    description:
      'Suscríbete al plan Apex Level por $14,999 MXN/mes: coaching personal completo con Santiago, dentro y fuera del campo.',
    image: '/share-apex.jpg',
  },
};

// Aliases for tier keys the app uses for the same plan.
const ALIASES: Record<string, string> = {
  member: 'free',
  familiar: 'family',
  todos: 'all',
  planes: 'all',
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
  const url = new URL(req.url ?? '/', `https://${host}`);
  const rawPlan = (url.searchParams.get('plan') ?? '').toLowerCase();
  const planKey = PLANS[rawPlan] ? rawPlan : ALIASES[rawPlan];
  const plan = planKey ? PLANS[planKey] : null;
  const userAgent = req.headers['user-agent'] ?? '';

  // Backstop: if a normal browser somehow reaches this function, or the
  // plan is unknown, serve the generic shell unchanged — never break the app.
  const isCrawler = CRAWLER_UA.test(userAgent);

  try {
    const protocol =
      host.startsWith('localhost') || host.startsWith('127.0.0.1')
        ? 'http'
        : 'https';
    const shellRes = await fetch(`${protocol}://${host}/index.html`);
    if (!shellRes.ok) throw new Error(`index.html fetch failed: ${shellRes.status}`);
    let html = await shellRes.text();

    if (isCrawler && plan) {
      const canonical = `https://${host}/plans?tab=plans&plan=${planKey}`;
      html = setMeta(html, 'property', 'og:title', plan.title);
      html = setMeta(html, 'property', 'og:description', plan.description);
      html = setMeta(html, 'name', 'twitter:title', plan.title);
      html = setMeta(html, 'name', 'twitter:description', plan.description);
      if (plan.image) {
        const imageUrl = `https://${host}${plan.image}`;
        html = setMeta(html, 'property', 'og:image', imageUrl);
        html = setMeta(html, 'name', 'twitter:image', imageUrl);
      }
      html = html.replace(
        /<title>[^<]*<\/title>/i,
        () => `<title>${escapeHtmlAttr(plan.title)}</title>`,
      );
      if (/property="og:url"/i.test(html)) {
        html = setMeta(html, 'property', 'og:url', canonical);
      } else {
        html = html.replace(
          /(<meta\s+property="og:site_name"[^>]*\/>)/i,
          (_match, tag) =>
            `${tag}\n    <meta property="og:url" content="${escapeHtmlAttr(canonical)}" />`,
        );
      }
    }

    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      // Short cache: prices/copy can change; WhatsApp caches on its side anyway.
      'Cache-Control': 'public, max-age=600, s-maxage=600',
      Vary: 'User-Agent',
    });
    res.end(html);
  } catch (err) {
    // Never serve a broken page: if the shell can't be fetched, say so.
    res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`og-plan: could not load index.html (${(err as Error).message})`);
  }
}
