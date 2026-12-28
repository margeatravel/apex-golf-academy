import { lazy, type ComponentType } from 'react';

const RELOAD_KEY = 'mga-chunk-reload';

/**
 * Code-split page. After a new deploy, a tab that was already open asks for
 * files that no longer exist; reload once to pick up the current version.
 */
export function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      const page = await load();
      try { sessionStorage.removeItem(RELOAD_KEY); } catch { /* storage unavailable */ }
      return page;
    } catch (error) {
      let canReload = false;
      try {
        canReload = !sessionStorage.getItem(RELOAD_KEY);
        if (canReload) sessionStorage.setItem(RELOAD_KEY, '1');
      } catch { /* without storage a reload could loop */ }
      if (!canReload) throw error;
      window.location.reload();
      return new Promise<never>(() => {});
    }
  });
}
