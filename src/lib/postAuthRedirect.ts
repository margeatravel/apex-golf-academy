import { flushSync } from 'react-dom';

/**
 * One-shot "come back here after login/signup/onboarding" path, used by the
 * shared lesson page (/clase/:token). Stored in localStorage (not session)
 * so it survives email-confirmation links and OAuth round-trips opened in a
 * new tab. Expires after 2 hours; only same-origin relative paths allowed.
 */
const KEY = 'post_auth_redirect';
const TTL_MS = 2 * 60 * 60 * 1000;

export function setPostAuthRedirect(path: string) {
  if (!path.startsWith('/') || path.startsWith('//')) return;
  try { localStorage.setItem(KEY, JSON.stringify({ path, at: Date.now() })); } catch { /* ignore */ }
}

export function consumePostAuthRedirect(): string | null {
  const path = peekPostAuthRedirect();
  if (path) clearPostAuthRedirect();
  return path;
}

/** Non-destructive read of the saved post-login destination (same validation/TTL as consume). */
export function peekPostAuthRedirect(): string | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const { path, at } = JSON.parse(raw);
    if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return null;
    if (typeof at !== 'number' || Date.now() - at > TTL_MS) return null;
    return path;
  } catch { return null; }
}

/** Delete the saved post-login destination without reading it. */
export function clearPostAuthRedirect(): void {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

/**
 * Student-only destinations a coach/admin can only open in student preview.
 * A shared plan link (/plans?plan=pro) is the case: a coach following it
 * must land on the plan preview, so the login flow enters preview as a
 * student without a plan ('free') — that is what a student sees, with the
 * "Suscribirme a <Plan>" button. Previewing as the linked plan itself would
 * show it as "Activo" (the coach's own Pro override does the same).
 * Returns null for destinations that need no preview.
 */
export function previewTierForPostAuthRedirect(
  path: string,
): 'free' | 'member' | 'scratch' | 'pro' | 'apex' | 'family' | null {
  const clean = path.split('?')[0].split('#')[0];
  if (clean === '/plans') return 'free';
  return null;
}

/**
 * Enter student preview for a post-login destination, committing the preview
 * state BEFORE the caller navigates, so the guard and the destination page
 * see it on the very first render. A plain set + immediate navigate races:
 * the guard's first render of the destination can run before the preview
 * state has flushed, and it bounces the admin to /admin — losing the
 * (already consumed) destination for good. If the synchronous flush ever
 * fails, fall back to the plain set: the guard also reads the
 * synchronously-written sessionStorage tier, so the preview still lands.
 */
export function enterPreviewTier(
  setPreviewTier: (
    tier: 'free' | 'member' | 'scratch' | 'pro' | 'apex' | 'family' | null,
    options?: { coachPricingId?: string | null },
  ) => void,
  tier: 'free' | 'member' | 'scratch' | 'pro' | 'apex' | 'family',
): void {
  try {
    flushSync(() => {
      setPreviewTier(tier);
    });
  } catch {
    setPreviewTier(tier);
  }
}
