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
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    localStorage.removeItem(KEY);
    const { path, at } = JSON.parse(raw);
    if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return null;
    if (typeof at !== 'number' || Date.now() - at > TTL_MS) return null;
    return path;
  } catch { return null; }
}
