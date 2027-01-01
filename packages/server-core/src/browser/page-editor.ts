/**
 * The changes by hand of one browser of the Browser panel (SHW-5): the list that everybody sees who looks at that browser, and what it does on the page.
 * The desktop's browser and the cloud runner's each hold one for a browser and give it their way into the page (`EditablePage`).
 *
 * The list lives here and not in the app: a second window shows the same, and a page that loads again gets it again. Whoever changes it names the number of
 * the list that they saw (`rev`); an older one is refused with the newest list, so nobody writes over the change of somebody else without seeing it.
 *
 * Nothing here writes a file of the project. What was sent to the chat last is kept with what the page looked like (`sent`), so that the agent can ask
 * whether the page of the code is the same now (`check`).
 */

import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  checkedPageEdits,
  checkedTarget,
  isPageEditValue,
  pageOf,
  type PageEdit,
  type PageEditCheck,
  type PageEditLook,
  type PageEditPictures,
  type PageEdits,
  type PageEditStep,
  type PageEditStyle,
  type PageEditToken,
  PAGE_EDIT_STYLES,
} from '@nexgile/shared/protocol'
import { atomicWriteFileSync } from '@nexgile/shared/utils/files'
import { designTokens } from './design-tokens'
import {
  coloursScript,
  editStatesScript,
  expectedScript,
  lookAtPathScript,
  lookAtPickedScript,
  markScript,
  nowScript,
  PLACE_MARK,
  readStates,
  ringScript,
  scrollScript,
  setEditsScript,
  showScript,
  type PageEditExpected,
} from './page-edits'
import { placeFrom, placeScript } from './source-place'

/** A host's way into the page of one browser. */
export interface EditablePage {
  /** The value of an expression: `apart` in the world that the page's own scripts cannot see, `page` in theirs. */
  run(expression: string, world: 'apart' | 'page'): Promise<unknown>
  url(): string
  /** What the page shows now: PNG in base64. */
  picture(): Promise<string | undefined>
  /** Loads the address again (or another one) and waits until it is there. */
  load(url: string): Promise<void>
}

export interface PageEditorOptions {
  page: () => Promise<EditablePage>
  /** Whether there is a page now: the list is read without opening one. */
  isOpen: () => boolean
  /** The folder of the project that the chat works in; null when the host does not know one. */
  folder?: () => string | null
  /** Where the chat keeps its files: what was sent last is written there, so that a check works after a restart too. */
  keepIn?: () => string | null
  /** The list has changed: who looks at the browser reads it again. */
  onChange?: () => void
  warn?: (message: string) => void
}

interface Sent {
  at: number
  edits: PageEdit[]
  expected: PageEditExpected[]
}

/** In the folder of the chat: the list as it is, and what was sent last. */
export const PAGE_EDITS_FILE = 'page-edits.json'
/** A script of the page that is larger is not read for its map. */
const SCRIPT_CHARS = 8_000_000

/** Reads a text of the page's own server, as the page would. Another server is not asked, whatever the page names. */
const fetchScript = (url: string) =>
  `(() => { const at = new URL(${JSON.stringify(url)}, location.href); if (at.origin !== location.origin) return null; return fetch(at.href, { credentials: 'same-origin' }).then((answer) => (answer.ok ? answer.text() : null)).then((text) => (text && text.length < ${SCRIPT_CHARS} ? text : null)).catch(() => null) })()`

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [])

/** Whether the browser reads two values as the same: half a pixel and two steps of a colour are what a rounding makes. */
export function isSameValue(a: string, b: string): boolean {
  if (a === b) return true
  const colour = (value: string) => (/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) ? [1, 3, 5, 7].map(at => parseInt(value.slice(at, at + 2) || 'ff', 16)) : null)
  const [left, right] = [colour(a), colour(b)]
  if (left && right) return left.every((part, at) => Math.abs(part - right[at]!) <= 2)
  const [first, second] = [a.split(/\s+/), b.split(/\s+/)]
  return first.length === second.length && first.every((part, at) => {
    const other = second[at]!
    const [x, y] = [/^(-?[\d.]+)px$/.exec(part), /^(-?[\d.]+)px$/.exec(other)]
    return x && y ? Math.abs(Number(x[1]) - Number(y[1])) <= 0.5 : part === other
  })
}

export class PageEditor {
  private rev = 0
  private edits: PageEdit[] = []
  private states: PageEdits['states'] = {}
  /** Where the element of the panel stands, while the panel is open. */
  private ringed: readonly PageEditStep[] | null = null
  private sent: Sent | null = null
  /** One thing after the other: two orders to the page at once would take back each other's changes. */
  private last: Promise<unknown> = Promise.resolve()

  constructor(private readonly options: PageEditorOptions) {
    this.read()
  }

  /** What the chat had before this browser was made: its runner was started again, or its page was closed for a while. */
  private read(): void {
    const folder = this.options.keepIn?.()
    const file = folder && join(folder, PAGE_EDITS_FILE)
    if (!file || !existsSync(file)) return
    try {
      const kept: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (!isObject(kept)) return
      this.edits = checkedPageEdits(kept.edits ?? [])
      this.rev = typeof kept.rev === 'number' && Number.isInteger(kept.rev) && kept.rev >= 0 ? kept.rev : 0
      this.states = Object.fromEntries(this.edits.map(edit => [edit.id, 'elsewhere' as const]))
      if (isObject(kept.sent)) this.sent = { at: Number(kept.sent.at) || 0, edits: checkedPageEdits(kept.sent.edits), expected: Array.isArray(kept.sent.expected) ? kept.sent.expected as PageEditExpected[] : [] }
    } catch (error) {
      this.options.warn?.(`[page-edits] not read: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private keep(): void {
    const folder = this.options.keepIn?.()
    if (!folder || !existsSync(folder)) return
    try {
      atomicWriteFileSync(join(folder, PAGE_EDITS_FILE), JSON.stringify({ rev: this.rev, edits: this.edits, ...(this.sent && { sent: this.sent }) }))
    } catch (error) {
      this.options.warn?.(`[page-edits] not kept: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.last.then(work, work)
    this.last = next.catch(() => undefined)
    return next
  }

  /** What the browser's state says of it: nothing while there is no change. */
  get summary(): { rev: number; count: number } | undefined {
    return this.rev > 0 ? { rev: this.rev, count: this.edits.length } : undefined
  }

  /** The element that was just picked, or the one at a path, as the panel shows it; null when there is none. */
  look(at: 'picked' | { path: readonly PageEditStep[] }): Promise<PageEditLook | null> {
    return this.inTurn(async () => {
      const page = await this.options.page()
      const seen = await page.run(at === 'picked' ? lookAtPickedScript() : lookAtPathScript(at.path), 'apart')
      const look = await this.checkedLook(seen, page)
      if (!look) return null
      this.ringed = look.target.path
      await page.run(ringScript(true), 'apart').catch(() => undefined)
      return look
    })
  }

  private async checkedLook(seen: unknown, page: EditablePage): Promise<PageEditLook | null> {
    if (!isObject(seen) || !isObject(seen.target) || !isObject(seen.values)) return null
    const target = checkedTarget(seen.target)
    const place = await this.placeOf(page).catch(() => undefined)
    if (place) target.place = place
    const { values, words, order } = seen
    const said = isObject(words) && typeof words.text === 'string' ? words : null
    const from = (['text', 'value', 'placeholder'] as const).find(one => one === said?.from)
    const pieces = texts(said?.pieces).slice(0, 12)
    return {
      target,
      values: Object.fromEntries(PAGE_EDIT_STYLES.flatMap((style): [PageEditStyle, string][] => {
        const value = values[style]
        return typeof value === 'string' && isPageEditValue(value) ? [[style, value]] : []
      })),
      ...(said && from && { words: { text: String(said.text).slice(0, 2_000), from, ...(pieces.length > 1 && { pieces }) } }),
      ...(isObject(order) && typeof order.index === 'number' && typeof order.count === 'number' && { order: { index: order.index, count: order.count, ...(order.across === true && { across: true }) } }),
      url: pageOf(page.url()),
      tokens: await this.tokens(seen.tokens, page),
      ...(Array.isArray(seen.around) && { around: checkedTarget({ path: seen.around, tagName: 'x' }).path }),
      ...(seen.isForeignFrame === true && { isForeignFrame: true }),
    }
  }

  private async placeOf(page: EditablePage) {
    const mark = randomUUID()
    await page.run(markScript(mark), 'apart')
    try {
      const answer = await page.run(placeScript(PLACE_MARK, mark), 'page')
      return await placeFrom(answer, {
        folder: this.options.folder?.() ?? null,
        fetchText: async (url) => {
          const text = await page.run(fetchScript(url), 'apart')
          return typeof text === 'string' ? text : null
        },
      })
    } finally {
      await page.run(markScript(null), 'apart').catch(() => undefined)
    }
  }

  /** The names for the values: the page's own variables, then the project's, then the scale; each name once. */
  private async tokens(said: unknown, page: EditablePage): Promise<PageEditToken[]> {
    const kinds = ['colour', 'type', 'spacing', 'radius'] as const
    const ofPage = (Array.isArray(said) ? said : []).flatMap((one: unknown): PageEditToken[] => {
      if (!isObject(one)) return []
      const { name, css, value, variable } = one
      const kind = kinds.find(each => each === one.kind)
      if (!kind || typeof name !== 'string' || typeof css !== 'string' || typeof value !== 'string' || typeof variable !== 'string') return []
      if (!/^--[\w-]{1,120}$/.test(variable) || !isPageEditValue(css) || !isPageEditValue(value)) return []
      return [{ name: name.slice(0, 120), css, value, kind, variable }]
    })
    const own = designTokens(this.options.folder?.() ?? null).slice(0, 900)
    const colours = own.filter(token => token.kind === 'colour')
    const read = colours.length > 0 ? await page.run(coloursScript(colours.map(token => token.value)), 'apart').catch(() => []) : []
    const byColour = new Map(colours.map((token, at) => [token, Array.isArray(read) && typeof read[at] === 'string' ? read[at] as string : null]))
    const scale = new Set(own.flatMap(token => (token.isScale ? [`${token.kind} ${token.name}`] : [])))
    const chosen = new Set(own.flatMap(token => (token.isScale ? [] : [`${token.kind} ${token.name}`])))
    const seen = new Set<string>()
    const all: PageEditToken[] = [
      ...ofPage.map(token => (scale.has(`${token.kind} ${token.name}`) && !chosen.has(`${token.kind} ${token.name}`) ? { ...token, isScale: true } : token)),
      ...own.flatMap((token): PageEditToken[] => {
        const value = token.kind === 'colour' ? byColour.get(token) : token.value
        return value ? [{ name: token.name, css: value, value, kind: token.kind, ...(token.isScale && { isScale: true }) }] : []
      }),
    ]
    return all.filter((token) => {
      const key = `${token.kind} ${token.name}`
      return !seen.has(key) && seen.add(key)
    }).sort((a, b) => Number(a.isScale ?? false) - Number(b.isScale ?? false))
  }

  /** The panel is closed: no ring any more. The list stays until somebody empties it. */
  leave(): Promise<void> {
    return this.inTurn(async () => {
      if (!this.ringed) return
      this.ringed = null
      const page = await this.options.page()
      await page.run(ringScript(false), 'apart').catch(() => undefined)
    })
  }

  /** The list, with what the page says of each change now. */
  list(): Promise<PageEdits> {
    return this.inTurn(async () => {
      if (this.edits.length > 0 && this.options.isOpen()) {
        const page = await this.options.page()
        this.states = readStates(await page.run(editStatesScript(), 'apart').catch(() => null), this.edits)
      }
      return this.now()
    })
  }

  private now = (): PageEdits => ({ rev: this.rev, edits: this.edits, states: this.states })

  /** Puts `value` on the page instead of the list that had the number `rev`. Somebody else was first: their list comes back, and nothing changes. */
  set(rev: unknown, value: unknown): Promise<PageEdits & { isLate?: true }> {
    const edits = checkedPageEdits(value)
    return this.inTurn(async () => {
      if (rev !== this.rev) return { ...this.now(), isLate: true as const }
      const page = await this.options.page()
      const answer = await page.run(setEditsScript(edits), 'apart')
      this.edits = edits
      this.rev += 1
      this.states = readStates(answer, edits)
      this.keep()
      this.options.onChange?.()
      return this.now()
    })
  }

  /** The page was loaded again: it gets the list again. */
  again(): Promise<void> {
    if (this.edits.length === 0 && !this.ringed) return Promise.resolve()
    return this.inTurn(async () => {
      if (!this.options.isOpen()) return
      const page = await this.options.page()
      this.states = readStates(await page.run(setEditsScript(this.edits), 'apart'), this.edits)
      if (this.ringed) await page.run(lookAtPathScript(this.ringed), 'apart').then(seen => page.run(ringScript(seen !== null), 'apart')).catch(() => undefined)
      this.options.onChange?.()
    }).catch((error: unknown) => this.options.warn?.(`[page-edits] not put on again: ${error instanceof Error ? error.message : String(error)}`))
  }

  /** The page as the code draws it and with the changes, for the chat. It also keeps what the page looks like now, for `check`. */
  pictures(): Promise<PageEditPictures> {
    return this.inTurn(async () => {
      const page = await this.options.page()
      if (this.edits.length === 0) return {}
      await page.run(ringScript(false), 'apart').catch(() => undefined)
      // The values before anything else: they are what counts, the pictures are for people
      await page.run(setEditsScript(this.edits), 'apart')
      const expected = await page.run(expectedScript(), 'apart')
      this.sent = { at: Date.now(), edits: this.edits, expected: Array.isArray(expected) ? expected as PageEditExpected[] : [] }
      this.keep()
      const scrolled = await page.run(showScript(), 'apart').catch(() => null)
      const pictures: PageEditPictures = {}
      try {
        await settle()
        const after = await page.picture().catch(() => undefined)
        await page.run(setEditsScript([]), 'apart')
        await settle()
        const before = await page.picture().catch(() => undefined)
        if (before) pictures.before = before
        if (after) pictures.after = after
      } finally {
        await page.run(setEditsScript(this.edits), 'apart').catch(() => undefined)
        if (Array.isArray(scrolled)) await page.run(scrollScript(scrolled as [number, number]), 'apart').catch(() => undefined)
        if (this.ringed) await page.run(ringScript(true), 'apart').catch(() => undefined)
      }
      return pictures
    })
  }

  /** Loads the page of the code again and compares it with what was sent to the chat last. Null when nothing was sent. */
  check(): Promise<PageEditCheck[] | null> {
    return this.inTurn(async () => {
      const { sent } = this
      if (!sent || sent.edits.length === 0) return null
      const page = await this.options.page()
      const results: PageEditCheck[] = []
      for (const url of new Set(sent.edits.map(edit => pageOf(edit.url)))) {
        const edits = sent.edits.filter(edit => pageOf(edit.url) === url)
        await page.load(url)
        const look = async () => {
          const answer = await page.run(nowScript(sent.expected, edits), 'apart')
          const now = new Map((Array.isArray(answer) ? answer : []).flatMap((one: unknown) => (isObject(one) && typeof one.id === 'string' && Array.isArray(one.has) ? [[one.id, texts(one.has)] as const] : [])))
          return edits.map((edit): PageEditCheck => {
            const wanted = sent.expected.find(one => one.id === edit.id)?.has
            const has = now.get(edit.id)
            const isSame = !!wanted && !!has && wanted.length > 0 && wanted.length === has.length && wanted.every((value, at) => isSameValue(value, has[at]!))
            return { edit, isSame, ...(has && { now: has.join(' ') }), ...(wanted && { wanted: wanted.join(' ') }) }
          })
        }
        // A page that its scripts draw needs a moment after it was loaded
        let found = await look()
        for (let turn = 0; turn < 12 && found.some(one => !one.isSame); turn++) {
          await new Promise(done => setTimeout(done, 250))
          found = await look()
        }
        results.push(...found)
      }
      return results
    })
  }
}

/** Two frames and a little: the page has painted what was changed. */
const settle = () => new Promise(done => setTimeout(done, 120))
