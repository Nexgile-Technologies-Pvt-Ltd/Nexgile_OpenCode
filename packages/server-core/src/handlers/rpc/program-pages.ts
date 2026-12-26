/**
 * DBR-10 (#1021): what the runner keeps of a turn that goes through a program whose source is lost
 * (docs/specs/lost-programs.md), beside the turn itself (`spec-test-execution.ts`):
 *
 * - the words of the pages that the browser showed, read before the turn, after every tool call of the browser and with every
 *   screen and try that the agent records: what is written there and in the labels of its fields, how much a field takes,
 *   and what a dialog of the page (`alert`) says. The platform compares them with what the agent named;
 * - a picture of the page at every `record_screen` and `record_try` that the platform took, under the name that both sides
 *   make from the call (`programPictureName`). The newest picture of the same screen or try stays. An agent often records a
 *   thing when the browser has gone on already: the target of a button after it was pressed, an answer after the way back.
 *   So a picture is taken of every page that shows new words too, and of all pages the one counts that shows most of what the
 *   call names, the newest of those that show as much.
 *
 * Values in fields are not read. Everything is done one after another, so a page is read as it was after the call before it,
 * and nothing here ever stops the turn.
 */
import { limitWords } from '@nexgile/spec-model/program-screens'
import { programPictureName } from '@nexgile/shared/specs/program-picture'
import { SPEC_PROGRAM_LIMITS } from '@nexgile/shared/specs/test-execution-runner'
import type { IBrowserPaneManager } from '../browser-pane-manager-interface'

export type ProgramBrowser = Pick<IBrowserPaneManager, 'evaluate' | 'pageCardsAsync' | 'screenshot'>

/** How long reading a page, or taking its picture, may take. */
export const PROGRAM_PAGE_STEP_MS = 5_000

/**
 * Runs in the page: its title and its words, with the words of labels, hints, buttons, choices and pictures, and of every
 * frame of the same origin (programs of that age are often made of frames).
 */
const PAGE_WORDS_SCRIPT = `(() => {
  const out = [], seen = new Set(), max = ${SPEC_PROGRAM_LIMITS.pageChars};
  let size = 0;
  const add = (v) => { const s = String(v == null ? '' : v).replace(/\\s+/g, ' ').trim(); if (s && size < max) { out.push(s.slice(0, max - size)); size += s.length + 1; } };
  const controls = (root) => {
    for (const e of root.querySelectorAll('*')) {
      if (e.shadowRoot) { add(e.shadowRoot.textContent); controls(e.shadowRoot); }
      for (const a of ['aria-label', 'placeholder', 'title', 'alt']) if (e.hasAttribute(a)) add(e.getAttribute(a));
      const tag = e.tagName;
      if (tag === 'INPUT' && ['submit', 'button', 'reset'].includes(e.type)) add(e.value || (e.type === 'submit' ? 'Submit' : e.type === 'reset' ? 'Reset' : ''));
      if ((tag === 'INPUT' || tag === 'TEXTAREA') && e.maxLength > 0) add(${JSON.stringify(limitWords(0).replace(/0$/, ''))} + e.maxLength);
      if (tag === 'OPTION') add(e.label);
      if ((tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') && e.validity && !e.validity.valid) add(e.validationMessage);
    }
  };
  const page = (w) => {
    if (seen.has(w) || seen.size > 50) return;
    seen.add(w);
    try {
      const d = w.document;
      add(d.title);
      if (d.body) add(d.body.innerText);
      controls(d);
    } catch { return; }
    for (let i = 0; i < w.length; i++) page(w[i]);
  };
  page(window);
  return out.join('\\n');
})()`

function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('page step timed out')), ms)
    timer.unref?.()
    promise.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

export interface ProgramPicture {
  name: string
  buffer: Buffer
  format: 'png' | 'jpeg'
}

/** So many pages keep their picture at a time; an agent that records an answer later than that has the page of the moment. */
const PAGES_WITH_PICTURE = 30

const plain = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().toLowerCase() : '')
const names = (v: unknown, key: string): string[] => (Array.isArray(v) ? v.map((x) => plain((x as Record<string, unknown> | null)?.[key])) : [])

/** What the page of a call shows, in the call's own words: a screen's fields and buttons, or its messages; the answer to a try. */
function shownBy(tool: string, input: unknown): string[] {
  const v = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  if (tool === 'record_try') return [plain(v.answer)].filter(Boolean)
  const parts = [...names(v.fields, 'name'), ...names(v.buttons, 'name')].filter(Boolean)
  return parts.length > 0 ? parts : [...names(v.messages, 'text'), plain(v.name)].filter(Boolean)
}

interface ToolEvent {
  type?: string
  toolName?: unknown
  toolUseId?: unknown
  input?: unknown
  isError?: unknown
  parentToolUseId?: unknown
}

export class ProgramPages {
  private readonly words = new Set<string>()
  private readonly kept = new Map<string, ProgramPicture>()
  /** Pictures of calls that the platform did not answer yet, by call. */
  private readonly waiting = new Map<string, ProgramPicture>()
  /** The pages with their pictures, as they were when the browser came to them; the one of the moment is the last. */
  private readonly seen = new Map<string, Omit<ProgramPicture, 'name'>>()
  private size = 0
  private tail: Promise<void> = Promise.resolve()

  constructor(
    private readonly browser: ProgramBrowser,
    private readonly sessionId: string,
    private readonly browserId: string,
    /** The turn's own source: its tools are not the browser's. */
    private readonly slug: string,
    private readonly stepMs = PROGRAM_PAGE_STEP_MS,
  ) {}

  /** An event of the turn. */
  on(event: unknown): void {
    const e = (event ?? {}) as ToolEvent
    if (typeof e.toolName !== 'string' || (e.type !== 'tool_start' && e.type !== 'tool_result')) return
    const own = `mcp__${this.slug}__`
    const id = typeof e.toolUseId === 'string' ? e.toolUseId : ''
    if (!e.toolName.startsWith(own)) {
      if (e.type === 'tool_result') this.read()
      return
    }
    if (e.type === 'tool_start') {
      const tool = e.toolName.slice(own.length)
      const name = programPictureName(tool, e.input)
      if (name === null) return
      let now: string | null = null
      this.then(async () => { now = await this.look() })
      this.then(async () => {
        const earlier = this.betterPage(shownBy(tool, e.input), now)
        this.waiting.set(id, { name, ...(earlier ?? (await this.shot())) })
      })
    } else {
      this.then(async () => {
        const picture = this.waiting.get(id)
        this.waiting.delete(id)
        if (!picture || e.isError === true || (!this.kept.has(picture.name) && this.kept.size >= SPEC_PROGRAM_LIMITS.pictures)) return
        this.kept.set(picture.name, picture)
      })
    }
  }

  /** Reads the page as it is once everything before is done. */
  read(): void {
    this.then(async () => {
      const page = await this.look()
      if (page === null || this.seen.has(page)) return
      const shot = await this.shot()
      this.seen.set(page, shot)
      if (this.seen.size > PAGES_WITH_PICTURE) this.seen.delete(this.seen.keys().next().value!)
    })
  }

  /** Keeps the words of the page of the moment and answers them; null while a dialog is open, and for a page without words. */
  private async look(): Promise<string | null> {
    // while a dialog of the page is open, the page itself answers nothing
    const { card } = await within(this.browser.pageCardsAsync(this.sessionId, undefined, { op: 'status' }), this.stepMs)
    if (card?.type === 'dialog') {
      this.keep(card.message)
      return null
    }
    const words = await within(this.browser.evaluate(this.browserId, PAGE_WORDS_SCRIPT), this.stepMs)
    this.keep(words)
    return plain(words) || null
  }

  private async shot(): Promise<Omit<ProgramPicture, 'name'>> {
    const shot = await within(this.browser.screenshot(this.browserId, { format: 'png' }), this.stepMs)
    return { buffer: shot.imageBuffer, format: shot.imageFormat === 'jpeg' ? 'jpeg' : 'png' }
  }

  /** The picture of an earlier page that shows more of `said` than the page of the moment does. */
  private betterPage(said: readonly string[], now: string | null): Omit<ProgramPicture, 'name'> | null {
    const shows = (page: string) => said.filter((s) => page.includes(s)).length
    let most = now === null ? 0 : shows(now)
    let best: Omit<ProgramPicture, 'name'> | null = null
    for (const [page, picture] of [...this.seen].reverse()) {
      const count = shows(page)
      if (count > most) [most, best] = [count, picture]
    }
    return best
  }

  private keep(text: unknown): void {
    if (typeof text !== 'string' || !text.trim()) return
    const page = text.slice(0, SPEC_PROGRAM_LIMITS.pageChars)
    if (this.words.has(page) || this.size + page.length > SPEC_PROGRAM_LIMITS.pagesChars) return
    this.words.add(page)
    this.size += page.length
  }

  private then(step: () => Promise<void>): void {
    // a page that is gone, or that answers too late, has no words and no picture
    this.tail = this.tail.then(step).catch(() => {})
  }

  /** Everything that was kept, once all of it is read. */
  async done(): Promise<{ pages: string[]; pictures: ProgramPicture[] }> {
    await this.tail
    return { pages: [...this.words], pictures: [...this.kept.values()] }
  }
}
