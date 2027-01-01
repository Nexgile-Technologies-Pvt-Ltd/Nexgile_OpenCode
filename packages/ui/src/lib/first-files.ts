/**
 * The very first files of a page: its program and its style sheet. A laptop changes the network, a VPN connects or a proxy restarts while they are under way,
 * and they are lost. Nothing of ours runs then that could ask for them again, and the page would stand still for ever. So a few lines stand in the document
 * itself. A program that did not come is asked for with the whole page, because a browser keeps its loss for as long as the page is there, and only once the
 * address answers again. A style sheet is asked for alone: the page runs already, and somebody may be writing. What is lost later is `lazy-part.tsx`'s.
 *
 * `firstFiles()` is the part of a Vite config that writes the lines into each document. They run in every browser, also in one that runs nothing else of ours.
 */

/** How long it waits before it asks, the longest from then on. */
export const AGAIN_AFTER_MS = [500, 2_000, 5_000, 10_000, 20_000, 60_000]
/** So often it asks before it says anything. */
const IN_SILENCE = 2
/** How often this tab has loaded the page again. */
const KEY = 'first-files-again'
const MARK = 'data-first-file'

export interface FirstFilesOptions {
  /** What stands in the document until the page begins. The words take its place. */
  box: string
  /** Each language that everybody must be able to read there: the texts of the app have not come. */
  says: ReadonlyArray<{ lang: string; words: string; button: string }>
}

const LINES = `
(function (box, says, waits, key, mark, silent) {
  var first = function (event) { var file = event.target; return file && file.hasAttribute && file.hasAttribute(mark) ? file : null }
  // without this memory nobody knows how often the page came again already: it waits the longest then
  var count = function (now) {
    try {
      if (now === undefined) return Number(sessionStorage.getItem(key)) || 0
      if (now === 0) sessionStorage.removeItem(key)
      else sessionStorage.setItem(key, now)
    } catch (error) {}
    return waits.length
  }
  var wait = function (tried) { return waits[Math.min(tried, waits.length - 1)] }
  var isLost = false
  var styles = 0
  var begun = 0

  var tell = function () {
    var place = document.querySelector(box)
    if (!place || place.hasAttribute('data-lost')) return
    place.setAttribute('data-lost', '')
    place.textContent = ''
    says.forEach(function (one) {
      var line = document.createElement(place.tagName === 'P' ? 'span' : 'p')
      var button = document.createElement('button')
      line.lang = one.lang
      button.type = 'button'
      button.textContent = one.button
      button.onclick = function () { location.reload() }
      line.appendChild(document.createTextNode(one.words + ' '))
      line.appendChild(button)
      place.appendChild(line)
    })
    place.style.animation = 'none'
    place.style.visibility = 'visible'
  }

  var loadAgain = function () {
    var tried = count()
    var timer
    var later = function () {
      if (navigator.onLine === false || tried >= silent) tell()
      clearTimeout(timer)
      timer = setTimeout(ask, wait(tried))
    }
    var ask = function () {
      clearTimeout(timer)
      tried++
      // a page that is loaded while nothing answers becomes one of the browser, which asks for nothing
      // one that only leads on, such as to a sign-in, is an answer too
      fetch(location.href, { method: 'HEAD', cache: 'no-store', redirect: 'manual' }).then(function (answer) {
        if (answer.status >= 500) return later()
        count(tried)
        location.reload()
      }, later)
    }
    addEventListener('online', ask)
    later()
  }

  // no window hears that a file has come, only the document does
  document.addEventListener('load', function (event) {
    // a development server has one of its own before ours
    if (first(event) && event.target.tagName === 'SCRIPT' && ++begun === document.querySelectorAll('script[' + mark + ']').length) count(0)
  }, true)
  addEventListener('error', function (event) {
    var file = first(event)
    if (!file) return
    if (file.tagName === 'LINK') {
      setTimeout(function () { if (file.parentNode) file.parentNode.replaceChild(file.cloneNode(), file) }, wait(styles++))
    } else if (!isLost) {
      isLost = true
      loadAgain()
    }
  }, true)
})`

/** Without the remarks and the room at the beginning of a line, as it stands in the document. */
export const firstFilesScript = ({ box, says }: FirstFilesOptions): string =>
  `${LINES.replace(/^ *\/\/.*\n/gm, '').replace(/\n */g, '\n').trim()}(${[box, says.map(({ lang, words, button }) => ({ lang, words, button })), AGAIN_AFTER_MS, KEY, MARK, IN_SILENCE].map((one) => JSON.stringify(one).replaceAll('<', '\\u003c')).join(',')})`

/** With the lines at the beginning of its head, and a mark at the files without which the page does not begin. */
export function withFirstFiles(html: string, options: FirstFilesOptions): string {
  const hasProgram = /<script\b[^>]*\btype="module"[^>]*\bsrc=/.test(html)
  if (!hasProgram) throw new Error('first-files: this document loads no program')
  const marked = html.replace(/<(?:script\b(?=[^>]*\btype="module")(?=[^>]*\bsrc=)|link\b(?=[^>]*\brel="stylesheet"))/g, (tag) => `${tag} ${MARK}`)
  const head = /<meta charset="UTF-8"[^>]*>/i
  if (!head.test(marked)) throw new Error('first-files: this document has no <meta charset="UTF-8">')
  return marked.replace(head, (meta) => `${meta}\n  <script>${firstFilesScript(options)}</script>`)
}

/** A plugin of Vite, which this package does not depend on. */
export function firstFiles(options: FirstFilesOptions): { name: string; transformIndexHtml: { order: 'post'; handler(html: string): string } } {
  return { name: 'first-files', transformIndexHtml: { order: 'post', handler: (html) => withFirstFiles(html, options) } }
}
