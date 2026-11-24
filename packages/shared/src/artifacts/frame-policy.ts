/**
 * No network from an html artifact's frame (ART-60, #302). Browser-safe, no imports: the viewer
 * and the tests share it, and `export/html-document.ts` lists it beside the export policies.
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

/** What an html artifact's frame may load: its own code, the kit, `data:`/`blob:` pictures and media. */
export const ARTIFACT_FRAME_CSP =
  "default-src 'none'; script-src 'unsafe-inline' kit:; style-src 'unsafe-inline' kit:; font-src kit: data:; " +
  "img-src data: blob:; media-src data: blob:; worker-src blob:; connect-src 'none'; frame-src 'none'; " +
  "form-action 'none'; base-uri 'none'";

/** The attribute that marks the viewer's policy in a page (taken out of what the page saves). */
export const ARTIFACT_FRAME_POLICY_ATTRIBUTE = 'data-nexgile-frame-policy';

const POLICY_META = `<meta http-equiv="Content-Security-Policy" content="${ARTIFACT_FRAME_CSP}" ${ARTIFACT_FRAME_POLICY_ATTRIBUTE}="">`;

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
 */
export function withArtifactFramePolicy(html: string): string {
  const lead = LEADING.exec(html)?.[0] ?? '';
  return lead + POLICY_META + html.slice(lead.length);
}

/** What the page saves (`artifact.publish`), without the viewer's policy. */
export function stripArtifactFramePolicy(html: string): string {
  return html.replace(POLICY_TAG, '');
}
