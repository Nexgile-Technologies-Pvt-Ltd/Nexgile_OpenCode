// The visitor's bar on a page of an app behind a preview address (SHW-2, docs/cloud/previews.md). It runs inside the app's page, beside code that
// anybody may have written: so it shows only what the app may know, and what a visitor writes is typed into a frame of another address
// (comment.js), where the app reads nothing and presses nothing.
//
// It changes the page as little as it can: one element behind the body, with a closed shadow of its own, and a margin that makes room for the bar.
(() => {
  'use strict'
  const script = document.currentScript
  const about = JSON.parse(script?.dataset.nexgile ?? 'null')
  script?.remove()
  if (!about || window.top !== window || window.__nexgilePreviewBar) return
  Object.defineProperty(window, '__nexgilePreviewBar', { value: true })
  // As they are before the app puts its own in their place
  const { fetch, setTimeout, clearTimeout, getComputedStyle } = window
  const LOOK_MS = 3_000
  const KEEP = 'nexgile-preview-bar'

  const { words } = about
  /** A text with something put in where it says `{{name}}`: text, or an element. */
  const fill = (text, values) => text.split(/\{\{(\w+)\}\}/).map((part, i) => (i % 2 === 0 ? part : values[part] ?? '')).filter((part) => part !== '')
  const el = (tag, props = {}, ...children) => {
    const made = document.createElement(tag)
    for (const [name, value] of Object.entries(props)) {
      if (name.startsWith('on')) made.addEventListener(name.slice(2), value)
      else if (value !== null && value !== undefined && value !== false) made.setAttribute(name, value === true ? '' : value)
    }
    made.append(...children.filter((child) => child !== null))
    return made
  }

  const STYLE = `
    :host { all: initial !important; position: fixed !important; inset: 0 !important; width: 100% !important; height: 100% !important; display: block !important; pointer-events: none !important; z-index: 2147483647 !important; color-scheme: light dark !important; background: none !important; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    .bar, .again { font: 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; color: light-dark(#12302d, #dff3f0); background: light-dark(#dcefed, #17322f); pointer-events: auto; }
    .bar { position: absolute; left: 0; right: 0; top: 0; display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center; padding: 6px 12px; border-bottom: 1px solid light-dark(#b9dbd7, #2b514c); }
    .bottom .bar { top: auto; bottom: 0; border-bottom: 0; border-top: 1px solid light-dark(#b9dbd7, #2b514c); }
    .says { margin: 0; flex: 1 1 14rem; min-width: 0; overflow-wrap: anywhere; }
    .buttons { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    bdi { unicode-bidi: isolate; }
    button { font: inherit; color: inherit; min-height: 32px; padding: 4px 12px; border-radius: 8px; border: 1px solid light-dark(#8fbdb7, #4d7f78); background: light-dark(#ffffff, #0d211f); cursor: pointer; }
    button:hover { background: light-dark(#f1f9f8, #1d3c38); }
    button:focus-visible { outline: 2px solid light-dark(#00695f, #7fdcd0); outline-offset: 2px; }
    .quiet { border-color: transparent; background: transparent; padding: 4px 8px; }
    .again { position: absolute; right: 8px; bottom: 8px; border-radius: 999px; }
    .layer { position: absolute; inset: 0; pointer-events: auto; cursor: crosshair; background: transparent; }
    .around { position: absolute; border: 2px solid #d6117f; border-radius: 4px; box-shadow: 0 0 0 2px rgba(255, 255, 255, .8); pointer-events: none; }
    .card { position: absolute; right: 16px; bottom: 16px; width: min(360px, calc(100% - 32px)); height: 220px; max-height: calc(100% - 72px); border: 1px solid light-dark(#cfd8da, #3a4a4b); border-radius: 12px; background: light-dark(#ffffff, #17201f); box-shadow: 0 8px 30px rgba(0, 0, 0, .25); pointer-events: auto; color-scheme: light dark; }
    .away { position: absolute; left: -10px; top: -10px; width: 1px; height: 1px; border: 0; visibility: hidden; }
    .over { position: absolute; inset: 0; pointer-events: auto; background: light-dark(#f7f9f9, #101716); }
    @media (pointer: coarse) { button { min-height: 44px; } }
    @media (max-width: 480px) { .card { right: 8px; bottom: 8px; width: calc(100% - 16px); } }
    .kept { position: absolute; left: 0; top: 0; height: 1px; width: var(--nexgile-preview-room, 0px); visibility: hidden; }
    @media print { :host { display: none !important; } }
    @media (forced-colors: active) { .bar, .card { border: 1px solid CanvasText; } }`

  const day = (iso) => {
    const at = new Date(iso)
    const now = new Date()
    const locale = about.language === 'en' ? 'en-GB' : about.language
    if (at.toDateString() === now.toDateString()) return fill(words.today, { time: at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) }).join('')
    return at.toLocaleDateString(locale, { day: 'numeric', month: 'long', ...(at.getFullYear() !== now.getFullYear() && { year: 'numeric' }) })
  }

  const host = document.createElement('nexgile-preview')
  const root = host.attachShadow({ mode: 'closed', delegatesFocus: false })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(STYLE)
  root.adoptedStyleSheets = [sheet]
  const room = new CSSStyleSheet()

  const state = { side: 'top', isHidden: false, isPicking: false, isOver: false, target: null, code: { branch: about.branch, commit: about.commit }, until: about.until }
  try {
    state.isHidden = sessionStorage.getItem(KEEP) === 'hidden'
  } catch {
    // the browser keeps nothing for this page
  }

  const says = el('p', { class: 'says' })
  const live = el('p', { class: 'says', role: 'status', hidden: true })
  const commentButton = el('button', { type: 'button', onclick: () => pick() }, words.comment)
  const wholeButton = el('button', { type: 'button', hidden: true, onclick: () => choose(null) }, words.whole)
  const cancelButton = el('button', { type: 'button', hidden: true, onclick: () => stopPicking(true) }, words.cancel)
  const hideButton = el('button', { type: 'button', class: 'quiet', 'aria-label': words.hide, title: words.hide, onclick: () => hide(true) }, '\u2715')
  const buttons = el('div', { class: 'buttons' }, about.comments ? commentButton : null, wholeButton, cancelButton, hideButton)
  const bar = el('div', { class: 'bar', role: 'region', 'aria-label': words.name }, says, live, buttons)
  const again = el('button', { type: 'button', class: 'again', hidden: true, onclick: () => hide(false) }, words.name)
  again.setAttribute('aria-label', words.show)
  const layer = el('div', { class: 'layer', hidden: true })
  const around = el('div', { class: 'around', hidden: true })
  const frameBox = el('div')
  // As wide as the room is high: an app that sets its style sheets anew (a dev server does, with each change of the code) takes the room away
  // without a word, and then this changes
  const roomKept = el('div', { class: 'kept', 'aria-hidden': 'true' })
  const box = el('div', { lang: about.language }, layer, around, bar, again, frameBox, roomKept)
  root.append(box)

  function tell() {
    const { branch, commit } = state.code
    const at = commit ? commit.slice(0, 7) : null
    const shows = branch && at ? fill(words.at, { branch: el('bdi', {}, branch), commit: at }) : at ? fill(words.commit, { commit: at }) : branch ? [el('bdi', {}, branch)] : []
    says.replaceChildren(el('strong', {}, ...(about.maker ? fill(words.of, { name: el('bdi', {}, about.maker) }) : [words.ofOwner])), ...(shows.length ? [' \u00b7 ', ...shows] : []), ' \u00b7 ', ...fill(words.until, { day: day(state.until) }))
  }

  // ── its place ──────────────────────────────────────────────────────────────

  const isOurs = (node) => node === host
  const under = (x, y) => {
    let found = document.elementsFromPoint(x, y).find((one) => !isOurs(one)) ?? null
    // Into the parts of the page that have a shadow of their own
    for (let inner = found?.shadowRoot; inner; inner = found?.shadowRoot) {
      const next = inner.elementsFromPoint?.(x, y).find((one) => !isOurs(one) && inner.contains(one))
      if (!next || next === found) break
      found = next
    }
    return found
  }

  /** Something of the app that stays where it is when the page moves would lie below the bar. */
  function isTaken(side) {
    const height = bar.offsetHeight || 40
    const y = side === 'top' ? height / 2 : innerHeight - height / 2
    return [0.05, 0.25, 0.5, 0.75, 0.95].some((part) => {
      for (let at = under(innerWidth * part, y); at && at !== document.documentElement && at !== document.body; at = at.parentElement ?? at.getRootNode().host ?? null) {
        const { position } = getComputedStyle(at)
        if (position === 'fixed' || position === 'sticky') return true
      }
      return false
    })
  }

  let isSettled = false
  function place() {
    if (!isSettled && !state.isHidden && !state.isPicking) {
      // Only once each way: a bar that jumps to and fro helps nobody
      if (state.side === 'top' && isTaken('top') && !isTaken('bottom')) {
        state.side = 'bottom'
        isSettled = true
      }
    }
    box.className = state.side
    const height = state.isHidden || state.isOver ? 0 : bar.offsetHeight
    room.replaceSync(height === 0 ? '' : `@media screen { html { margin-${state.side}: ${height}px !important; --nexgile-preview-room: ${height}px; } }`)
    if (!document.adoptedStyleSheets.includes(room)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, room]
  }

  function hide(isHidden) {
    state.isHidden = isHidden
    bar.hidden = isHidden
    again.hidden = !isHidden
    try {
      if (isHidden) sessionStorage.setItem(KEEP, 'hidden')
      else sessionStorage.removeItem(KEEP)
    } catch {
      // the browser keeps nothing for this page
    }
    place()
    ;(isHidden ? again : hideButton).focus()
  }

  function put() {
    // While the app shows a window of its own, only what is in it can be pressed
    const home = [...document.querySelectorAll('dialog:modal')].at(-1) ?? document.documentElement
    const isInside = home !== document.documentElement
    if (host.parentNode !== home && !(host.isConnected && card)) {
      home.append(host)
      if (isInside && host.showPopover) {
        host.popover = 'manual'
        host.showPopover()
      } else host.removeAttribute('popover')
    }
  }

  // ── what the app shows now, and whether it is still open ─────────────────────

  let timer
  async function look() {
    clearTimeout(timer)
    try {
      const answer = await fetch('/.nexgile/live', { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } })
      const said = await answer.json()
      if (said.nexgile === 'open') {
        if (said.commit !== null && (said.commit !== state.code.commit || said.branch !== state.code.branch || said.until !== state.until)) {
          state.code = { branch: said.branch, commit: said.commit }
          state.until = said.until
          tell()
          place()
        }
      } else if (said.nexgile === 'over') over()
    } catch {
      // away for a moment: asked again
    }
    if (!state.isOver) timer = setTimeout(look, document.visibilityState === 'visible' ? LOOK_MS : 10 * LOOK_MS)
  }

  function over() {
    if (state.isOver) return
    state.isOver = true
    if (!card || card.hidden) return location.replace(about.gone)
    // Somebody writes a comment: their words stay, and the app goes
    stopPicking(false)
    document.body?.remove()
    layer.before(el('div', { class: 'over' }))
    live.replaceChildren(words.over, ' ', el('a', { href: about.gone, target: '_blank', rel: 'noopener' }, words.open))
    says.hidden = commentButton.hidden = hideButton.hidden = true
    live.hidden = bar.hidden = false
    again.hidden = true
  }

  // ── choosing what a comment is about ─────────────────────────────────────────

  const named = (target) => {
    const text = (target.getAttribute?.('aria-label') || target.innerText || target.getAttribute?.('alt') || target.getAttribute?.('placeholder') || target.getAttribute?.('title') || '').replace(/\s+/g, ' ').trim()
    return text.slice(0, 300)
  }

  function outline(target) {
    const rect = target?.getBoundingClientRect()
    around.hidden = !rect || rect.width + rect.height === 0
    if (around.hidden) return
    const left = Math.max(0, rect.left - 3)
    const top = Math.max(0, rect.top - 3)
    around.setAttribute('style', '')
    Object.assign(around.style, { left: `${left}px`, top: `${top}px`, width: `${Math.min(innerWidth, rect.right + 3) - left}px`, height: `${Math.min(innerHeight, rect.bottom + 3) - top}px` })
  }

  const follow = (event) => {
    state.target = under(event.clientX, event.clientY)
    outline(state.target)
  }
  const focused = () => {
    const at = document.activeElement
    if (!at || isOurs(at) || at === document.body) return
    state.target = at
    outline(at)
    live.textContent = named(at) ? fill(words.press, { what: named(at).slice(0, 80) }).join('') : words.pressHere
  }
  const keys = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopImmediatePropagation()
      stopPicking(true)
    } else if (event.key === 'Enter' && !isOurs(document.activeElement) && document.activeElement !== document.body) {
      event.preventDefault()
      event.stopImmediatePropagation()
      choose(document.activeElement)
    }
  }
  const moved = () => outline(state.target)

  function pick() {
    if (state.isPicking || !about.comments) return
    state.isPicking = true
    if (card) card.hidden = true
    else put()
    layer.hidden = wholeButton.hidden = cancelButton.hidden = live.hidden = false
    says.hidden = commentButton.hidden = hideButton.hidden = true
    live.textContent = words.choose
    layer.addEventListener('pointermove', follow)
    layer.addEventListener('click', chosen)
    window.addEventListener('keydown', keys, true)
    document.addEventListener('focusin', focused, true)
    window.addEventListener('scroll', moved, { capture: true, passive: true })
    wholeButton.focus()
    place()
  }

  function stopPicking(isCancelled) {
    if (!state.isPicking) return
    state.isPicking = false
    layer.hidden = wholeButton.hidden = cancelButton.hidden = live.hidden = around.hidden = true
    says.hidden = commentButton.hidden = hideButton.hidden = false
    layer.removeEventListener('pointermove', follow)
    layer.removeEventListener('click', chosen)
    window.removeEventListener('keydown', keys, true)
    document.removeEventListener('focusin', focused, true)
    window.removeEventListener('scroll', moved, true)
    state.target = null
    if (isCancelled) {
      if (card && card.dataset.kept) card.hidden = false
      commentButton.focus()
    }
    place()
  }

  const chosen = (event) => {
    event.preventDefault()
    choose(under(event.clientX, event.clientY))
  }

  /** A way to the element that a person can read, and that finds it alone. */
  function selectorOf(target) {
    const own = (one) => {
      const tag = one.localName
      if (one.id && !/\d{4,}|[:.]/.test(one.id)) return { text: `${tag}#${CSS.escape(one.id)}`, isAlone: true }
      for (const name of ['data-testid', 'data-test', 'data-cy', 'name', 'aria-label']) {
        const value = one.getAttribute(name)
        if (value && value.length < 80) return { text: `${tag}[${name}=${JSON.stringify(value)}]`, isAlone: false }
      }
      const same = [...(one.parentElement?.children ?? [])].filter((other) => other.localName === tag)
      return { text: same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(one) + 1})` : tag, isAlone: false }
    }
    const parts = []
    const within = target.getRootNode()
    for (let at = target; at && at !== document.documentElement && parts.length < 8; at = at.parentElement) {
      const { text, isAlone } = own(at)
      parts.unshift(text)
      const way = parts.join(' > ')
      try {
        if (isAlone || within.querySelectorAll(way).length === 1) return way
      } catch {
        // a name that no selector can hold
      }
    }
    return parts.join(' > ')
  }

  // ── the picture ──────────────────────────────────────────────────────────────

  const MOST_PARTS = 4_000
  const MOST_CHARS = 6_000_000
  const PAINT_MS = 1_500
  const px = (n) => `${Math.round(n * 100) / 100}px`

  /**
   * What the window shows, as a list of boxes, texts and pictures at their places. The frame draws it. Nothing is loaded for it: a picture of another
   * address, which a page may show but not read, becomes a grey box.
   */
  function picture() {
    const until = performance.now() + PAINT_MS
    const width = document.documentElement.clientWidth
    const height = innerHeight
    const paper = document.implementation.createHTMLDocument('')
    let parts = 0
    let chars = 0
    const dataOf = (source, w, h) => {
      try {
        const canvas = document.createElement('canvas')
        const scale = Math.min(1, 1_600 / Math.max(w, h, 1))
        canvas.width = Math.max(1, Math.round(w * scale))
        canvas.height = Math.max(1, Math.round(h * scale))
        canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height)
        const url = canvas.toDataURL('image/webp', 0.8)
        chars += url.length
        return chars > MOST_CHARS ? null : url
      } catch {
        return null
      }
    }
    const pieces = []
    const see = (clip, rect) => ({ left: Math.max(clip.left, rect.left), top: Math.max(clip.top, rect.top), right: Math.min(clip.right, rect.right), bottom: Math.min(clip.bottom, rect.bottom) })
    const isSeen = (r) => r.right - r.left > 0.5 && r.bottom - r.top > 0.5
    const put = (into, rect, clip, opacity, tag = 'div') => {
      const piece = paper.createElement(tag)
      Object.assign(piece.style, { position: 'absolute', left: px(rect.left), top: px(rect.top), width: px(rect.width), height: px(rect.height), boxSizing: 'border-box', margin: '0', ...(opacity < 1 && { opacity: String(opacity) }) })
      const seen = see(clip, rect)
      if (seen.left > rect.left || seen.top > rect.top || seen.right < rect.right || seen.bottom < rect.bottom) piece.style.clipPath = `inset(${px(seen.top - rect.top)} ${px(rect.right - seen.right)} ${px(rect.bottom - seen.bottom)} ${px(seen.left - rect.left)})`
      into.push(piece)
      parts++
      return piece
    }
    const BOX = ['backgroundColor', 'backgroundClip', 'borderTop', 'borderRight', 'borderBottom', 'borderLeft', 'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius', 'boxShadow']
    const FONT = ['color', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'textDecorationLine', 'textDecorationColor', 'textTransform', 'textShadow', 'direction']
    const words = (into, text, rect, clip, opacity, style) => {
      const piece = put(into, rect, clip, opacity, 'span')
      for (const name of FONT) piece.style[name] = style[name]
      Object.assign(piece.style, { whiteSpace: 'pre', lineHeight: px(rect.height), overflow: 'visible' })
      // eslint-disable-next-line no-control-regex
      piece.textContent = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    }
    const lines = (into, node, clip, opacity, style) => {
      const range = document.createRange()
      const text = node.data
      let from = 0
      let last = null
      const line = (to) => {
        const said = text.slice(from, to)
        if (last && said.trim() !== '' && isSeen(see(clip, last))) words(into, said.replace(/[\n\t]+/g, ' '), last, clip, opacity, style)
      }
      range.selectNodeContents(node)
      if (![...range.getClientRects()].some((rect) => isSeen(see(clip, rect)))) return
      for (let i = 0; i < text.length && i < 5_000; i++) {
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        const rect = range.getClientRects()[0]
        if (!rect || rect.width === 0) continue
        if (last && Math.abs(rect.top - last.top) < 2 && rect.left >= last.left) last = { left: last.left, top: last.top, right: rect.right, bottom: last.bottom, width: rect.right - last.left, height: last.height }
        else {
          line(i)
          from = i
          last = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }
        }
      }
      line(text.length)
    }
    const paint = (node, layers, clip, opacity) => {
      if (parts > MOST_PARTS || performance.now() > until || isOurs(node)) return
      const style = getComputedStyle(node)
      if (style.display === 'none' || Number(style.opacity) === 0) return
      const isAbove = style.position !== 'static' || Number(style.opacity) < 1 || style.transform !== 'none'
      const z = Number.parseInt(style.zIndex, 10) || 0
      // What stands above the rest of the page is painted after it
      const mine = isAbove ? { z, order: layers.length, list: [] } : null
      if (mine) layers.push(mine)
      const into = mine?.list ?? layers.current
      const before = layers.current
      layers.current = into
      const shown = opacity * Number(style.opacity)
      const rect = node.getBoundingClientRect()
      const hides = style.visibility !== 'visible'
      const around = style.position === 'fixed' ? { left: 0, top: 0, right: width, bottom: height } : clip
      if (!hides && style.display !== 'contents' && isSeen(see(around, rect)) && node !== document.documentElement && node !== document.body) {
        const tag = node.localName
        if (node instanceof SVGSVGElement) {
          const copy = node.cloneNode(true)
          copy.querySelectorAll('script, foreignObject, image, a').forEach((one) => one.remove())
          const piece = put(into, rect, around, shown)
          piece.style.color = style.color
          copy.setAttribute('width', String(rect.width))
          copy.setAttribute('height', String(rect.height))
          copy.setAttribute('style', `fill:${style.fill};stroke:${style.stroke};stroke-width:${style.strokeWidth};display:block`)
          chars += copy.outerHTML.length
          if (chars < MOST_CHARS) piece.append(paper.adoptNode(copy))
        } else {
          const piece = put(into, rect, around, shown)
          for (const name of BOX) piece.style[name] = style[name]
          if (/gradient\(/.test(style.backgroundImage) && !/url\(/.test(style.backgroundImage)) piece.style.backgroundImage = style.backgroundImage
          if (tag === 'img' || tag === 'canvas' || tag === 'video') {
            const url = dataOf(node, node.naturalWidth || node.videoWidth || node.width || rect.width, node.naturalHeight || node.videoHeight || node.height || rect.height)
            if (url) Object.assign(piece.style, { backgroundImage: `url("${url}")`, backgroundSize: { contain: 'contain', cover: 'cover', none: 'auto', 'scale-down': 'contain' }[style.objectFit] ?? '100% 100%', backgroundRepeat: 'no-repeat', backgroundPosition: style.objectPosition })
            else piece.style.backgroundColor = '#c8ced0'
          } else if (tag === 'iframe' || tag === 'object' || tag === 'embed') piece.style.backgroundColor = '#c8ced0'
          else if (tag === 'input' || tag === 'textarea' || tag === 'select') {
            const isTicked = node.type === 'checkbox' || node.type === 'radio'
            const value = isTicked ? (node.checked ? '\u2713' : '') : node.type === 'password' ? '\u2022'.repeat(Math.min(node.value.length, 12)) : tag === 'select' ? node.selectedOptions[0]?.label ?? '' : ['color', 'range', 'file', 'image'].includes(node.type) ? '' : node.value || node.placeholder || ''
            if (isTicked && style.appearance !== 'none') Object.assign(piece.style, { border: '1px solid #767676', borderRadius: node.type === 'radio' ? '50%' : '2px' })
            const inner = { left: rect.left + Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.borderLeftWidth), top: rect.top + Number.parseFloat(style.borderTopWidth), right: rect.right, bottom: rect.bottom }
            const box = { ...inner, width: Math.max(0, inner.right - inner.left), height: Math.max(0, inner.bottom - inner.top) }
            if (value !== '') words(into, value.split('\n')[0], box, see(around, rect), node.value || isTicked ? shown : shown * 0.6, style)
          }
        }
      }
      if (!(node instanceof SVGElement) && !['iframe', 'object', 'embed', 'img', 'canvas', 'video', 'input', 'textarea', 'select', 'script', 'style', 'noscript', 'template', 'head'].includes(node.localName)) {
        const inside = style.overflowX !== 'visible' || style.overflowY !== 'visible' ? see(around, rect) : around
        const inner = node === document.documentElement || node === document.body ? clip : inside
        for (const pseudo of ['::before', '::after']) {
          const extra = getComputedStyle(node, pseudo)
          const text = /^"(.*)"$/s.exec(extra.content)?.[1]
          if (!hides && text && extra.position === 'static' && extra.display !== 'none') {
            // Its place is not told: it stands at the edge of the element's own words
            const size = Number.parseFloat(extra.fontSize) || 16
            const at = pseudo === '::before' ? rect.left + Number.parseFloat(style.paddingLeft) : rect.right - Number.parseFloat(style.paddingRight) - size * text.length * 0.6
            words(layers.current, text, { left: at, top: rect.top, right: at + size * text.length, bottom: rect.bottom, width: size * text.length, height: rect.height }, inner, shown, extra)
          }
        }
        for (const child of (node.shadowRoot ?? node).childNodes) {
          if (child.nodeType === 1) {
            if (child.localName === 'slot') for (const one of child.assignedNodes()) one.nodeType === 1 ? paint(one, layers, inner, shown) : one.nodeType === 3 && !hides && lines(layers.current, one, inner, shown, style)
            else paint(child, layers, inner, shown)
          } else if (child.nodeType === 3 && !hides && child.data.trim() !== '') lines(layers.current, child, inner, shown, style)
        }
      }
      layers.current = before
    }
    const layers = []
    layers.current = pieces
    const whole = { left: 0, top: 0, right: width, bottom: height }
    paint(document.documentElement, layers, whole, 1)
    const sheetOf = paper.createElement('div')
    const colour = [document.body, document.documentElement].map((one) => one && getComputedStyle(one).backgroundColor).find((one) => one && one !== 'rgba(0, 0, 0, 0)' && one !== 'transparent')
    Object.assign(sheetOf.style, { position: 'relative', width: px(width), height: px(height), overflow: 'hidden', background: colour ?? (matchMedia('(prefers-color-scheme: dark)').matches && getComputedStyle(document.documentElement).colorScheme.includes('dark') ? '#121212' : '#ffffff') })
    const sorted = layers.slice().sort((a, b) => a.z - b.z || a.order - b.order)
    sheetOf.append(...sorted.filter(({ z }) => z < 0).flatMap(({ list }) => list), ...pieces, ...sorted.filter(({ z }) => z >= 0).flatMap(({ list }) => list))
    const text = new XMLSerializer().serializeToString(sheetOf)
    if (text.length > 2 * MOST_CHARS) return null
    return { width, height, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject x="0" y="0" width="${width}" height="${height}">${text}</foreignObject></svg>` }
  }

  // ── the card, in a frame of another address ──────────────────────────────────

  let card = null
  let isReady = false
  let waiting = null

  function choose(target) {
    const at = target && target !== document.body && target !== document.documentElement ? target : null
    const rect = at?.getBoundingClientRect() ?? { x: 0, y: 0, width: innerWidth, height: innerHeight }
    const comment = {
      place: {
        path: `${location.pathname}${location.search}${location.hash}`.slice(0, 2_000),
        title: document.title.slice(0, 200),
        selector: at ? selectorOf(at).slice(0, 500) : '',
        tag: at ? at.localName.slice(0, 40) : '',
        text: at ? named(at) : '',
        rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
        window: { width: innerWidth, height: innerHeight },
      },
      picture: null,
    }
    bar.hidden = around.hidden = true
    try {
      comment.picture = picture()
    } catch {
      // the words and the place go without it
    }
    stopPicking(false)
    bar.hidden = state.isHidden
    open(comment)
  }

  const frame = (kind) => el('iframe', { class: kind, title: kind === 'card' ? words.card : words.signIn, src: `/.nexgile/comment${kind === 'card' ? '' : '?renew=1'}`, referrerpolicy: 'no-referrer', allow: '' })

  function open(comment) {
    waiting = comment
    if (!card) {
      card = frame('card')
      isReady = false
      frameBox.append(card)
      setTimeout(() => {
        if (isReady || !card) return
        close()
        live.textContent = words.noCard
        live.hidden = false
        setTimeout(() => { if (!state.isPicking && !state.isOver) live.hidden = true }, 10_000)
      }, 10_000)
    }
    card.hidden = false
    card.dataset.kept = '1'
    give()
  }

  function give() {
    if (!isReady || !waiting || !card) return
    card.contentWindow.postMessage({ nexgile: 'place', ...waiting }, about.comments.origin)
    waiting = null
    card.focus()
  }

  function close() {
    card?.remove()
    card = null
    isReady = false
    if (state.isOver) location.replace(about.gone)
    else commentButton.focus()
  }

  window.addEventListener('message', (event) => {
    if (!about.comments || event.origin !== about.comments.origin || typeof event.data?.nexgile !== 'string') return
    const { nexgile: what } = event.data
    if (what === 'done' && event.source !== card?.contentWindow) return [...frameBox.querySelectorAll('.away')].forEach((one) => { if (one.contentWindow === event.source) one.remove() })
    if (!card || event.source !== card.contentWindow) return
    if (what === 'ready') {
      isReady = true
      give()
    } else if (what === 'height' && Number.isFinite(event.data.height)) card.style.height = `${Math.min(Math.max(event.data.height, 120), innerHeight - 72)}px`
    else if (what === 'close') close()
    else if (what === 'aside') {
      card.hidden = true
      commentButton.focus()
    } else if (what === 'renew') {
      const away = frame('away')
      frameBox.append(away)
      setTimeout(() => away.remove(), 15_000)
    }
  })

  // ── into the page ────────────────────────────────────────────────────────────

  function begin() {
    tell()
    bar.hidden = state.isHidden
    again.hidden = !state.isHidden
    put()
    place()
    // In the next frame: a size that changes while sizes are told is an error at the window, and a dev server shows it over the whole app
    let next = 0
    const sizes = new ResizeObserver(() => {
      cancelAnimationFrame(next)
      next = requestAnimationFrame(place)
    })
    sizes.observe(bar)
    sizes.observe(roomKept)
    // A framework that writes the whole page anew takes the bar away with it
    new MutationObserver(() => { if (!host.isConnected) { put(); place() } }).observe(document.documentElement, { childList: true })
    let settle
    window.addEventListener('scroll', () => {
      clearTimeout(settle)
      settle = setTimeout(place, 300)
    }, { passive: true, capture: true })
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') look() })
    window.addEventListener('pageshow', (event) => { if (event.persisted) look() })
    look()
  }
  // The app's own code takes over its page first: an element that it does not know can confuse it then
  const soon = () => (window.requestIdleCallback ? window.requestIdleCallback(begin, { timeout: 1_000 }) : setTimeout(begin, 50))
  if (document.readyState === 'complete') soon()
  else {
    const start = () => {
      clearTimeout(late)
      soon()
    }
    // A page that never ends loading, such as one that waits for a stream, gets its bar too
    const late = setTimeout(() => {
      window.removeEventListener('load', start)
      soon()
    }, 5_000)
    window.addEventListener('load', start, { once: true })
  }
})()
