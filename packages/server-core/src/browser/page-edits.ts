/**
 * Changes by hand on a page (SHW-5, docs/cloud/page-edits.md): the scripts that a browser's host runs in the page, for the desktop's browser and the cloud
 * runner's headless Chromium alike.
 *
 * `PAGE_EDITS_SCRIPT` lives in an isolated world: the page's own scripts can neither see nor call it. It holds the whole list of changes and keeps the page
 * so: when a script of the page draws an element again, or the page goes on to another address of its own, the list is put on again before the browser
 * paints. An empty list leaves the page as it was, to the letter of its `style` attributes.
 *
 * Changes of the style go onto the element itself with `!important`: that wins over every rule of the page, also over those in layers, and no rule of the
 * page has to be found. Words change in their text node, so that a framework which holds on to that node goes on working. The order changes among the
 * neighbours only: the parent stays the same, which frameworks can live with.
 *
 * What the code of the page says about an element (`PLACE_SCRIPT`) can only be read where the page's own scripts are, so the page could answer what it
 * likes: `source-place.ts` checks it, and it is only ever shown and told as a hint.
 */

import { declarationsOf, pageOf, type PageEdit, type PageEditState, type PageEditStep } from '@nexgile/shared/protocol'

/** The attribute that names the element for the moment in which the page's own world is asked for its place in the code. */
export const PLACE_MARK = 'data-nexgile-place'

export const PAGE_EDITS_SCRIPT = String.raw`(() => {
  if (window.__nexgileEdits) return true
  const STYLES = ['font-size', 'font-weight', 'color', 'background-color', 'padding', 'margin', 'gap', 'width', 'border-radius']
  const clean = (text, most) => String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, most)
  const quoted = (value) => '"' + String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'

  // ── finding an element ──
  const only = (root, selector) => { try { return root.querySelectorAll(selector).length === 1 } catch { return false } }
  const selectorIn = (root, el) => {
    const tag = el.tagName.toLowerCase()
    if (el.id && only(root, '#' + CSS.escape(el.id))) return '#' + CSS.escape(el.id)
    for (const name of ['data-testid', 'data-test', 'data-cy', 'name', 'aria-label']) {
      const value = el.getAttribute(name)
      if (value && value.length <= 120 && only(root, tag + '[' + name + '=' + quoted(value) + ']')) return tag + '[' + name + '=' + quoted(value) + ']'
    }
    const parts = []
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      if (node !== el && node.id && only(root, '#' + CSS.escape(node.id))) { parts.unshift('#' + CSS.escape(node.id)); break }
      let part = CSS.escape(node.tagName.toLowerCase())
      const beside = node.parentElement ? node.parentElement.children : root.children || []
      const same = Array.from(beside).filter((one) => one.tagName === node.tagName)
      if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(node) + 1) + ')'
      parts.unshift(part)
      if (only(root, parts.join(' > '))) break
    }
    return parts.join(' > ')
  }
  const pathOf = (el) => {
    const path = []
    for (let node = el; node; ) {
      const root = node.getRootNode()
      path.unshift({ selector: selectorIn(root, node) })
      if (root.host) { path[0].in = 'shadow'; node = root.host; continue }
      const frame = root !== document && root.defaultView ? root.defaultView.frameElement : null
      if (!frame) break
      path[0].in = 'frame'
      node = frame
    }
    return path
  }
  const inside = (el, way) => {
    if (way === 'shadow') return el.shadowRoot
    try { return el.contentDocument } catch { return null }
  }
  const find = (path) => {
    let root = document
    let el = null
    for (const step of path) {
      if (step.in) root = el ? inside(el, step.in) : null
      if (!root) return null
      try { el = root.querySelector(step.selector) } catch { return null }
      if (!el) return null
    }
    return el
  }
  // ── the words of an element ──
  const BLIND = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME'])
  const wordsOf = (el) => {
    if (el.tagName === 'INPUT' && ['submit', 'button', 'reset'].includes(el.type)) return el.value ? { from: 'value', nodes: null, text: el.value } : null
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return el.placeholder ? { from: 'placeholder', nodes: null, text: el.placeholder } : null
    if (el.tagName === 'SELECT' || BLIND.has(el.tagName)) return null
    const nodes = []
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) { if (child.data) nodes.push(child) }
        else if (child.nodeType === 1 && !BLIND.has(child.tagName)) walk(child)
        if (nodes.length > 60) return
      }
    }
    walk(el)
    const full = nodes.filter((node) => node.data.trim())
    if (full.length === 0) return null
    const parent = full[0].parentNode
    const run = nodes.filter((node) => node.parentNode === parent)
    if (full.some((node) => node.parentNode !== parent)) return null
    // One run: nothing but text (and comments of a framework) between the first piece and the last one
    for (let node = full[0]; node !== full[full.length - 1]; node = node.nextSibling) if (node.nodeType === 1) return null
    const between = run.slice(run.indexOf(full[0]), run.indexOf(full[full.length - 1]) + 1)
    return { from: 'text', nodes: between, text: between.map((node) => node.data).join('').trim(), pieces: full.length > 1 ? full.map((node) => clean(node.data, 200)) : undefined }
  }

  // ── its neighbours ──
  const isShown = (el) => !BLIND.has(el.tagName) && el.getClientRects().length > 0
  const neighbours = (el) => (el.parentElement ? Array.from(el.parentElement.children) : el.getRootNode().children ? Array.from(el.getRootNode().children) : []).filter((one) => one === el || isShown(one))
  const move = (el, to) => {
    const beside = neighbours(el)
    const from = beside.indexOf(el)
    const at = Math.min(beside.length - 1, Math.max(0, to))
    if (from < 0 || from === at) return
    const other = beside[at]
    if (at > from) other.after(el)
    else other.before(el)
  }

  // ── the changes ──
  let edits = []
  /** What is on the page: by the id of the change, how it is taken back and whether it still stands. */
  let standing = []
  let states = {}
  const roots = new Set()
  let observer = null
  const here = () => { const at = location.href.indexOf('#'); return at < 0 ? location.href : location.href.slice(0, at) }

  const isSameElement = (el, target) => {
    if (el.tagName.toLowerCase() !== target.tagName) return false
    if (/^#|\[/.test(target.path[target.path.length - 1].selector)) return true
    if (clean(el.getAttribute('class'), 400) === (target.classes || '')) return true
    return clean(nameOf(el), 120) === clean(target.name, 120)
  }

  /** A page that lets a value glide to the next one (transition) shows the last one at once: what is read and what is pictured is not half of the way. */
  const OURS = /^(padding|margin|color|background-color|font|width|height|row-gap|column-gap|gap|border-[a-z-]*radius)/
  const settled = (el) => { try { for (const one of el.getAnimations({ subtree: true })) if (one.transitionProperty && OURS.test(one.transitionProperty)) one.finish() } catch {} }
  const styleChange = (el, sets) => {
    const raw = el.getAttribute('style')
    const before = sets.map((set) => [set[0], el.style.getPropertyValue(set[0]), el.style.getPropertyPriority(set[0])])
    let isRefused = false
    for (const [property, value] of sets) {
      el.style.setProperty(property, value, 'important')
      if (el.style.getPropertyPriority(property) !== 'important') isRefused = true
    }
    const written = el.getAttribute('style')
    settled(el)
    const kept = sets.map((set) => el.style.getPropertyValue(set[0]))
    return {
      isRefused,
      isStyle: true,
      stands: () => sets.every((set, at) => el.style.getPropertyValue(set[0]) === kept[at] && el.style.getPropertyPriority(set[0]) === 'important'),
      undo: () => {
        // Nobody else wrote into the attribute: it gets its own letters back
        if (el.getAttribute('style') === written) {
          if (raw === null) el.removeAttribute('style')
          else el.setAttribute('style', raw)
          return
        }
        for (const [property, value, priority] of before) {
          if (value) el.style.setProperty(property, value, priority)
          else el.style.removeProperty(property)
        }
      },
    }
  }
  const wordsChange = (el, text) => {
    const words = wordsOf(el)
    if (!words) return null
    if (!words.nodes) {
      const attribute = words.from
      const raw = el.getAttribute(attribute)
      const property = words.text
      el[attribute] = text
      return { stands: () => el[attribute] === text, undo: () => { if (attribute === 'value') el.value = property; if (raw === null) el.removeAttribute(attribute); else el.setAttribute(attribute, raw) } }
    }
    const { nodes } = words
    const before = nodes.map((node) => node.data)
    const lead = /^\s*/.exec(before[0])[0]
    const tail = /\s*$/.exec(before[before.length - 1])[0]
    const after = nodes.map((node, at) => (at === 0 ? lead + text + (nodes.length === 1 ? tail : '') : at === nodes.length - 1 ? tail : ''))
    nodes.forEach((node, at) => { node.data = after[at] })
    return {
      stands: () => nodes.every((node, at) => node.data === after[at] && el.contains(node)),
      // A piece that a script wrote anew meanwhile keeps what the script wrote
      undo: () => nodes.forEach((node, at) => { if (node.data === after[at]) node.data = before[at] }),
    }
  }
  const orderChange = (el, to) => {
    const next = el.nextSibling
    const parent = el.parentNode
    if (!parent) return null
    move(el, to - 1)
    const beside = el.nextSibling
    return {
      stands: () => el.parentNode === parent && neighbours(el).indexOf(el) === Math.min(neighbours(el).length, to) - 1,
      undo: () => {
        // Where it was: before the same neighbour, unless a script has moved it or taken that one away
        if (el.parentNode !== parent || el.nextSibling !== beside) return
        if (next === null) parent.appendChild(el)
        else if (next.parentNode === parent) parent.insertBefore(el, next)
      },
    }
  }

  const takeBack = () => {
    const glide = new Set()
    for (let at = standing.length - 1; at >= 0; at--) { try { standing[at].undo(); if (standing[at].isStyle) glide.add(standing[at].el) } catch {} }
    standing = []
    for (const el of glide) settled(el)
  }
  /** The elements that the changes stood on: a script may have moved one, and its selector then finds another. */
  let known = new Map()
  const put = () => {
    if (observer) observer.disconnect()
    const page = here()
    takeBack()
    const next = {}
    const elements = new Map()
    for (const edit of edits) {
      if (edit.url !== page) { next[edit.id] = 'elsewhere'; continue }
      const before = known.get(edit.key)
      const el = before && before.isConnected ? before : find(edit.target.path)
      if (!el || (el !== before && !isSameElement(el, edit.target))) { next[edit.id] = 'gone'; continue }
      elements.set(edit.id, el)
    }
    known = new Map()
    for (const edit of edits) {
      const el = elements.get(edit.id)
      if (!el) continue
      known.set(edit.key, el)
      let change = null
      try {
        change = edit.what === 'words' ? wordsChange(el, edit.to) : edit.what === 'order' ? orderChange(el, Number(edit.to)) : styleChange(el, edit.sets)
      } catch {}
      if (!change) { next[edit.id] = 'gone'; continue }
      change.el = el
      standing.push(change)
      next[edit.id] = change.isRefused ? 'refused' : 'on'
    }
    states = next
    watch()
  }

  /** So often at most in a second: a page that fights for its own words gets them in the end, and the browser stays free. */
  const MOST_A_SECOND = 40
  let since = 0
  let times = 0
  let later = null
  const again = () => {
    const now = Date.now()
    if (now - since > 1000) { since = now; times = 0 }
    if (++times > MOST_A_SECOND) {
      if (!later) later = setTimeout(() => { later = null; put() }, 500)
      return
    }
    put()
  }
  let looked = 0
  const look = () => {
    const page = here()
    if (standing.some((change) => { try { return !change.el.isConnected || !change.stands() } catch { return true } })) return again()
    const waits = edits.some((edit) => states[edit.id] === 'gone' && edit.url === page)
    const isOther = edits.some((edit) => (states[edit.id] === 'elsewhere') === (edit.url === page))
    if (isOther) return again()
    if (waits && Date.now() - looked > 250) { looked = Date.now(); again() }
  }
  const watch = () => {
    if (edits.length === 0) { if (observer) observer.disconnect(); observer = null; roots.clear(); return }
    if (!observer) observer = new MutationObserver(look)
    roots.clear()
    roots.add(document)
    for (const el of known.values()) roots.add(el.getRootNode())
    for (const root of roots) observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['style', 'value', 'placeholder'] })
  }

  // ── what the panel shows of an element ──
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const hex = (colour) => {
    if (!paint) return colour
    paint.canvas.width = 1
    paint.canvas.height = 1
    paint.fillStyle = '#000'
    paint.fillStyle = colour
    paint.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data
    const two = (part) => part.toString(16).padStart(2, '0')
    return a === 0 ? 'transparent' : '#' + two(r) + two(g) + two(b) + (a === 255 ? '' : two(a))
  }
  const valuesOf = (el) => {
    settled(el)
    const style = el.ownerDocument.defaultView.getComputedStyle(el)
    const values = {}
    for (const property of STYLES) {
      if (property === 'gap') {
        if (!/flex|grid/.test(style.display)) continue
        const plain = (value) => (value === 'normal' ? '0px' : value)
        values.gap = plain(style.rowGap) === plain(style.columnGap) ? plain(style.rowGap) : plain(style.rowGap) + ' ' + plain(style.columnGap)
      } else if (property === 'padding' || property === 'margin') {
        values[property] = ['top', 'right', 'bottom', 'left'].map((side) => style.getPropertyValue(property + '-' + side)).join(' ')
      } else if (property === 'border-radius') {
        const corners = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map((corner) => style.getPropertyValue('border-' + corner + '-radius').split(' ')[0])
        values[property] = corners.every((corner) => corner === corners[0]) ? corners[0] : corners.join(' ')
      } else if (property === 'color' || property === 'background-color') values[property] = hex(style.getPropertyValue(property))
      else if (property === 'width' && style.display === 'inline') continue
      else values[property] = style.getPropertyValue(property)
    }
    return values
  }
  const roleOf = (el) => {
    const tag = el.tagName
    const role = el.getAttribute('role')
    if (tag === 'BUTTON' || role === 'button' || (tag === 'INPUT' && ['submit', 'button', 'reset'].includes(el.type))) return 'button'
    if (/^H[1-6]$/.test(tag) || role === 'heading') return 'heading'
    if (tag === 'UL' || tag === 'OL' || role === 'list') return 'list'
    if (tag === 'LI' || role === 'listitem') return 'entry'
    if (tag === 'A' || role === 'link') return 'link'
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return 'field'
    if (tag === 'IMG' || tag === 'SVG' || tag === 'svg' || tag === 'PICTURE' || role === 'img') return 'picture'
    if (tag === 'P' || tag === 'SPAN' || tag === 'LABEL' || tag === 'STRONG' || tag === 'EM') return 'text'
    return undefined
  }
  const nameOf = (el) => {
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      const label = el.labels && el.labels.length ? Array.from(el.labels).map((one) => one.textContent).join(' ') : ''
      return el.getAttribute('aria-label') || label || (roleOf(el) === 'button' ? el.value : '') || el.getAttribute('placeholder') || el.getAttribute('name') || ''
    }
    return el.getAttribute('aria-label') || el.getAttribute('alt') || el.innerText || el.textContent || el.getAttribute('title') || ''
  }
  const kindKey = (el) => el.tagName + ' ' + clean(el.getAttribute('class'), 400)
  const describe = (el) => {
    const beside = neighbours(el)
    const same = beside.filter((one) => kindKey(one) === kindKey(el))
    const target = {
      path: pathOf(el),
      tagName: el.tagName.toLowerCase(),
      name: clean(nameOf(el), 300),
      role: roleOf(el),
      classes: clean(el.getAttribute('class'), 400) || undefined,
      sameKind: same.length > 1 ? { index: same.indexOf(el) + 1, count: same.length } : undefined,
    }
    const words = wordsOf(el)
    const root = el.getRootNode()
    const around = el.parentElement || root.host || null
    let isAcross = false
    if (beside.length > 1) {
      const [a, b] = [beside[0].getBoundingClientRect(), beside[1].getBoundingClientRect()]
      isAcross = Math.abs(a.top - b.top) < Math.abs(a.left - b.left)
    }
    return {
      target,
      values: valuesOf(el),
      words: words ? { text: words.text.slice(0, 2000), from: words.from, pieces: words.pieces } : undefined,
      order: beside.length > 1 && el !== el.ownerDocument.body ? { index: beside.indexOf(el) + 1, count: beside.length, across: isAcross } : undefined,
      url: here(),
      around: around && around !== around.ownerDocument.body && around !== around.ownerDocument.documentElement ? pathOf(around) : undefined,
      isForeignFrame: (el.tagName === 'IFRAME' && !inside(el, 'frame')) || undefined,
    }
  }

  // ── the names that the page has for its values ──
  const variableNames = (doc) => {
    const names = new Set()
    const read = (rules, depth) => {
      for (const rule of rules) {
        if (names.size > 1500) return
        if (rule.style && rule.selectorText !== undefined) {
          if (/(^|,)\s*(:root|:host|html|body|\*|\.[\w-]*(theme|dark|light)[\w-]*|\[data-[\w-]*(theme|mode)[^\]]*\])/i.test(rule.selectorText)) for (const name of rule.style) if (name.startsWith('--')) names.add(name)
        } else if (rule.cssRules && depth < 5) { try { read(rule.cssRules, depth + 1) } catch {} }
      }
    }
    for (const sheet of [...doc.styleSheets, ...(doc.adoptedStyleSheets || [])]) { try { read(sheet.cssRules, 0) } catch {} }
    return names
  }
  const PRIVATE = /^--(tw|un|mantine-scale|radix|vscode|swiper|ck|toast)-|^--_/
  const tokensOf = (el) => {
    const doc = el.ownerDocument
    const style = doc.defaultView.getComputedStyle(el)
    const base = parseFloat(doc.defaultView.getComputedStyle(doc.documentElement).fontSize) || 16
    const tokens = []
    for (const name of variableNames(doc)) {
      if (tokens.length >= 600) break
      if (PRIVATE.test(name)) continue
      const value = style.getPropertyValue(name).trim()
      if (!value || value.length > 120) continue
      const plain = name.slice(2)
      const length = /^(-?[\d.]+)(px|rem|em)$/.exec(value)
      if (length) {
        const pixels = Number(length[1]) * (length[2] === 'px' ? 1 : base)
        if (!(pixels >= 0)) continue
        const kind = /radius|round|corner/i.test(plain) ? 'radius' : /(^|-)(text|font|fs|type)(-|$)|size/i.test(plain) && !/leading|line-height|letter|tracking/i.test(plain) ? 'type' : /spac|gap|pad|margin|gutter|inset/i.test(plain) ? 'spacing' : null
        if (kind) tokens.push({ name: plain, variable: name, css: 'var(' + name + ')', value: Math.round(pixels * 100) / 100 + 'px', kind })
        continue
      }
      const triple = /^[\d.]+(deg)?[\s,]+[\d.]+%[\s,]+[\d.]+%$/.test(value)
      const colour = triple ? 'hsl(' + value + ')' : value
      if (/^(#|rgb|hsl|hwb|lab|lch|oklab|oklch|color\(|color-mix\()/i.test(colour) || (/^[a-z]+$/i.test(colour) && !/^(inherit|initial|unset|revert|none|auto|normal|currentcolor)$/i.test(colour))) {
        if (CSS.supports('color', colour)) tokens.push({ name: plain.replace(/^colou?r-/, ''), variable: name, css: triple ? 'hsl(var(' + name + '))' : 'var(' + name + ')', value: hex(colour), kind: 'colour' })
      }
    }
    return tokens
  }

  // ── a ring around the element that the panel is about ──
  let ring = null
  let ringed = null
  let ringFrame = 0
  const drawRing = () => {
    ringFrame = 0
    if (!ring) return
    if (ringed && !ringed.isConnected) ringed = fresh()
    if (!ringed) { ring.box.style.display = 'none' } else {
      let box = ringed.getBoundingClientRect()
      let [left, top] = [box.left, box.top]
      for (let view = ringed.ownerDocument.defaultView; view && view !== window && view.frameElement; view = view.parent) {
        const frame = view.frameElement.getBoundingClientRect()
        left += frame.left + view.frameElement.clientLeft
        top += frame.top + view.frameElement.clientTop
      }
      ring.box.style.display = 'block'
      ring.box.style.left = left - 4 + 'px'
      ring.box.style.top = top - 4 + 'px'
      ring.box.style.width = box.width + 8 + 'px'
      ring.box.style.height = box.height + 8 + 'px'
    }
    ringFrame = requestAnimationFrame(drawRing)
  }
  const setRing = (el) => {
    ringed = el
    if (!el) { if (ring) ring.host.remove(); ring = null; cancelAnimationFrame(ringFrame); ringFrame = 0; return }
    if (!ring) {
      const host = document.createElement('div')
      host.setAttribute('data-nexgile-picker', '')
      host.setAttribute('aria-hidden', 'true')
      host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647'
      const box = document.createElement('div')
      box.style.cssText = 'position:fixed;display:none;box-sizing:border-box;border:2px solid #1d4ed8;border-radius:6px;pointer-events:none;box-shadow:0 0 0 2px #fff'
      host.attachShadow({ mode: 'closed' }).appendChild(box)
      ring = { host, box }
    }
    // Beside the body, not in it: the page's own lists of neighbours stay as they are
    if (!ring.host.isConnected) document.documentElement.appendChild(ring.host)
    if (!ringFrame) ringFrame = requestAnimationFrame(drawRing)
  }

  /** What an element has of what a change is about. */
  const has = (el, edit) => {
    if (edit.what === 'words') { const words = wordsOf(el); return words ? [clean(words.text, 2000)] : [] }
    if (edit.what === 'order') return [String(neighbours(el).indexOf(el) + 1)]
    settled(el)
    const style = el.ownerDocument.defaultView.getComputedStyle(el)
    return edit.sets.map((set) => {
      if (set[0] === 'gap') return valuesOf(el).gap || ''
      if (set[0] === 'border-radius') return valuesOf(el)['border-radius'] || ''
      const value = style.getPropertyValue(set[0])
      return /color$/.test(set[0]) ? hex(value) : value
    })
  }

  /** The element that the panel is about, for the questions after the pick, and where it stands in the code's page: a page that draws itself anew has another one there. */
  let chosen = null
  let chosenAt = []
  const keyOf = (path) => path.map((step) => (step.in || '') + ':' + step.selector).join('\n')
  function fresh() {
    if (chosen && !chosen.isConnected) chosen = known.get(keyOf(chosenAt)) || find(chosenAt)
    return chosen && chosen.isConnected ? chosen : null
  }
  /** The element of the click, before the panel asks about it. */
  let taken = null
  const asItIsInTheCode = (work) => {
    if (observer) observer.disconnect()
    takeBack()
    try { return work() } finally { put() }
  }
  window.__nexgileEdits = {
    set(list) { edits = list; put(); if (list.length === 0) known = new Map(); return { states } },
    states() { if (edits.length > 0) look(); return { states } },
    find(path) { return this.about(edits.length > 0 ? asItIsInTheCode(() => find(path)) : find(path)) },
    about(el) {
      chosen = el && el !== el.ownerDocument.documentElement ? el : null
      if (!chosen) return null
      const seen = asItIsInTheCode(() => describe(chosen))
      chosenAt = seen.target.path
      seen.tokens = tokensOf(chosen)
      return seen
    },
    take(el) { taken = el ? { el, path: asItIsInTheCode(() => pathOf(el)) } : null },
    picked() { return taken ? (taken.el.isConnected ? this.about(taken.el) : this.find(taken.path)) : null },
    ring(on) { setRing(on ? fresh() : null); return true },
    mark(name) {
      const el = fresh()
      if (el) { if (name) el.setAttribute('data-nexgile-place', name); else el.removeAttribute('data-nexgile-place') }
      return !!el
    },
    /** What the page has with the changes on it, for the check after the agent's work: each element where it stands now, and what it has of what was changed. */
    expected() {
      const got = []
      for (const edit of edits) {
        const el = states[edit.id] === 'on' ? known.get(edit.key) : null
        if (el) got.push({ id: edit.id, path: pathOf(el), tagName: el.tagName.toLowerCase(), name: clean(nameOf(el), 300), has: has(el, edit) })
      }
      return got
    },
    /** The same of the page as the code draws it now. An element that is not where it was is looked for by its name. */
    now(list) {
      return asItIsInTheCode(() => list.map((one) => {
        let el = find(one.path)
        const isIt = (found) => found.tagName.toLowerCase() === one.tagName && clean(nameOf(found), 300) === one.name
        if (!el || !isIt(el)) {
          const root = (() => { let last = document; let node = null; for (const step of one.path) { if (step.in) last = node ? inside(node, step.in) : null; if (!last) return null; try { node = last.querySelector(step.selector) } catch { return null } } return last })()
          const others = Array.from((root || document).querySelectorAll(CSS.escape(one.tagName))).filter(isIt)
          if (others.length === 1) el = others[0]
        }
        return el ? { id: one.id, has: has(el, one) } : { id: one.id }
      }))
    },
    colours(list) { return list.map((one) => (CSS.supports('color', one) ? hex(one) : null)) },
    /** Brings the first change into sight when none of them is; answers how far the page was scrolled before, or null when it stayed. */
    show() {
      const boxes = Array.from(known.values(), (el) => el.getBoundingClientRect())
      if (boxes.length === 0 || boxes.some((box) => box.bottom > 0 && box.top < innerHeight)) return null
      const at = [scrollX, scrollY]
      known.values().next().value.scrollIntoView({ block: 'center', behavior: 'instant' })
      return at
    },
    scroll(at) { scrollTo({ left: at[0], top: at[1], behavior: 'instant' }); return true },
  }
  return true
})()`

const call = (expression: string): string => `(${PAGE_EDITS_SCRIPT}, window.__nexgileEdits.${expression})`

/** The list as the page's script takes it. */
const forPage = (edits: readonly PageEdit[]) =>
  edits.map(edit => ({
    id: edit.id,
    url: pageOf(edit.url),
    key: edit.target.path.map(step => `${step.in ?? ''}:${step.selector}`).join('\n'),
    target: { path: edit.target.path, tagName: edit.target.tagName, name: edit.target.name, classes: edit.target.classes },
    what: edit.what,
    to: edit.to,
    sets: declarationsOf(edit).map(one => [one.property, one.to]),
  }))

/** Puts the whole list on the page, instead of the one that was there; answers `{ states }`. */
export const setEditsScript = (edits: readonly PageEdit[]): string => call(`set(${JSON.stringify(forPage(edits))})`)
export const editStatesScript = (): string => call('states()')
/** The element at a path: a `PageEditLook` without its place, or null. */
export const lookAtPathScript = (path: readonly PageEditStep[]): string => call(`find(${JSON.stringify(path)})`)
/** The element that `DEEP_PICKER_SCRIPT` left there. */
export const lookAtPickedScript = (): string => call('picked()')
/** The ring around the element that was looked at last. */
export const ringScript = (isOn: boolean): string => call(`ring(${isOn})`)
export const markScript = (mark: string | null): string => call(`mark(${JSON.stringify(mark)})`)
/** What the page has with the changes on it (`PageEditExpected[]`), and what it has of that later. */
export const expectedScript = (): string => call('expected()')
export const nowScript = (expected: readonly PageEditExpected[], edits: readonly PageEdit[]): string => {
  const byId = new Map(forPage(edits).map(edit => [edit.id, edit]))
  return call(`now(${JSON.stringify(expected.flatMap(({ has: _, ...one }) => { const edit = byId.get(one.id); return edit ? [{ ...one, what: edit.what, sets: edit.sets }] : [] }))})`)
}
export const showScript = (): string => call('show()')
export const scrollScript = (at: readonly [number, number]): string => call(`scroll(${JSON.stringify(at)})`)
/** Colours of CSS as #rrggbb, null for what is none. */
export const coloursScript = (list: readonly string[]): string => call(`colours(${JSON.stringify(list)})`)

/** What a change should look like in the code's page: where its element stands, and the values as the browser reads them. */
export interface PageEditExpected {
  id: string
  path: PageEditStep[]
  tagName: string
  name: string
  has: string[]
}

const STATES: readonly PageEditState[] = ['on', 'gone', 'elsewhere', 'refused']
/** What the page says of each change; one that it does not name counts as gone. */
export function readStates(answer: unknown, edits: readonly PageEdit[]): Record<string, PageEditState> {
  const said = typeof answer === 'object' && answer !== null ? (answer as { states?: Record<string, unknown> }).states : undefined
  return Object.fromEntries(edits.map(edit => [edit.id, STATES.find(state => state === said?.[edit.id]) ?? 'gone']))
}
