import { supabase } from '@/integrations/supabase/client';

type CacheEntry = { url: string; expiresAt: number };
type Waiter = (url: string | null) => void;

const BATCH_WAIT_MS = 15;
const MAX_BATCH = 100;

/**
 * Signs storage paths in groups: a gallery with 40 thumbnails makes one request
 * instead of 40. Results are cached until shortly before they expire, so the
 * URL stays the same and the browser can reuse the image it already has.
 */
export function createBatchSigner(bucket: string) {
  const cache = new Map<string, CacheEntry>();
  const queues = new Map<number, Map<string, Waiter[]>>();

  const peek = (path: string, expiresIn: number): string | null => {
    const hit = cache.get(`${path}|${expiresIn}`);
    return hit && hit.expiresAt > Date.now() + 5_000 ? hit.url : null;
  };

  const run = async (paths: string[], waiters: Map<string, Waiter[]>, expiresIn: number) => {
    const urls = new Map<string, string>();
    try {
      const { data } = await supabase.storage.from(bucket).createSignedUrls(paths, expiresIn);
      const expiresAt = Date.now() + Math.max(60_000, (expiresIn - 60) * 1000);
      (data ?? []).forEach((row) => {
        if (!row.path || !row.signedUrl || row.error) return;
        urls.set(row.path, row.signedUrl);
        cache.set(`${row.path}|${expiresIn}`, { url: row.signedUrl, expiresAt });
      });
    } catch (e) {
      console.warn(`Could not sign ${bucket} files:`, e);
    }
    paths.forEach((path) => waiters.get(path)?.forEach((done) => done(urls.get(path) ?? null)));
  };

  const sign = (path: string, expiresIn: number): Promise<string | null> => {
    const cached = peek(path, expiresIn);
    if (cached) return Promise.resolve(cached);
    return new Promise((resolve) => {
      let queue = queues.get(expiresIn);
      if (!queue) {
        queue = new Map();
        queues.set(expiresIn, queue);
        window.setTimeout(() => {
          const pending = queues.get(expiresIn)!;
          queues.delete(expiresIn);
          const paths = [...pending.keys()];
          for (let i = 0; i < paths.length; i += MAX_BATCH) {
            void run(paths.slice(i, i + MAX_BATCH), pending, expiresIn);
          }
        }, BATCH_WAIT_MS);
      }
      queue.set(path, [...(queue.get(path) ?? []), resolve]);
    });
  };

  return { sign, peek };
}
