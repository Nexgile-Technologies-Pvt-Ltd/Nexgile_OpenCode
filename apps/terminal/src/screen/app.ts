/** The program on the full screen: the chat, what waits for the person, and the box a message is written in. Drawn whole from what is known. */
import type { FileSearchResult } from '@nexgile/shared/protocol'
import { commandLookedFor, fitting, menuOf, submit, type Face, type MenuItem } from '../talk/commands'
import type { Dialog } from '../talk/dialog'
import { asWritten, fileLookedFor, withMentions, writtenPath } from '../talk/files'
import { chatName } from '../talk/chats'
import { dollars } from '../talk/money'
import type { Talk } from '../talk/talk'
import { Conversation, workingWords } from './conversation'
import { Editor } from './editor'
import type { Key } from './keys'
import { readSmall } from './read-small'
import type { Frame, Terminal } from './terminal'
import { clean, fit, fitLine, lineWidth, pad, signs, width, wrap, type Line, type Piece } from './text'

const QUIET = { tone: 'quiet' } as const
const FRAME_MS = 33
/** Enter that was meant for the message box does not answer a question that has just come. */
export const SETTLES_MS = 400
const LEAVES_WITHIN_MS = 2_000
const MENU_ROWS = 8
const BOX_ROWS = 8

export interface AppOptions {
  talk: Talk
  terminal: Terminal & { ring(): void; title(text: string): void; copy(text: string): void; redraw(): void }
  /** The person leaves */
  quit(): void
  /** Ctrl+Z */
  suspend?(): void
  doctor(): Promise<Line[]>
  /** What the terminal said about its ground */
  ground?(answer: string): void
}

type Menu = { kind: 'command'; items: MenuItem[] } | { kind: 'file'; items: FileSearchResult[]; from: number; looked: string }

export class App implements Face {
  readonly editor: Editor
  private readonly talk: Talk
  private readonly conversation = new Conversation()
  private isUnfolded = false
  /** Rows above the newest one */
  private scroll = 0
  private lastCount = 0
  private chosen = 0
  private ticked = new Set<number>()
  private search = ''
  private dialogId: string | null = null
  private dialogSince = 0
  /** The person writes a message although a question waits */
  private isWriting = false
  private menu: Menu | null = null
  private menuChosen = 0
  private isMenuClosed = false
  private commands: MenuItem[] | null = null
  private pressedAt = 0
  /** Ctrl+C emptied the box while the agent works: the next one is to stop it */
  private emptiedAt = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private ticker: ReturnType<typeof setInterval> | null = null
  private drawnAt = 0
  private title = ''
  private isOver = false

  constructor(private readonly options: AppOptions) {
    this.talk = options.talk
    this.editor = new Editor([...options.talk.options.history.entries])
    this.talk.onChange = () => this.changed()
    this.talk.onGiveBack = (text) => {
      // What the person writes now stays; what comes back stands before it
      const now = this.editor.text
      this.editor.set(asWritten(text) + (now.trim() ? `\n${now}` : ''))
      this.changed()
    }
    this.talk.onCall = () => options.terminal.ring()
  }

  // ---- drawing ----

  /** Draws soon, and no more than about thirty times in a second. */
  changed(): void {
    if (this.isOver || this.timer) return
    const wait = Math.max(0, FRAME_MS - (Date.now() - this.drawnAt))
    if (wait === 0) this.draw()
    else this.timer = setTimeout(() => { this.timer = null; this.draw() }, wait)
  }

  draw(): void {
    if (this.isOver) return
    const { terminal } = this.options
    this.drawnAt = Date.now()
    terminal.draw(this.frame(terminal.columns, terminal.rows))
    const isWorking = !!this.talk.chat?.isWorking || this.talk.state !== 'ready'
    if (isWorking && !this.ticker) this.ticker = setInterval(() => this.changed(), 1_000)
    else if (!isWorking && this.ticker) { clearInterval(this.ticker); this.ticker = null }
    const title = `${isWorking ? '✱ ' : ''}${this.talk.chat ? chatName(this.talk.chat.session) : 'nexgile'}`
    if (title !== this.title) { this.title = title; terminal.title(title) }
  }

  close(): void {
    this.isOver = true
    if (this.timer) clearTimeout(this.timer)
    if (this.ticker) clearInterval(this.ticker)
    this.talk.onChange = () => {}
  }

  frame(columns: number, rows: number): Frame {
    const { talk } = this
    const dialog = this.currentDialog()
    const box = this.box(columns, Math.min(BOX_ROWS, Math.max(1, Math.floor(rows / 3))))
    const below: Line[] = [[{ text: '─'.repeat(columns), style: QUIET }], ...box.lines, ...(rows > 5 ? [fitLine(this.footer(dialog), columns)] : [])]
    const head = rows > 6 ? [this.head(columns), ...(rows > 14 ? [[]] : [])] : []
    const notes = this.notes(columns).slice(0, Math.max(1, Math.floor(rows / 4)))
    const room = rows - head.length - below.length
    // The choices come first: without them nobody could answer. Then the menu, the notes and at last the chat
    const panel = dialog ? this.choices(dialog, columns, Math.max(1, Math.min(room - 1, Math.max(6, Math.floor(room * 0.6))))) : this.menu ? this.menuRows(columns, Math.max(1, Math.min(MENU_ROWS, room - 1))) : []
    const live = !dialog && talk.chat?.isWorking ? [[], this.working(columns)] : []
    const between = [...notes, ...live, ...panel].slice(0, Math.max(0, room))
    const gap = between.length && room - between.length > 2 ? 1 : 0
    const view = Math.max(0, room - between.length - gap - (between.length ? 1 : 0))
    const lines = this.content(columns, dialog)
    // Lines that came while the person looks at older ones push nothing away
    if (this.scroll > 0) this.scroll = Math.max(0, this.scroll + lines.length - this.lastCount)
    this.lastCount = lines.length
    this.scroll = Math.min(this.scroll, Math.max(0, lines.length - view))
    const end = lines.length - this.scroll
    const shown = lines.slice(Math.max(0, end - view), end)
    // A short chat begins at the top, and the box stands at the bottom. What can be answered stands right under its question
    const free = Array.from({ length: view - shown.length }, (): Line => [])
    if (!dialog) shown.push(...free.splice(0))
    if (dialog && view > 0 && this.dialogRows(dialog, columns).length + this.scroll > view) {
      const above = Math.max(0, end - view)
      if (above > 0) shown[0] = fitLine([{ text: '… more above, Page Up shows it', style: { tone: 'warn' } }], columns)
    }
    const middle = [...shown, ...(gap ? [[]] : []), ...between, ...(between.length ? [[]] : []), ...free].slice(0, Math.max(0, room))
    while (middle.length < room) middle.push([])
    const top = head.length + middle.length + 1
    return { lines: [...head, ...middle, ...below].slice(0, rows), cursor: box.cursor && top + box.cursor.row < rows ? { row: top + box.cursor.row, column: Math.min(columns - 1, box.cursor.column) } : null }
  }

  private head(columns: number): Line {
    const { usd, limit } = this.talk.cost
    const { path, branch, model, effort, mode } = this.talk.place
    let cost = usd > 0 || limit !== null ? `${dollars(usd)}${limit === null ? '' : ` of ${dollars(limit)}`} US dollars` : ''
    let room = columns - width(cost) - (cost ? 2 : 0)
    // In a narrow window everything goes before the mode does: it says what the agent may do without asking
    if (width(mode) > room) { cost = ''; room = columns }
    const line = (...parts: Array<string | null>) => clean(parts.filter(Boolean).join(' · '))
    const inFolder = (...rest: Array<string | null>) => line(fit(clean(path.split(/[\\/]/).at(-1) || path), Math.max(6, room - width(line(...rest)) - 3)), ...rest)
    const whole = model && `${model}, ${effort}`
    const words = [line(path, branch, whole, mode), inFolder(branch, whole, mode), inFolder(branch, model, mode), inFolder(model, mode), line(model, mode), inFolder(mode)].find((one) => width(one) <= room) ?? line(mode)
    return [...pad([{ text: fit(words, room), style: QUIET }], columns - width(cost)), ...(cost ? [{ text: cost, style: QUIET }] : [])]
  }

  private content(columns: number, dialog: Dialog | null): Line[] {
    const { talk } = this
    const { chat } = talk
    const options = { cells: columns, isUnfolded: this.isUnfolded, folder: talk.folder, readFile: readSmall }
    const turns = chat?.turns ?? []
    const out: Line[] = []
    const add = (lines: Line[]) => { if (lines.length) out.push(...(out.length ? [[]] : []), ...lines) }
    let from = 0
    for (const card of talk.cards) {
      const upTo = Math.min(turns.length, Math.max(from, card.after))
      add(this.conversation.lines(turns.slice(from, upTo), options, from))
      add(card.lines(columns))
      from = upTo
    }
    add(this.conversation.lines(turns.slice(from), options, from))
    for (const text of talk.unsent) add(wrap([{ text: clean(text), style: { bold: true } }, ...(talk.canSend ? [] : [{ text: '  waits', style: QUIET }])], columns, [{ text: '> ', style: { tone: 'accent' } }], [{ text: '  ' }]))
    if (!turns.length && !talk.cards.length && !talk.unsent.length && !dialog) add(this.welcome(columns))
    if (dialog) add(this.dialogRows(dialog, columns))
    return out
  }

  private welcome(columns: number): Line[] {
    if (this.talk.isOpening) return wrap([{ text: 'Opening the chat. You can write already.', style: QUIET }], columns)
    const lines = wrap([{ text: 'What should be done here?', style: { bold: true } }], columns)
    if (this.talk.state === 'starting') lines.push(...wrap([{ text: 'Getting ready. You can write already.', style: QUIET }], columns))
    if (!this.talk.isTrusted) lines.push(...wrap([{ text: 'This folder is not trusted: its hooks, sources, skills and instructions are off, and commands ask first.', style: { tone: 'warn' } }], columns))
    return lines
  }

  private dialogRows(dialog: Dialog, columns: number): Line[] {
    return dialog.body(columns)
  }

  private notes(columns: number): Line[] {
    const { talk } = this
    const out: Line[] = []
    const { lostWords } = talk
    if (lostWords) out.push(...wrap([{ text: clean(lostWords), style: { tone: 'warn' } }], columns))
    if (talk.chat?.problem) out.push(...wrap([{ text: clean(talk.chat.problem), style: { tone: 'bad' } }], columns))
    if (talk.notice) out.push(...wrap([{ text: clean(talk.notice.text), style: { tone: talk.notice.tone ?? 'quiet' } }], columns))
    return out
  }

  private working(columns: number): Line {
    const { chat, workingSince } = this.talk
    const turn = chat?.turns.at(-1)
    const seconds = workingSince ? Math.floor((Date.now() - workingSince) / 1000) : 0
    const time = seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`
    return fitLine([{ text: '✱ ', style: { tone: 'accent' } }, { text: workingWords(turn, chat?.status), style: { tone: 'accent' } }, { text: `   ${time}`, style: QUIET }], columns)
  }

  private footer(dialog: Dialog | null): Line {
    const { talk } = this
    const quiet = (text: string): Line => [{ text, style: QUIET }]
    if (Date.now() - this.pressedAt < LEAVES_WITHIN_MS) return [{ text: 'Press Ctrl+C again to leave', style: { tone: 'warn' } }]
    if (talk.chat?.isWorking && Date.now() - this.emptiedAt < LEAVES_WITHIN_MS) return [{ text: 'Press Ctrl+C again to stop the agent', style: { tone: 'warn' } }]
    if (this.scroll > 0) return quiet(`${this.scroll.toLocaleString('en')} ${this.scroll === 1 ? 'line' : 'lines'} below · Page Down goes on · Ctrl+End to the end`)
    if (dialog) return quiet(this.hasFocus(dialog) ? `${dialog.several ? 'Up, Down · Space ticks · Enter takes them' : dialog.isSearched ? 'Up, Down · letters look for one · Enter' : 'Up, Down · Enter'} · Esc ${dialog.isFromWork && talk.chat?.isWorking ? 'stop' : 'back'}` : 'Tab answers the question · Enter sends your message')
    if (talk.reply) return quiet(`Enter · Esc ${talk.reply.cancelWords ?? 'back'}`)
    if (this.menu) return quiet('Up, Down · Tab or Enter takes it · Esc')
    return quiet(`${talk.chat?.isWorking ? 'Esc stop · ' : ''}Ctrl+R steps · Shift+Tab mode${talk.chat?.isWorking ? '' : ' · /help'}`)
  }

  private box(columns: number, most: number): { lines: Line[]; cursor: { row: number; column: number } | null } {
    const { reply } = this.talk
    const cells = Math.max(4, columns - 2)
    const front = (row: number): Piece => ({ text: row === 0 ? '> ' : '  ', style: { tone: 'accent' } })
    if (this.editor.isEmpty) {
      const words = reply ? reply.prompt : 'Write a message, / for commands, @ for files'
      return { lines: [[front(0), { text: fit(words, cells), style: QUIET }]], cursor: { row: 0, column: 2 } }
    }
    const view = this.editor.view(cells)
    const from = Math.min(Math.max(0, view.row - most + 1), Math.max(0, view.lines.length - most))
    const lines = view.lines.slice(from, from + most).map((text, i): Line => [front(from + i), { text: reply?.isSecret ? '•'.repeat(signs(text).length) : text }])
    return { lines, cursor: { row: view.row - from, column: 2 + (reply?.isSecret ? signs(this.editor.text).length % cells : view.column) } }
  }

  // ---- questions ----

  /** The question that waits, with its choice begun anew when it is another one than before. */
  private currentDialog(): Dialog | null {
    const { dialog } = this.talk
    if ((dialog?.id ?? null) !== this.dialogId) {
      this.dialogId = dialog?.id ?? null
      this.dialogSince = Date.now()
      this.search = ''
      this.ticked = new Set(dialog?.several?.ticked)
      this.chosen = Math.max(0, dialog?.options.findIndex((option) => option.isCurrent) ?? 0)
      this.isWriting = !!dialog?.isFromWork && !this.editor.isEmpty
      this.menu = null
    }
    return dialog
  }

  private hasFocus(dialog: Dialog): boolean {
    return !(dialog.isFromWork && this.isWriting)
  }

  /** The options that fit what was typed, with their places in the whole list. */
  private open(dialog: Dialog): number[] {
    const looked = this.search.toLowerCase()
    return dialog.options.flatMap((option, i) => (!looked || `${option.label} ${option.detail ?? ''}`.toLowerCase().includes(looked) ? [i] : []))
  }

  private choices(dialog: Dialog, columns: number, most: number): Line[] {
    const open = this.open(dialog)
    const head: Line[] = this.search ? [fitLine([{ text: 'Looking for ', style: QUIET }, { text: this.search }, { text: open.length ? '' : '   nothing fits', style: { tone: 'warn' } }], columns)] : []
    const at = Math.max(0, open.indexOf(this.chosen))
    const hasFocus = this.hasFocus(dialog)
    const rows = open.map((i): Line[] => {
      const option = dialog.options[i]!
      const isChosen = i === this.chosen && hasFocus
      const front: Line = [{ text: isChosen ? '❯ ' : '  ', style: { tone: 'accent' } }, ...(dialog.several ? [{ text: this.ticked.has(i) ? '[x] ' : '[ ] ', ...(this.ticked.has(i) ? { style: { tone: 'accent' as const } } : {}) }] : [])]
      const words: Line = [{ text: option.label, ...(isChosen ? { style: { bold: true as const } } : {}) }, ...(option.isCurrent ? [{ text: '  in use', style: { tone: 'good' as const } }] : []), ...(option.detail ? [{ text: `  ${option.detail}`, style: QUIET }] : [])]
      const rest: Line = [{ text: ' '.repeat(lineWidth(front)) }]
      // A long list stays one line each; a few choices are written out
      return dialog.options.length > 9 && !isChosen ? [fitLine([...front, ...words], columns)] : wrap(words, columns, front, rest)
    })
    // As many as fit around the one that is chosen
    let [from, to] = [at, at + 1]
    let used = rows[at]?.length ?? 0
    const room = most - head.length - 1
    while (used < room) {
      const down = rows[to]
      const up = rows[from - 1]
      if (down && used + down.length <= room) { used += down.length; to++ } else if (up && used + up.length <= room) { used += up.length; from-- } else break
    }
    const isAll = from === 0 && to >= rows.length
    return [...head, ...rows.slice(from, to).flat(), ...(isAll ? [] : [[{ text: `  ${at + 1} of ${open.length}`, style: QUIET }]])]
  }

  private dialogKey(dialog: Dialog, key: Key): boolean {
    const open = this.open(dialog)
    const at = Math.max(0, open.indexOf(this.chosen))
    const move = (to: number) => { this.chosen = open[Math.min(open.length - 1, Math.max(0, to))] ?? 0; return true }
    if (key.name === 'up') return move(at === 0 ? open.length - 1 : at - 1)
    if (key.name === 'down') return move(at >= open.length - 1 ? 0 : at + 1)
    if (key.name === 'home') return move(0)
    if (key.name === 'end') return move(open.length - 1)
    if (key.name === 'escape') {
      if (this.search) { this.search = ''; return move(0) }
      void this.talk.run(() => dialog.cancel())
      return true
    }
    if (dialog.several && key.name === 'text' && key.text === ' ' && !key.ctrl) {
      if (open.length) { if (this.ticked.has(this.chosen)) this.ticked.delete(this.chosen); else this.ticked.add(this.chosen) }
      return true
    }
    if (key.name === 'enter') {
      if (Date.now() - this.dialogSince < SETTLES_MS && dialog.isFromWork) return true
      const option = open.includes(this.chosen) ? dialog.options[this.chosen] : undefined
      if (!option) return true
      const { several } = dialog
      // The last row of a set with ticks is words of one's own: it is chosen, not ticked
      if (several && !(option.label === 'Something else' && this.ticked.size === 0)) void this.talk.run(() => several.done([...this.ticked].toSorted((a, b) => a - b)))
      else void this.talk.run(() => option.run())
      return true
    }
    if (dialog.isSearched) {
      if (key.name === 'backspace') { this.search = signs(this.search).slice(0, -1).join(''); return move(0) }
      if ((key.name === 'text' || key.name === 'paste') && !key.ctrl && !key.alt) {
        this.search += clean(key.text).replaceAll('\n', ' ')
        const next = this.open(dialog)
        this.chosen = next[0] ?? 0
        return true
      }
    }
    if (dialog.isFromWork && (key.name === 'tab' || ((key.name === 'text' || key.name === 'paste') && !key.ctrl && !key.alt))) {
      this.isWriting = true
      return key.name === 'tab'
    }
    // A question that the person opened has the keys until it is closed
    return !dialog.isFromWork && !key.ctrl
  }

  // ---- the menu under the box ----

  private menuRows(columns: number, most: number): Line[] {
    const { menu } = this
    if (!menu) return []
    const { length } = menu.items
    const from = Math.min(Math.max(0, this.menuChosen - most + 1), Math.max(0, length - most))
    const names = menu.kind === 'command' ? menu.items.map((item) => `/${item.name}`) : menu.items.map((item) => clean(item.relativePath) + (item.type === 'directory' ? '/' : ''))
    const left = Math.min(Math.floor(columns / 2), Math.max(...names.slice(from, from + most).map(width)) + 2)
    return names.slice(from, from + most).map((name, i) => {
      const isChosen = from + i === this.menuChosen
      const item = menu.kind === 'command' ? menu.items[from + i] : undefined
      return fitLine([{ text: isChosen ? '❯ ' : '  ', style: { tone: 'accent' } }, ...pad([{ text: item ? fit(name, left - 1) : name, ...(isChosen ? { style: { bold: true as const } } : {}) }], left), ...(item ? [{ text: item.description, style: QUIET }] : [])], columns)
    })
  }

  private async lookUp(): Promise<void> {
    if (this.talk.reply) { this.menu = null; return }
    const before = this.editor.text.slice(0, this.editor.cursor)
    const command = commandLookedFor(before)
    if (command !== null && !this.isMenuClosed) {
      this.commands ??= await this.readCommands()
      if (commandLookedFor(this.editor.text.slice(0, this.editor.cursor)) !== command) return
      const items = fitting(this.commands, command)
      this.setMenu(items.length ? { kind: 'command', items } : null)
      return
    }
    const file = this.isMenuClosed || this.talk.state !== 'ready' ? null : fileLookedFor(before)
    if (!file) { this.setMenu(null); return }
    const items = await this.talk.api.searchFiles(this.talk.folder, file.looked).catch(() => [])
    // Another key was faster than the answer
    if (this.editor.text.slice(0, this.editor.cursor) !== before) return
    this.setMenu(items.length ? { kind: 'file', items: items.slice(0, 50), ...file } : null)
  }

  /** Those that are known at once; the skills and commands of the folder come after them. */
  private async readCommands(): Promise<MenuItem[]> {
    void menuOf(this.talk).then((all) => { this.commands = all; void this.lookUp().then(() => this.changed()) })
    return fitting(await menuOf({ state: 'starting' } as Talk), '')
  }

  private setMenu(menu: Menu | null): void {
    if (menu?.kind !== this.menu?.kind || menu?.items.length !== this.menu?.items.length) this.menuChosen = 0
    this.menu = menu
  }

  private menuKey(menu: Menu, key: Key): boolean {
    const { length } = menu.items
    if (key.name === 'up') { this.menuChosen = (this.menuChosen + length - 1) % length; return true }
    if (key.name === 'down') { this.menuChosen = (this.menuChosen + 1) % length; return true }
    if (key.name === 'escape') { this.menu = null; this.isMenuClosed = true; return true }
    if (key.name !== 'tab' && key.name !== 'enter') return false
    if (menu.kind === 'command') {
      const item = menu.items[this.menuChosen]!
      // Written out already: Enter sends it
      const needsMore = item.hint?.startsWith('<') ?? false
      this.editor.set(`/${item.name}${needsMore || key.name === 'tab' ? ' ' : ''}`)
      this.menu = null
      if (key.name === 'enter' && !needsMore) this.send()
      return true
    }
    const item = menu.items[this.menuChosen]!
    this.editor.replace(menu.from, this.editor.cursor, writtenPath(clean(item.relativePath) + (item.type === 'directory' ? '/' : '')))
    this.menu = null
    return true
  }

  // ---- keys ----

  key(key: Key): void {
    if (this.isOver) return
    this.handle(key)
    this.changed()
  }

  private handle(key: Key): void {
    const { talk, editor, options } = this
    const { name, text, ctrl } = key
    const letter = ctrl && name === 'text' ? text : null
    if (name === 'answer') return options.ground?.(text)
    if (letter === 'c') return this.interrupt()
    this.pressedAt = 0
    this.emptiedAt = 0
    if (letter === 'l') return options.terminal.redraw()
    if (letter === 'z') return options.suspend?.()
    if (letter === 'd' && editor.isEmpty) return this.quit()
    if (letter === 'r') { this.toggleSteps(); return }
    const page = Math.max(1, options.terminal.rows - 8)
    if (name === 'pageup' || name === 'wheelup') { this.scroll += name === 'pageup' ? page : 1; return }
    if (name === 'pagedown' || name === 'wheeldown') { this.scroll = Math.max(0, this.scroll - (name === 'pagedown' ? page : 1)); return }
    if (ctrl && name === 'home') { this.scroll = Number.MAX_SAFE_INTEGER; return }
    if (ctrl && name === 'end') { this.scroll = 0; return }
    if (name === 'backtab') { void talk.run(() => talk.cycleMode()); return }
    const dialog = this.currentDialog()
    if (dialog && this.hasFocus(dialog)) {
      if (this.dialogKey(dialog, key)) return
    } else if (dialog && name === 'tab' && !this.menu) {
      this.isWriting = false
      this.dialogSince = Date.now()
      return
    }
    if (this.menu && this.menuKey(this.menu, key)) return
    if (name === 'enter') return this.send()
    if (name === 'escape') {
      if (talk.reply) { editor.clear(); void talk.run(() => talk.reply?.cancel()) } else if (this.scroll > 0) this.scroll = 0
      else if (talk.chat?.isWorking) void talk.run(() => talk.stop())
      return
    }
    const before = editor.text
    editor.key(key)
    if (editor.text !== before) this.isMenuClosed = false
    talk.notice = null
    void this.lookUp().then(() => this.changed())
  }

  private send(): void {
    const { talk, editor } = this
    const text = editor.whole
    const written = editor.text
    if (talk.reply) {
      editor.clear()
      void talk.submitReply(text).then((isTaken) => {
        // Not taken: the words come back, unless something else was written meanwhile
        if (!isTaken && editor.isEmpty) editor.set(written)
        this.changed()
      })
      return
    }
    // A backslash at the end of the line is a line end, for terminals that do not tell Shift+Enter from Enter
    if (written.endsWith('\\') && editor.cursor === written.length) {
      editor.replace(written.length - 1, written.length, '\n')
      return
    }
    if (!text.trim()) return
    editor.clear()
    editor.remember(written === text ? text : written)
    talk.options.history.add(text.length > 100_000 ? written : text)
    this.scroll = 0
    this.menu = null
    this.commands = null
    this.isWriting = false
    this.dialogSince = Date.now()
    void submit(talk, withMentions(text, talk.folder), this).then((outcome) => {
      if (outcome === 'unknown' && editor.isEmpty) editor.set(written)
      this.changed()
    })
  }

  /**
   * Ctrl+C: empties the box, else stops the agent; twice within two seconds it leaves. While the agent works, only the one that stopped it
   * counts as the first of the two: whoever wants to stop it would leave it at work otherwise.
   */
  private interrupt(): void {
    const { talk, editor } = this
    if (Date.now() - this.pressedAt < LEAVES_WITHIN_MS) return this.quit()
    setTimeout(() => this.changed(), LEAVES_WITHIN_MS + 20)
    if (!editor.isEmpty && talk.chat?.isWorking) {
      editor.clear()
      this.menu = null
      this.emptiedAt = Date.now()
      return
    }
    this.pressedAt = Date.now()
    if (!editor.isEmpty) { editor.clear(); this.menu = null } else if (talk.reply) void talk.run(() => talk.reply?.cancel())
    else if (talk.chat?.isWorking) void talk.run(() => talk.stop())
  }

  // ---- what the commands need ----

  quit(): void {
    this.options.quit()
  }

  toggleSteps(): boolean {
    this.isUnfolded = !this.isUnfolded
    return true
  }

  copy(text: string): boolean {
    this.options.terminal.copy(text)
    return true
  }

  doctor(): Promise<Line[]> {
    return this.options.doctor()
  }
}
