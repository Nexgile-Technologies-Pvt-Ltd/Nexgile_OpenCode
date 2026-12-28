/**
 * Passwords stay dots in a film (CWK-5). People watch it who do not know them, and an application can show what a password field holds: behind a
 * button "Show password", in another field that takes its place, or as text on the next page.
 *
 * While a browser is filmed a script in a world of its own, which the page cannot see, knows what its password fields hold and the
 * passwords that were typed by name, and draws dots where the page would show one of them. It acts on a change of the page before that is painted, so
 * no picture has it. A page that shows none is not touched. The pictures that an agent takes of the page have the dots too.
 *
 * Not covered: what is drawn on a canvas, and what a frame of another site shows beyond the dots of its own password fields.
 */
import type { CDPSession, Page } from 'playwright-core'

const WORLD = 'nexgile-film-cover'
/** A shorter password is covered where a field holds it alone: as a part of a text it would be a word like others. */
const PART_OF_TEXT_FROM = 6

/** In the page. `values`: the passwords that were typed by name. */
const COVER_SCRIPT = String.raw`((values) => {
  if (globalThis.nexgileFilmCover) return globalThis.nexgileFilmCover(values)
  const typedByName = new Set()
  /** What each password field holds, also after it is gone. */
  const inFields = new Map()
  const covered = new WeakSet()
  const watched = new WeakSet()
  const roots = []
  const isField = (el) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
  const cover = (el) => {
    if (!el || !el.style) return
    covered.add(el)
    if (el.style.getPropertyValue('-webkit-text-security') !== 'disc') el.style.setProperty('-webkit-text-security', 'disc', 'important')
  }
  let passwords = []
  const isIn = (text) => !!text && passwords.some((password) => text === password || (password.length >= ${PART_OF_TEXT_FROM} && text.includes(password)))
  const coverTexts = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return isIn(node.data.trim()) && cover(node.parentElement)
    if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return
    const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    while (texts.nextNode()) if (isIn(texts.currentNode.data.trim())) cover(texts.currentNode.parentElement)
  }
  /** Learns what the password fields hold and covers the other fields that hold it. True when there was something new. */
  const lookAtFields = (root) => {
    let isNew = false
    const fields = [...root.querySelectorAll('input, textarea')]
    for (const el of fields) {
      if (el.type !== 'password' || !el.value || inFields.get(el) === el.value) continue
      inFields.set(el, el.value)
      isNew = true
    }
    if (isNew) passwords = [...new Set([...typedByName, ...inFields.values()])]
    if (passwords.length > 0) for (const el of fields) if (el.type !== 'password' && isIn(el.value)) cover(el)
    return isNew
  }
  const lookAgain = () => {
    if (roots.map(lookAtFields).some(Boolean)) roots.forEach(coverTexts)
  }
  const watch = (root) => {
    if (watched.has(root)) return
    watched.add(root)
    roots.push(root)
    new MutationObserver((changes) => {
      for (const { type, target, attributeName, oldValue, addedNodes } of changes) {
        if (type === 'attributes') {
          if (attributeName === 'type' && String(oldValue).toLowerCase() === 'password') cover(target)
          else if (covered.has(target)) cover(target)
        } else if (passwords.length > 0) (type === 'characterData' ? [target] : [...addedNodes]).forEach(coverTexts)
      }
      lookAgain()
    }).observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['type', 'value', 'style', 'class', 'hidden'], attributeOldValue: true })
    // before the page's own handlers, and once more after them: a field that gets its text from a script changes nothing else
    for (const name of ['focusin', 'input', 'change', 'keydown', 'click']) root.addEventListener(name, (event) => {
      // the first of the path is the field itself, also in a component with a tree of its own
      const el = event.composedPath()[0]
      if (isField(el)) watch(el.getRootNode())
      lookAgain()
      requestAnimationFrame(lookAgain)
    }, true)
  }
  globalThis.nexgileFilmCover = (more) => {
    for (const value of more) typedByName.add(value)
    passwords = [...new Set([...typedByName, ...inFields.values()])]
    lookAgain()
    if (passwords.length > 0) roots.forEach(coverTexts)
  }
  watch(document)
  globalThis.nexgileFilmCover(values)
})`

interface Covered {
  page: Page
  session: CDPSession
  script: string | null
}

export class FilmCovers {
  private readonly covered = new Map<string, Covered>()
  /** Typed by name while something is filmed. */
  private readonly passwords = new Set<string>()

  /** From now on, also after a navigation. Throws when it cannot be: then the browser may not be filmed. */
  async cover(id: string, page: Page): Promise<void> {
    if (this.covered.get(id)?.page === page) return
    const session = await page.context().newCDPSession(page)
    const it: Covered = { page, session, script: null }
    // isolated worlds and scripts for new documents belong to this domain
    await session.send('Page.enable')
    await this.write(it)
    this.uncover(id)
    this.covered.set(id, it)
  }

  /** A password was typed by name: no page of the filmed browsers shows it. */
  async know(password: string): Promise<void> {
    if (this.covered.size === 0 || this.passwords.has(password)) return
    this.passwords.add(password)
    try {
      await Promise.all([...this.covered.values()].map((it) => this.write(it)))
    } catch {
      this.passwords.delete(password)
      throw new Error('Nothing was typed: the page is filmed, and the password could not be covered in it. Try it again.')
    }
  }

  uncover(id: string): void {
    const it = this.covered.get(id)
    if (!it) return
    this.covered.delete(id)
    if (this.covered.size === 0) this.passwords.clear()
    void it.session.detach().catch(() => {})
  }

  private async write(it: Covered): Promise<void> {
    const before = it.script
    const { identifier } = await it.session.send('Page.addScriptToEvaluateOnNewDocument', { source: `${COVER_SCRIPT}(${JSON.stringify([...this.passwords])})`, worldName: WORLD, runImmediately: true })
    it.script = identifier
    if (before) await it.session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: before })
  }
}
