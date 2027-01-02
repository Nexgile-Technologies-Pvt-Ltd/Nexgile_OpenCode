/**
 * A chat that somebody uses from an editor of their own (CLI-3, docs/terminal/acp.md): the agent sees the text of a file as it stands in the
 * editor, saved or not, and what the agent changes is there at once.
 *
 * The agent's own tools work on the disk, as everywhere: so rights, questions, going back and the review of a change stay what they are. Around
 * them the editor is asked. Before a change it saves what the person typed; then it makes the change itself where our own engine writes the file,
 * so that nobody writes behind its back and has it ask the person which text counts. After a change by anybody else it gets the new text. Nothing
 * that the person typed is ever written over: where the editor and a command of the agent changed the same file, the editor's text stays as it is.
 */
import { createHash } from 'node:crypto'
import { stat } from '../../utils/guarded-fs-promises.ts'
import { basename } from 'node:path'
import { readTextBytes } from '../../utils/text-file.ts'
import { readProjectFile } from '../../agent/core/project-files.ts'

/** What an editor lets the agent do with its texts. */
export interface EditorText {
  /** The text as the editor has it, saved or not; null when it has none of this file. */
  read(path: string): Promise<string | null>
  /** The editor takes this text over and saves it. Absent: it lets nobody write. */
  write?(path: string, text: string): Promise<void>
}

/** Larger files are left to the disk. */
const MAX_BYTES = 5 * 1024 * 1024
/** An editor sees soon that somebody else wrote a file. For so long after that it is asked again. */
const SEES_WITHIN_MS = 1_500
const ASKS_EACH_MS = 100
/** So many files are remembered; the oldest go first. */
const MAX_KNOWN = 2_000

/** `isPlain`: UTF-8 without a byte order mark. A text that an editor is told to write has no other form, so a file in one is never given to it. */
interface OnDisk { text: string; mtimeMs: number; isPlain: boolean }

/**
 * `same`: nothing is unsaved. `unsaved`: the person typed something that is not on the disk. `both`: the editor has another text, and a command of the agent
 * wrote the file meanwhile, so nobody can say which one is newer. `none`: this file is no matter of the editor (no text, too large, not there).
 */
export type Look = { kind: 'none' | 'same' } | { kind: 'unsaved' | 'both'; text: string }

/** Line ends and a byte order mark are the editor's own business. */
const plain = (text: string): string => text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n')
const hashOf = (text: string): string => createHash('sha256').update(plain(text)).digest('base64')

async function onDisk(path: string): Promise<OnDisk | null> {
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size > MAX_BYTES) return null
    const read = readTextBytes(await readProjectFile(path))
    return read ? { text: read.text, mtimeMs: info.mtimeMs, isPlain: read.form.charset === 'utf-8' && !read.form.mark } : null
  } catch {
    return null
  }
}

const sleep = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms) })

export class EditorFiles {
  /** What the disk and the editor held when they were the same the last time, by path */
  private readonly known = new Map<string, string>()
  /** What the editor was told to write last, as long as it still holds an older text: some write the file and leave their window as it was */
  private readonly given = new Map<string, string>()
  /** When commands and tools of the agent ran: what they wrote, the editor may not have seen yet */
  private readonly calls = new Map<string, { from: number; to: number; isBackground: boolean }>()
  /** Calls that change a file now, by path */
  private readonly working = new Map<string, Set<string>>()
  /** Calls before which the two were not the same and could not be made so: the editor's text is left alone after them */
  private readonly apart = new Set<string>()
  private readonly turns = new Map<string, Promise<unknown>>()
  /** Files that the agent read with a text that was not saved */
  private readonly readUnsaved = new Set<string>()

  constructor(private readonly editor: EditorText, private readonly now: () => number = Date.now) {}

  get canWrite(): boolean { return !!this.editor.write }

  /** One after the other for each file: what the editor saves must not come between two changes. */
  private inTurn<T>(path: string, what: () => Promise<T>): Promise<T> {
    const next = (this.turns.get(path) ?? Promise.resolve()).then(what, what)
    const settled = next.catch(() => {})
    this.turns.set(path, settled)
    void settled.then(() => { if (this.turns.get(path) === settled) this.turns.delete(path) })
    return next
  }

  private know(path: string, text: string): void {
    this.given.delete(path)
    this.known.delete(path)
    this.known.set(path, hashOf(text))
    if (this.known.size > MAX_KNOWN) this.known.delete(this.known.keys().next().value!)
  }

  private wasWrittenHere(at: number): boolean {
    // The clock of a disk may be a little coarser than ours
    return [...this.calls.values()].some(({ from, to }) => at >= from - 20 && at <= to + 20)
  }

  /** A command begins, or a tool that changes a file. What goes on in the background is never over. */
  callBegins(callId: string, isBackground = false): void {
    this.calls.set(callId, { from: this.now(), to: Infinity, isBackground })
    if (this.calls.size > MAX_KNOWN) this.calls.delete(this.calls.keys().next().value!)
  }

  callEnds(callId: string): void {
    const one = this.calls.get(callId)
    if (one && !one.isBackground) one.to = this.now()
  }

  async look(path: string): Promise<Look> {
    for (;;) {
      const disk = await onDisk(path)
      if (!disk) return { kind: 'none' }
      const text = await this.editor.read(path).catch(() => null)
      if (text === null) return { kind: 'none' }
      if (plain(text) === plain(disk.text)) {
        this.know(path, text)
        return { kind: 'same' }
      }
      const known = this.known.get(path)
      // The disk is as it was when both were the same, so it was the person who typed
      if (known === hashOf(disk.text)) return { kind: 'unsaved', text }
      const isOurs = this.wasWrittenHere(disk.mtimeMs)
      // The editor holds what was there before somebody wrote the file, and nobody typed since: what is on the disk is newer, whoever wrote it
      if (known === hashOf(text)) {
        if (isOurs) await this.show(path, disk)
        return { kind: 'same' }
      }
      if (this.now() - disk.mtimeMs < SEES_WITHIN_MS) { await sleep(ASKS_EACH_MS); continue }
      return { kind: isOurs ? 'both' : 'unsaved', text }
    }
  }

  /**
   * The answer of the Claude engine's Read with the editor's text in place of the file's, where that is not saved; null: the answer is right as it is.
   * Once the text is saved or thrown away, the engine may say that the file is as it was at the last reading, which the agent knows with the other text.
   */
  async answerFor(path: string, look: Look, response: unknown, input: Readonly<Record<string, unknown>> | undefined): Promise<unknown> {
    if (look.kind === 'unsaved') {
      const answer = readAnswer(response, input, look.text)
      if (answer) this.readUnsaved.add(path)
      return answer
    }
    if ((response as { type?: unknown } | null)?.type !== 'file_unchanged' || !this.readUnsaved.has(path)) return null
    const disk = await onDisk(path)
    return disk && readAnswer(response, input, disk.text)
  }

  /** The editor takes the text over. Where it does not, it reads the file again by itself, at the latest when the person looks at it. */
  private async show(path: string, { text, isPlain }: OnDisk): Promise<void> {
    if (!isPlain || !this.editor.write || this.given.get(path) === hashOf(text)) return
    // It may write the file for that, and then the agent's text is there and not one of the person
    const call = `given ${path}`
    this.callBegins(call)
    try {
      await this.editor.write(path, text)
      this.given.set(path, hashOf(text))
    } catch {
      return
    } finally {
      this.callEnds(call)
    }
    await this.compare(path)
  }

  /** It may have put the text into its own form while it saved (the lines of a formatter): what both hold now counts. */
  private async compare(path: string): Promise<void> {
    const [disk, text] = await Promise.all([onDisk(path), this.editor.read(path).catch(() => null)])
    if (disk && text !== null && plain(text) === plain(disk.text)) this.know(path, text)
  }

  /** The editor saves what the person typed. */
  private async saveNow(path: string): Promise<'saved' | 'nothing' | 'both' | { refusal: string }> {
    const look = await this.look(path)
    if (look.kind === 'both') return 'both'
    if (look.kind !== 'unsaved') return 'nothing'
    const name = basename(path)
    if (!this.editor.write || !(await onDisk(path))?.isPlain) return { refusal: `${name} has changes in the person's editor that are not saved, and nobody else can save them there. Ask the person to save it, then read it again.` }
    try {
      await this.editor.write(path, look.text)
    } catch (error) {
      return { refusal: `${name} has changes in the person's editor that are not saved, and the editor did not save them: ${error instanceof Error ? error.message : String(error)}` }
    }
    await this.compare(path)
    return 'saved'
  }

  save(path: string): Promise<'saved' | 'nothing' | 'both' | { refusal: string }> {
    return this.inTurn(path, () => this.saveNow(path))
  }

  /** Before a tool changes the file: what the person typed is on the disk then. */
  async beforeChange(callId: string, path: string): Promise<{ isSaved: boolean; refusal?: string }> {
    return this.inTurn(path, async () => {
      const saved = await this.saveNow(path)
      if (typeof saved === 'object') return { isSaved: false, ...saved }
      if (saved === 'both') this.apart.add(`${callId} ${path}`)
      this.working.set(path, (this.working.get(path) ?? new Set()).add(callId))
      this.callBegins(callId)
      return { isSaved: saved === 'saved' }
    })
  }

  /**
   * The change itself, by the editor. False: whoever asks writes the file on the disk, as without an editor. A new file, one in another character set,
   * and one in which somebody typed since are left to them.
   */
  async write(callId: string, path: string, text: string): Promise<boolean> {
    return this.inTurn(path, async () => {
      if (!this.editor.write || !this.working.get(path)?.has(callId) || this.apart.has(`${callId} ${path}`)) return false
      const before = await onDisk(path)
      if (!before?.isPlain || this.known.get(path) !== hashOf(before.text)) return false
      const shown = await this.editor.read(path).catch(() => null)
      if (shown === null || plain(shown) !== plain(before.text)) return false
      await this.editor.write(path, text).catch(() => {})
      // What counts is the disk: one that said no may have written, and one that said yes may keep the text to itself. A formatter may have changed it
      const now = await onDisk(path)
      if (!now || (now.text === before.text && plain(now.text) !== plain(text))) return false
      this.given.set(path, hashOf(now.text))
      await this.compare(path)
      return true
    })
  }

  /** After it, whether it changed something or not: the editor gets what stands on the disk now. */
  async afterChange(callId: string, path: string): Promise<void> {
    this.callEnds(callId)
    return this.inTurn(path, async () => {
      const working = this.working.get(path)
      const isKnown = working?.delete(callId) === true
      if (working?.size === 0) this.working.delete(path)
      const isApart = this.apart.delete(`${callId} ${path}`)
      // The last one of several that change it at the same time shows it
      if (!isKnown || isApart || this.working.has(path) || !this.editor.write) return
      const disk = await onDisk(path)
      if (!disk) return
      const text = await this.editor.read(path).catch(() => null)
      if (text !== null && plain(text) === plain(disk.text)) return this.know(path, text)
      // Typed in between: the editor says by itself that the file was changed, and the person decides
      if (text !== null && this.known.has(path) && this.known.get(path) !== hashOf(text)) return
      await this.show(path, disk)
    })
  }

  /** The turn is over, however it ended: nothing works on a file any more. */
  forgetCalls(): void {
    this.working.clear()
    this.apart.clear()
    for (const one of this.calls.values()) if (one.to === Infinity && !one.isBackground) one.to = this.now()
  }
}

/** What the agent is told with a text that is not saved. `hasSaveTool`: an edit that does not find a part of it needs the file saved first. */
export function unsavedNote(path: string, hasSaveTool: boolean): string {
  return `This is the text of ${basename(path)} as it stands in the person's editor. It is not saved yet: the file on the disk, and so every command and search, still has an older text.${hasSaveTool ? ' If an edit does not find a part that you see here, call save_in_editor for this file, read it again, and then edit it.' : ''}`
}

export function apartNote(path: string): string {
  return `The person's editor holds another text of ${basename(path)}, which is not saved, and a command changed the file meanwhile. What you see is the file on the disk. Tell the person about it before you change this file.`
}

/** Lines of one answer, as the tool gives them when nobody says how many */
const LINES = 2_000
const MAX_CHARS = 200_000

/** The answer of the Claude engine's Read with this text in place of the file's, or null when it is no answer with lines. */
export function readAnswer(response: unknown, input: Readonly<Record<string, unknown>> | undefined, text: string): unknown {
  const { type, file } = (response ?? {}) as { type?: unknown; file?: { filePath?: unknown } }
  if ((type !== 'text' && type !== 'file_unchanged') || typeof file?.filePath !== 'string') return null
  const whole = (value: unknown, standard: number) => (typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.floor(value) : standard)
  const lines = plain(text).split('\n')
  const startLine = whole(input?.offset, 1)
  const shown = lines.slice(startLine - 1, startLine - 1 + whole(input?.limit, LINES))
  for (let chars = 0, i = 0; i < shown.length; i++) {
    chars += shown[i]!.length + 1
    if (chars > MAX_CHARS) { shown.length = Math.max(1, i); break }
  }
  return { type: 'text', file: { filePath: file.filePath, content: shown.join('\n'), numLines: shown.length, startLine, totalLines: lines.length } }
}
