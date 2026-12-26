/**
 * Edit in place on a page (ART-49 for html, as the Nexgile Coding Agent's Edit): the viewer's one
 * script in an html artifact's frame, beside the in-page links script (`withArtifactFramePolicy`
 * adds both wherever the frame runs scripts, and `stripArtifactFramePolicy` takes both out of what a
 * page saves). A page without scripts gets this one alone, and only while the person points at a
 * part of it.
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
 * - `{ mode: 'comment' }` is the Coding Agent's comment mode (AR-9): the element under the pointer
 *   gets the same teal box, a click picks it (never words: a drag is an area), a drag over the page
 *   picks a region (`{ region: rect }`), and the page's own clicks, links and forms do nothing. The
 *   part picked stays boxed until the viewer says `{ clear: true }`.
 * - As the page scrolls, the picked element's (or region's) new box is said (`{ moved: rect }`), so
 *   the card follows it.
 * - A pick says `{ picked: { tag, text, occurrence, selector, words?, rect } }`: the element's tag,
 *   its text (white space squeezed, at most 300 characters), which element of that tag with that
 *   text it is in the document, a short CSS path to it, and its box in the frame's view. The server
 *   finds the same element in the version's HTML by these (`locateSelection` with a page locator)
 *   and holds the agent's edits to it.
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
  var region = null;
  var dragging = null;
  function picking() { return mode === 'edit' || mode === 'comment'; }
  function dark() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); } catch (e) { return false; }
  }
  function squeeze(text) { return String(text || '').replace(/\\s+/g, ' ').trim(); }
  function send(message) { message.type = TYPE; try { parent.postMessage(message, '*'); } catch (e) {} }
  function markBox(rect) {
    if (!marker) {
      marker = document.createElement('div');
      marker.setAttribute('data-nexgile-pick-marker', '');
    }
    var teal = dark() ? '#03d6c6' : '#017a71';
    marker.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;margin:0;padding:0;' +
      'border-radius:4px;border:2px solid ' + teal + ';background:' + (dark() ? 'rgba(3,214,198,0.14)' : 'rgba(1,122,113,0.1)');
    marker.style.left = rect.left + 'px';
    marker.style.top = rect.top + 'px';
    marker.style.width = Math.max(1, rect.width) + 'px';
    marker.style.height = Math.max(1, rect.height) + 'px';
    if (!marker.parentNode && document.documentElement) document.documentElement.appendChild(marker);
  }
  function mark(element) { markBox(element.getBoundingClientRect()); }
  function unmark() { if (marker && marker.parentNode) marker.parentNode.removeChild(marker); }
  function drop() { chosen = null; region = null; dragging = null; unmark(); }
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
  function selectorOf(element) {
    var steps = [];
    for (var node = element; node && node.nodeType === 1 && node !== document.documentElement && steps.length < 8; node = node.parentElement) {
      var tag = node.nodeName.toLowerCase();
      var id = node.getAttribute('id');
      if (id && /^[A-Za-z][A-Za-z0-9_-]{0,60}$/.test(id)) { steps.unshift(tag + '#' + id); break; }
      var parent = node.parentElement;
      var same = 0;
      var at = 0;
      if (parent) {
        for (var i = 0; i < parent.children.length; i++) {
          if (parent.children[i].nodeName === node.nodeName) { same++; if (parent.children[i] === node) at = same; }
        }
      }
      steps.unshift(same > 1 ? tag + ':nth-of-type(' + at + ')' : tag);
    }
    return steps.join(' > ').slice(0, 500);
  }
  function viewBox(rect) { return { x: rect.left, y: rect.top, width: rect.width, height: rect.height }; }
  function pick(element, words) {
    var tag = element.nodeName.toLowerCase();
    var text = element.nodeName === 'IMG' ? squeeze(element.getAttribute('alt')).slice(0, MAX) : squeeze(element.textContent).slice(0, MAX);
    var rect = element.getBoundingClientRect();
    chosen = element;
    region = null;
    mark(element);
    var picked = { tag: tag, text: text, occurrence: occurrenceOf(element, tag, text), selector: selectorOf(element), rect: viewBox(rect) };
    if (words) picked.words = words;
    send({ picked: picked });
  }
  // A region in the document's pixels, from where a drag started to where the pointer is
  function regionTo(start, event) {
    var x = event.clientX + window.scrollX;
    var y = event.clientY + window.scrollY;
    return { x: Math.min(start.x, x), y: Math.min(start.y, y), width: Math.abs(x - start.x), height: Math.abs(y - start.y) };
  }
  function regionInView(r) { return { left: r.x - window.scrollX, top: r.y - window.scrollY, width: r.width, height: r.height }; }
  addEventListener('message', function (event) {
    if (event.source !== parent || !event.data || event.data.type !== TYPE) return;
    var next = event.data.mode;
    if (next === 'edit' || next === 'comment' || next === 'off') {
      if (next !== mode) drop();
      mode = next;
    }
    if (event.data.clear) drop();
  });
  addEventListener('mousedown', function (event) {
    if (mode !== 'comment' || event.button !== 0) return;
    // Comment mode: a click picks an element, a drag an area; the page gets neither, nor selects words
    event.preventDefault();
    event.stopPropagation();
    dragging = { x: event.clientX + window.scrollX, y: event.clientY + window.scrollY, target: event.target, moved: false };
  }, true);
  addEventListener('mousemove', function (event) {
    if (!picking()) return;
    if (dragging) {
      if (Math.abs(event.clientX + window.scrollX - dragging.x) > 6 || Math.abs(event.clientY + window.scrollY - dragging.y) > 6) dragging.moved = true;
      if (dragging.moved) markBox(regionInView(regionTo(dragging, event)));
      event.preventDefault();
      return;
    }
    // While the card stands beside a part, that part stays boxed
    if (chosen || region) return;
    var element = elementOf(event.target);
    if (element) mark(element); else unmark();
  }, true);
  document.addEventListener('mouseleave', function () { if (!chosen && !region && !dragging) unmark(); });
  addEventListener('mouseup', function (event) {
    if (!picking() || event.button !== 0) return;
    if (mode === 'comment') {
      var from = dragging;
      dragging = null;
      if (!from) return;
      event.preventDefault();
      event.stopPropagation();
      if (from.moved) {
        region = regionTo(from, event);
        chosen = null;
        var inView = regionInView(region);
        markBox(inView);
        send({ region: viewBox(inView) });
        return;
      }
      var element = elementOf(from.target);
      if (element) pick(element, '');
      return;
    }
    var selection = window.getSelection ? window.getSelection() : null;
    var words = selection && !selection.isCollapsed ? squeeze(selection.toString()).slice(0, 4000) : '';
    var target = words && selection.rangeCount ? elementOf(selection.getRangeAt(0).commonAncestorContainer) : elementOf(event.target);
    if (target) pick(target, words);
  }, true);
  function swallow(event) {
    if (!picking()) return;
    event.preventDefault();
    event.stopPropagation();
  }
  addEventListener('click', swallow, true);
  addEventListener('auxclick', function (event) { if (mode === 'comment') swallow(event); }, true);
  addEventListener('dblclick', function (event) { if (mode === 'comment') swallow(event); }, true);
  addEventListener('submit', swallow, true);
  addEventListener('keydown', function (event) {
    if (picking() && event.key === 'Escape') { drop(); send({ cancel: true }); }
  }, true);
  function follow() {
    if (chosen) {
      mark(chosen);
      send({ moved: viewBox(chosen.getBoundingClientRect()) });
    } else if (region) {
      var inView = regionInView(region);
      markBox(inView);
      send({ moved: viewBox(inView) });
    }
  }
  addEventListener('scroll', follow, true);
  addEventListener('resize', follow);
  send({ hello: true });
})();`

/** The script as the frame gets it. */
export const PAGE_PICK_SCRIPT = `<script ${PICK_ATTRIBUTE}>${SCRIPT_BODY}</script>`

/**
 * The hash that names this script, and no other, in a policy (`script-src`): how the parts of a page
 * without scripts are pointed at (`withArtifactFramePolicy`, `scripts: 'viewer'`). A change to the
 * script changes it; `frame-policy.test.ts` says the new one.
 */
export const PAGE_PICK_SCRIPT_HASH = 'sha256-jjr0ekTJKw0v0S26FA/l5wIStfWS2IPc3JvqMLvDGW8='

/** The script's tag in a page (taken out of what a page saves). */
export const PAGE_PICK_SCRIPT_TAG = /<script\b[^>]*\sdata-nexgile-frame-policy="pick"[^>]*>[\s\S]*?<\/script>/gi

/** What a frame says it picked, checked (anything else is dropped). */
export interface PagePick {
  tag: string
  text: string
  occurrence: number
  /** A short CSS path to the element (comment mode keeps it with the comment). */
  selector?: string
  words?: string
  rect: PageRect
}

/** A box in the frame's view, in its pixels. */
export interface PageRect { x: number; y: number; width: number; height: number }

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
  const selector = typeof v.selector === 'string' && v.selector.trim() ? v.selector.trim().slice(0, 500) : undefined
  return {
    tag: v.tag,
    text: v.text,
    occurrence: v.occurrence,
    ...(selector ? { selector } : {}),
    ...(words ? { words } : {}),
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
  }
}

/** A box the frame said (a region picked, or where the picked part moved to), checked. */
export function parsePageRect(value: unknown): PageRect | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (!finite(v.x) || !finite(v.y) || !finite(v.width) || !finite(v.height) || v.width < 0 || v.height < 0) return null
  return { x: v.x, y: v.y, width: v.width, height: v.height }
}
