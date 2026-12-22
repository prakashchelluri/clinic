/* A screen that broke or crawled in someone's browser is reported to the clinic's own server: what and where, never who.
 * Quoted text, long numbers and ids are taken out here, before anything leaves the computer (the server strips again). */
import { scrub, scrubPage } from '../../src/lib/scrub';

let sent = 0; const seen = new Set<string>();
/** At most 10 a visit and each problem once: a loop that throws must not flood the server. */
export function reportProblem(kind: 'crash' | 'slow', message: string, extra: { stack?: string; ms?: number } = {}) {
  const page = scrubPage(location.pathname); const msg = scrub(message).slice(0, 300); const key = `${kind}|${page}|${msg}`;
  if (sent >= 10 || seen.has(key) || /^\/(login|display|a)(\/|$)/.test(location.pathname)) return;
  sent++; seen.add(key);
  const body = JSON.stringify({ kind, page, message: msg, stack: extra.stack ? scrub(extra.stack).slice(0, 2000) : undefined, ms: extra.ms });
  // plain fetch, not api(): a failed report must not itself be reported, or say "not saved"
  fetch('/api/client-errors', { method: 'POST', headers: { 'content-type': 'application/json' }, body, credentials: 'same-origin', keepalive: true }).catch(() => { /* offline: nothing to do */ });
}
export function watchProblems() {
  window.addEventListener('error', (e) => { if (e.message && !/ResizeObserver loop/.test(e.message)) reportProblem('crash', e.message, { stack: e.error?.stack }); });
  // a refused or failed request has its own message on screen (ApiError); only real surprises are reported
  window.addEventListener('unhandledrejection', (e) => { const r = e.reason; if (r?.name === 'ApiError' || r?.name === 'AbortError' || typeof r?.status === 'number') return; reportProblem('crash', String(r?.message ?? r), { stack: r?.stack }); });
}
