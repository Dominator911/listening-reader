// Safe app updates.
//
// The service worker runs in "prompt" mode: a newly published version downloads in the
// background but does not take over while this page is running, so the running copy keeps
// all of its own files (the lazily loaded EPUB/PDF readers included). We switch to the new
// version by reloading, but never in the middle of listening: if speech is playing, the switch
// waits until playback is paused. The reload resumes at the saved sentence.

import { registerSW } from 'virtual:pwa-register';

let updateSW: ((reload?: boolean) => Promise<void>) | undefined;
let pending = false;
let busy = false;

function apply() {
  if (!pending || busy || !updateSW) return;
  pending = false;
  void updateSW(true);
}

/** Mark the app as busy (playing) so an update waits; pass false when it becomes idle. */
export function setBusy(b: boolean) {
  busy = b;
  if (!b) apply();
}

export function initAppUpdates() {
  if (!('serviceWorker' in navigator)) return;
  updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      pending = true;
      apply();
    },
    onRegisteredSW(_url, reg) {
      if (!reg) return;
      // Home-screen apps can stay open for days; look for updates whenever the app comes back.
      const check = () => {
        if (document.visibilityState === 'visible' && navigator.onLine) void reg.update().catch(() => {});
      };
      document.addEventListener('visibilitychange', check);
      setInterval(check, 60 * 60 * 1000);
    },
  });
}

/** Errors thrown when this copy of the app asks for a file that a newer deploy replaced. */
export function isStaleAppError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Failed to load module script|Unable to preload CSS/i.test(msg);
}

const RELOAD_KEY = 'reloadedForUpdate';

/**
 * Last-resort recovery for a copy of the app that is already out of date: reload once to pick
 * up the current version. Returns false if we already reloaded recently (to avoid loops).
 */
export function reloadForUpdate(note: string): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    sessionStorage.setItem('updateNote', note);
  } catch {
    /* storage unavailable: still reload once */
  }
  location.reload();
  return true;
}

/** A message left by reloadForUpdate, shown once after the reload. */
export function takeUpdateNote(): string | undefined {
  try {
    const n = sessionStorage.getItem('updateNote') ?? undefined;
    sessionStorage.removeItem('updateNote');
    return n;
  } catch {
    return undefined;
  }
}
