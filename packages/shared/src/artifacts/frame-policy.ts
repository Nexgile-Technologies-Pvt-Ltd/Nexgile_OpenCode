/**
 * No network from an html artifact's frame (ART-60, #302). Browser-safe, importing only the pure
 * edit-in-place script (`page-pick.ts`, added beside the in-page links script): the viewer and the
 * tests share it, and `export/html-document.ts` lists it beside the export policies.
 *
 * A `srcdoc` frame inherits the policy of the window that holds it, and the app window's allows
 * `https:` images and `https:`/`wss:` connections (its own fonts and services). So the viewer puts
 * this policy first in every html artifact it draws (the live page, an older version, a card):
 * the page's inline code, the bundled kit (`kit:chart.js`, `kit:styles/*.css`, fonts), `data:` and
 * `blob:` pictures and media, and nothing else. Policies only add up, so a policy of the page's
 * own can only tighten it, and taking the element out later does not lift it.
 *
 * The capability bridge (ART-45) and the page bridge (live pages' `api`/`mcp` actions, grants,
 * data) are `postMessage` to the viewer, which no policy touches: the viewer makes those requests
 * from the main process, never the frame.
 */

import { PAGE_PICK_SCRIPT, PAGE_PICK_SCRIPT_HASH, PAGE_PICK_SCRIPT_TAG } from './page-pick.ts';

/** What an html artifact's frame may load: its own code, the kit, `data:`/`blob:` pictures and media. */
export const ARTIFACT_FRAME_CSP =
  "default-src 'none'; script-src 'unsafe-inline' kit:; style-src 'unsafe-inline' kit:; font-src kit: data:; " +
  "img-src data: blob:; media-src data: blob:; worker-src blob:; connect-src 'none'; frame-src 'none'; " +
  "form-action 'none'; base-uri 'none'";

/** The attribute that marks the viewer's policy in a page (taken out of what the page saves). */
export const ARTIFACT_FRAME_POLICY_ATTRIBUTE = 'data-nexgile-frame-policy';

/** Leading white space and comments, then the doctype if there is one: what may stand before the policy. */
const LEADING = /^(?:\s|<!--[\s\S]*?-->)*(?:<!doctype\b[^>]*>)?/i;

const POLICY_TAG = new RegExp(`<meta\\b[^>]*\\s${ARTIFACT_FRAME_POLICY_ATTRIBUTE}\\b[^>]*>`, 'gi');

/**
 * The page as its frame gets it: the policy is the first element of the document, right after the
 * doctype, before the page's own `<html>` and `<head>`. The parser then opens the head for it, so it
 * is the head's first child whatever the page writes, even an image before its `<head>` tag (which
 * would put a policy inserted after that tag in the body, where it does nothing). The page's own
 * `<html>` attributes still apply, and its `<head>` tag is ignored without effect.
 *
 * Added in the renderer, after the render lease's digest (computed on the stored content in the
 * main process), so the lease and grants stay bound to what the agent or the person wrote.
 *
 * `scripts`: true (the page's code runs), false (a frame that runs none), or `'viewer'` (a page without scripts whose
 * parts the person points at: only the viewer's own two scripts run).
 */
export function withArtifactFramePolicy(html: string, options: { scripts?: boolean | 'viewer' } = {}): string {
  const page = kitOrigin ? rewriteKitUrls(html, `${kitOrigin}/kit/`) : html;
  const lead = LEADING.exec(page)?.[0] ?? '';
  const rest = page.slice(lead.length);
  const { scripts = true } = options;
  const csp = scripts === 'viewer' ? VIEWER_SCRIPTS_CSP : ARTIFACT_FRAME_CSP;
  const policy = policyMeta(kitOrigin ? csp.replace(/(^|\s)kit:(?=;|\s|$)/g, `$1${kitOrigin}`) : csp);
  return scripts === false
    ? lead + policy + withSrcdocFragmentLinks(rest)
    : lead + policy + IN_PAGE_LINKS_SCRIPT + PAGE_PICK_SCRIPT + rest;
}

/**
 * Where the kit comes from when the viewer is not the app's window: Open in browser serves the
 * creation to the person's browser from 127.0.0.1 (apps/electron `main/artifact-web-server.ts`),
 * which has no `kit:` protocol, and the web app serves it from its frames origin (WEB-13). Set there to the server's origin, the frames load the kit from
 * `<origin>/kit/<file>` and their policy allows that origin where it allowed `kit:`. Null (the app)
 * leaves pages as they are.
 */
let kitOrigin: string | null = null;

export function setArtifactFrameKitOrigin(origin: string | null): void {
  kitOrigin = origin && /^https?:\/\/[^/\s"';]+$/.test(origin) ? origin : null;
}

/** The origin set with `setArtifactFrameKitOrigin`, or null (HTML previews read it too, WEB-13). */
export function artifactFrameKitOrigin(): string | null {
  return kitOrigin;
}

/**
 * Where the app's own document reads kit files (the artifact look's faces, a dashboard's faces, the
 * fonts a canvas export carries): `kit:<file>`, which the desktop app's protocol answers. The web
 * app has no such protocol and sets its frames origin here (WEB-13), so those read
 * `<origin>/kit/<file>` instead. Open in browser leaves it unset, as before.
 */
let documentKitOrigin: string | null = null;

export function setArtifactDocumentKitOrigin(origin: string | null): void {
  documentKitOrigin = origin && /^https?:\/\/[^/\s"';]+$/.test(origin) ? origin : null;
}

/** A kit file's address for the app's own document, `fonts/fraunces.css` → `kit:fonts/fraunces.css`. */
export function artifactDocumentKitUrl(file: string): string {
  return documentKitOrigin ? `${documentKitOrigin}/kit/${file}` : `kit:${file}`;
}

function policyMeta(policy: string): string {
  return `<meta http-equiv="Content-Security-Policy" content="${policy}" ${ARTIFACT_FRAME_POLICY_ATTRIBUTE}="">`;
}

/**
 * A page with the kit it names (`kit:chart.js`) loaded from `kitBase` instead. Only where a URL
 * stands: after a quote or `url(`, the way a page writes `<script src="kit:…">`, `href='kit:…'`,
 * `@import "kit:…"` and `url(kit:…)`.
 */
export function rewriteKitUrls(html: string, kitBase: string): string {
  return html.replace(/(["'(]\s*)kit:\/*/gi, (_m, lead: string) => `${lead}${kitBase}`);
}

/**
 * In-page links (`<a href="#pricing">`) in a srcdoc frame. A srcdoc document resolves a relative
 * address against the app window's address, so `#pricing` named another document and the click
 * did nothing: a landing page's Pricing link never scrolled. A frame that runs scripts gets this
 * listener: on the window, so the page's own handlers (tabs, a menu) run first and can still take
 * the click. It scrolls to the element with that id (or name), as a browser does with the page
 * opened on its own; `#` or `#top` with no such element goes to the top.
 */
export const IN_PAGE_LINKS_SCRIPT =
  `<script ${ARTIFACT_FRAME_POLICY_ATTRIBUTE}="links">(function () { addEventListener('click', function (e) {` +
  ` if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;` +
  ` var a = e.target && e.target.closest ? e.target.closest('a[href^="#"]') : null;` +
  ` if (!a || (a.target && a.target !== '_self')) return;` +
  ` var id = a.getAttribute('href').slice(1); try { id = decodeURIComponent(id); } catch (x) {}` +
  ` var to = id ? document.getElementById(id) || document.getElementsByName(id)[0] : null;` +
  ` e.preventDefault();` +
  ` var smooth = !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) ? 'smooth' : 'auto';` +
  ` if (to) to.scrollIntoView({ behavior: smooth, block: 'start' }); else if (!id || id === 'top') scrollTo({ top: 0, behavior: smooth });` +
  ` }); })();</script>`;

/** The hash that names the script above in a policy; `frame-policy.test.ts` says the new one after a change. */
export const IN_PAGE_LINKS_SCRIPT_HASH = 'sha256-QiCJlzTi6KR+9+dBG0KsYpHHgOSU8CX8HkcSxxAzS+8=';

/**
 * The policy of a page without scripts while the person points at a part of it (Edit in place, Comment). The viewer's
 * two scripts, named by their hashes, are the only code that runs: the page's own scripts, its handlers and its
 * `javascript:` links still do nothing.
 */
const VIEWER_SCRIPTS_CSP = ARTIFACT_FRAME_CSP.replace(
  "script-src 'unsafe-inline' kit:",
  `script-src '${IN_PAGE_LINKS_SCRIPT_HASH}' '${PAGE_PICK_SCRIPT_HASH}'`,
);

/**
 * A frame with no scripts: its in-page links name the srcdoc document itself (`about:srcdoc#id`),
 * which the browser treats as a jump within the page. Only `href` attributes of `<a>` and `<area>`
 * that start with `#` change; with no script in the frame, nothing reads them.
 */
function withSrcdocFragmentLinks(html: string): string {
  return html.replace(/(<(?:a|area)\b[^>]*?\shref\s*=\s*)(["'])#/gi, '$1$2about:srcdoc#');
}

const LINKS_SCRIPT_TAG = new RegExp(`<script ${ARTIFACT_FRAME_POLICY_ATTRIBUTE}="links">[\\s\\S]*?<\\/script>`, 'g');

/** What the page saves (`artifact.publish`), without the viewer's policy. */
export function stripArtifactFramePolicy(html: string): string {
  const page = html.replace(LINKS_SCRIPT_TAG, '').replace(PAGE_PICK_SCRIPT_TAG, '').replace(POLICY_TAG, '');
  // Open in browser: the kit goes back to the name the page was written with
  return kitOrigin ? page.split(`${kitOrigin}/kit/`).join('kit:') : page;
}
