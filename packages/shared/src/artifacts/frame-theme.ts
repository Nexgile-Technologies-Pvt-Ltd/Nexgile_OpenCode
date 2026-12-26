/**
 * Pages whose script draws in the theme it finds at load (ART-12). Browser-safe.
 *
 * A frame switches between light and dark without a reload: its styles follow
 * `prefers-color-scheme`. What a script has drawn does not. The kit's Mermaid writes its colours into
 * the SVG and a chart takes them from the page's tokens once, so after a switch the diagram stood in
 * dark letters on a dark page. The viewer draws such a page again in a new frame.
 *
 * A page that listens for the change (`matchMedia(…).addEventListener("change", …)`) redraws by
 * itself, and keeps its frame.
 */

/** The kit's libraries that draw with colours of their own. */
const DRAWING_KIT = /\bkit:(?:chart|mermaid)\.js\b/i;

/** After a query or its name: a way to hear of its change. */
const LISTENS = /^\s{0,20}\??\.\s{0,20}(?:addEventListener\s{0,20}\(\s{0,20}["'`]change["'`]|addListener\s{0,20}\(|onchange\s{0,20}=)/;
/** Before a query: the name a script gives it (`const dark = window.`). */
const NAMED = /([\w$]{1,60})\s{0,20}=\s{0,20}(?:(?:window|self|globalThis)\s{0,20}\??\.\s{0,20})?$/;
/** How much of the page is read around a query or a name. */
const REACH = 200;

/** Whether `name` stands anywhere in the page with a listener right after it. */
function listensTo(html: string, name: string): boolean {
  for (let at = html.indexOf(name); at !== -1; at = html.indexOf(name, at + name.length)) {
    if (at > 0 && /[\w$]/.test(html[at - 1]!)) continue;
    const end = at + name.length;
    if (LISTENS.test(html.slice(end, end + REACH))) return true;
  }
  return false;
}

/** Whether the page's script hears of a change of the colour scheme. */
function listensForScheme(html: string): boolean {
  const names = new Set<string>();
  for (let at = html.indexOf('matchMedia'); at !== -1; at = html.indexOf('matchMedia', at + 1)) {
    const call = /^matchMedia\s{0,20}\([^"'`]{0,20}(["'`])[^"'`]*prefers-color-scheme[^"'`]*\1[^"'`)]{0,20}\)/.exec(html.slice(at, at + REACH));
    if (!call) continue;
    const end = at + call[0].length;
    if (LISTENS.test(html.slice(end, end + REACH))) return true;
    const name = NAMED.exec(html.slice(Math.max(0, at - REACH), at))?.[1];
    if (name) names.add(name);
  }
  return [...names].some(name => listensTo(html, name));
}

/** Whether the page has to be drawn again to show the other theme. */
export function drawsInOneTheme(html: string): boolean {
  return DRAWING_KIT.test(html) && !listensForScheme(html);
}

/** What a frame of this page is keyed by: `key`, and the theme too when the page draws in one only. */
export function themedFrameKey(key: string, html: string, theme: 'light' | 'dark'): string {
  return drawsInOneTheme(html) ? `${theme}:${key}` : key;
}
