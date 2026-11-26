/**
 * Edit in place on a page (ART-49 for html, as the Nexgile Coding Agent's Edit): the viewer's one
 * script in an html artifact's frame, beside the in-page links script (`withArtifactFramePolicy`
 * adds both wherever the frame runs scripts, and `stripArtifactFramePolicy` takes both out of what a
 * page saves).
 *
 * The frame is a sandbox with an opaque origin, so the viewer cannot reach its DOM: this script
 * does the pointing, and talks to the viewer with `postMessage` only (`PAGE_PICK_MESSAGE`).
 *
 * - Idle until the viewer says `{ mode: 'edit' }`; `{ mode: 'off' }` idles it again, `{ clear: true }`
 *   drops what was picked. On load it says `{ hello: true }`, so a frame drawn again (a new
 *   version) is told the mode.
 * - In edit mode the element under the pointer gets the Coding Agent's teal box; a click picks it,
 *   and words selected in the page pick the element they are in (with the words). Links and buttons
 *   do nothing while picking. Escape says `{ cancel: true }`.
 * - As the page scrolls, the picked element's new box is said (`{ moved: rect }`), so the card
 *   follows it.
 * - A pick says `{ picked: { tag, text, occurrence, words?, rect } }`: the element's tag, its text
 *   (white space squeezed, at most 300 characters), which element of that tag with that text it is
 *   in the document, and its box in the frame's view. The server finds the same element in the
 *   version's HTML by these (`locateSelection` with a page locator) and holds the agent's edits to it.
 *
 * Browser-safe and pure (the script is a string).
 */

/** The `type` of every message between the viewer and the script. */
export const PAGE_PICK_MESSAGE = 'nexgile-page-pick/v1'

/** The most text a pick carries to name its element (the server compares as much). */
export const PAGE_PICK_TEXT_MAX = 300

/** The attribute marking the script, as the frame policy's other parts are marked. */
const PICK_ATTRIBUTE = 'data-nexgile-frame-policy="pick"'

const SCRIPT_BODY = `(function () {
  var TYPE = ${JSON.stringify(PAGE_PICK_MESSAGE)};
  var MAX = ${PAGE_PICK_TEXT_MAX};
  var mode = 'off';
  var marker = null;
  var chosen = null;
  function dark() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); } catch (e) { return false; }
  }
  function squeeze(text) { return String(text || '').replace(/\\s+/g, ' ').trim(); }
  function send(message) { message.type = TYPE; try { parent.postMessage(message, '*'); } catch (e) {} }
  function mark(element) {
    if (!marker) {
      marker = document.createElement('div');
      marker.setAttribute('data-nexgile-pick-marker', '');
    }
    var teal = dark() ? '#03d6c6' : '#017a71';
    marker.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;margin:0;padding:0;' +
      'border-radius:4px;border:2px solid ' + teal + ';background:' + (dark() ? 'rgba(3,214,198,0.14)' : 'rgba(1,122,113,0.1)');
    var rect = element.getBoundingClientRect();
    marker.style.left = rect.left + 'px';
    marker.style.top = rect.top + 'px';
    marker.style.width = Math.max(1, rect.width) + 'px';
    marker.style.height = Math.max(1, rect.height) + 'px';
    if (!marker.parentNode && document.documentElement) document.documentElement.appendChild(marker);
  }
  function unmark() { if (marker && marker.parentNode) marker.parentNode.removeChild(marker); }
  function elementOf(node) {
    while (node && node.nodeType !== 1) node = node.parentNode;
    if (!node || node === document.documentElement || node === document.body || node === marker || node === document.head) return null;
    return node;
  }
  function occurrenceOf(element, tag, text) {
    var all = document.getElementsByTagName(tag);
    var n = 0;
    for (var i = 0; i < all.length; i++) {
      if (all[i] === element) return n;
      if (squeeze(all[i].textContent).slice(0, MAX) === text) n++;
    }
    return n;
  }
  function pick(element, words) {
    var tag = element.nodeName.toLowerCase();
    var text = squeeze(element.textContent).slice(0, MAX);
    var rect = element.getBoundingClientRect();
    chosen = element;
    mark(element);
    var picked = { tag: tag, text: text, occurrence: occurrenceOf(element, tag, text), rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height } };
    if (words) picked.words = words;
    send({ picked: picked });
  }
  addEventListener('message', function (event) {
    if (event.source !== parent || !event.data || event.data.type !== TYPE) return;
    if (event.data.mode === 'edit' || event.data.mode === 'off') {
      mode = event.data.mode;
      if (mode === 'off') { chosen = null; unmark(); }
    }
    if (event.data.clear) { chosen = null; unmark(); }
  });
  addEventListener('mousemove', function (event) {
    if (mode !== 'edit' || chosen) return;
    var element = elementOf(event.target);
    if (element) mark(element); else unmark();
  }, true);
  document.addEventListener('mouseleave', function () { if (!chosen) unmark(); });
  addEventListener('mouseup', function (event) {
    if (mode !== 'edit' || event.button !== 0) return;
    var selection = window.getSelection ? window.getSelection() : null;
    var words = selection && !selection.isCollapsed ? squeeze(selection.toString()).slice(0, 4000) : '';
    var element = words && selection.rangeCount ? elementOf(selection.getRangeAt(0).commonAncestorContainer) : elementOf(event.target);
    if (element) pick(element, words);
  }, true);
  addEventListener('click', function (event) {
    if (mode !== 'edit') return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  addEventListener('keydown', function (event) {
    if (mode === 'edit' && event.key === 'Escape') { chosen = null; unmark(); send({ cancel: true }); }
  }, true);
  function follow() {
    if (!chosen) return;
    mark(chosen);
    var rect = chosen.getBoundingClientRect();
    send({ moved: { x: rect.left, y: rect.top, width: rect.width, height: rect.height } });
  }
  addEventListener('scroll', follow, true);
  addEventListener('resize', follow);
  send({ hello: true });
})();`

/** The script as the frame gets it. */
export const PAGE_PICK_SCRIPT = `<script ${PICK_ATTRIBUTE}>${SCRIPT_BODY}</script>`

/** The script's tag in a page (taken out of what a page saves). */
export const PAGE_PICK_SCRIPT_TAG = /<script\b[^>]*\sdata-nexgile-frame-policy="pick"[^>]*>[\s\S]*?<\/script>/gi

/** What a frame says it picked, checked (anything else is dropped). */
export interface PagePick {
  tag: string
  text: string
  occurrence: number
  words?: string
  rect: { x: number; y: number; width: number; height: number }
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

export function parsePagePick(value: unknown): PagePick | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (typeof v.tag !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(v.tag)) return null
  if (typeof v.text !== 'string' || v.text.length > PAGE_PICK_TEXT_MAX) return null
  if (!finite(v.occurrence) || !Number.isInteger(v.occurrence) || v.occurrence < 0 || v.occurrence > 100_000) return null
  const rect = v.rect as Record<string, unknown> | undefined
  if (!rect || !finite(rect.x) || !finite(rect.y) || !finite(rect.width) || !finite(rect.height)) return null
  const words = typeof v.words === 'string' && v.words.trim() ? v.words.trim().slice(0, 4000) : undefined
  return {
    tag: v.tag,
    text: v.text,
    occurrence: v.occurrence,
    ...(words ? { words } : {}),
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
  }
}
