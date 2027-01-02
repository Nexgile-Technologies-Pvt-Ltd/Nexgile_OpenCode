/**
 * An answer that a person reads while the model writes it (CHT-2).
 *
 * The pieces of the model go through the same as the whole answer does at its end: the signs of its sources, then the rules of the area. What of
 * the text can still change waits (`settledTo`), so nothing is shown and taken back later. The whole answer is still looked at when it is there,
 * and that text counts.
 */
import type { ContentChecks, ModelWatch, RunScope, UsedTool } from '../contracts/index.ts'
import { type AnswerSource, signOf, type Sources } from './sources.ts'

/** What the agent does beside writing, for the person who waits. `key`: of the call. The same thing again is told once. */
export type LiveEvent =
  | { type: 'tool.began'; key: string; tool: UsedTool; title: string }
  /** `id`: the number of the observation or of the attempt, with which the conversation lists it. Null: there is none. `ms`: without the time for which it waited for a person. `ofTables`: it has answered a question about tables. `sheet`: what it has put beside the chat. */
  | { type: 'tool.ended'; key: string; tool: UsedTool; title: string; state: 'done' | 'not_done' | 'unknown'; id: string | null; ms: number; ofTables?: true; sheet?: { sheet: number; version: number } }
  /** The call waits until a person has approved it, or no longer. */
  | { type: 'approval'; key: string; id: string; tool: UsedTool; title: string; state: 'open' | 'over' }
  /** The answer waits until a person has answered a question, or no longer. */
  | { type: 'question'; key: string; id: string; state: 'open' | 'over' }

/** Who reads the answer of one turn. None of it rejects because the database is away: what could not be told now is told with the next piece. */
export interface AnswerReader {
  /**
   * Asks whether the person still wants an answer, before a model begins to write.
   *
   * - Repeat: the same, until the person stops it.
   * - Restart: whoever begins last is the one who writes. A program that was thought dead shows nothing any more.
   * - Cancel: does not concern it.
   */
  begins(): Promise<void>
  /**
   * The answer up to now. What was shown and is another one here gives way, from the first difference on.
   *
   * - Repeat: nothing new is shown.
   * - Restart: what was shown stays shown until there is something else.
   * - Cancel: after the person has stopped it, nothing more is shown.
   */
  show(answer: { text: string; sources: readonly AnswerSource[] }): Promise<void>
  /** Repeat, restart and cancel as for `show`. */
  tell(event: LiveEvent): Promise<void>
  /** Fires when the person has stopped the answer. */
  enough: AbortSignal
}

/** Between two looks at the text there is at least this time, and more where a look takes long: at least this many times as long as it took. */
const PACE_MS = 40
const PACE_TIMES = 4

export class LiveAnswer implements ModelWatch {
  readonly enough: AbortSignal
  private raw = ''
  private isShown = false
  /** Nothing more is shown of this answer: a rule holds it, or only the whole of it can be looked at. */
  private isHeld = false
  private settled = 0
  private running: Promise<void> | null = null
  private isDirty = false
  private isAtEnd = false
  private hurry: () => void = () => {}
  private nextAt = 0
  /** So many characters come from earlier parts. */
  private readonly earlier: number

  constructor(
    private readonly parts: {
      reader: AnswerReader
      content: ContentChecks
      scope: Pick<RunScope, 'areaId' | 'caseId' | 'runId'>
      sources: Sources
      /** What the agent has said before in this answer, before it used its tools. */
      before: string
      onProblem(error: unknown): void
      /** From where on the person does not read this text yet. `isForGood`: the agent hears of it at the end, and writes another answer. */
      holdsAt?(text: string): { at: number; isForGood: boolean } | null
    },
  ) {
    this.enough = parts.reader.enough
    this.earlier = parts.sources.readBeginning(parts.before).text.length
  }

  text(piece: string): void {
    if (piece === '') return
    this.raw += piece
    this.ring()
  }

  hasShown = (): boolean => this.isShown

  /** Waits until everything is shown that can be. `behind`: what comes behind the text, when that is known. */
  async ends(behind = ''): Promise<void> {
    this.raw += behind
    this.isAtEnd = true
    this.hurry()
    this.ring()
    while (this.running) await this.running
  }

  /** Nothing more of it is shown: the call was cut off. */
  drop(): void {
    this.isHeld = true
    this.hurry()
  }

  private ring(): void {
    this.isDirty = true
    this.running ??= this.run().finally(() => {
      this.running = null
      // a piece that came in this very moment
      if (this.goesOn()) this.ring()
    })
  }

  private goesOn = (): boolean => this.isDirty && !this.isHeld && !this.enough.aborted

  private async run(): Promise<void> {
    while (this.goesOn()) {
      await this.untilNext()
      this.isDirty = false
      const began = performance.now()
      try {
        await this.look()
      } catch (error) {
        // the whole answer is looked at again when it is there, and whoever reads gets it then
        this.isHeld = true
        this.parts.onProblem(error)
      }
      const ended = performance.now()
      this.nextAt = ended + Math.max(PACE_MS, (ended - began) * PACE_TIMES)
    }
  }

  /** The first piece goes at once. */
  private async untilNext(): Promise<void> {
    const wait = this.nextAt - performance.now()
    if (wait <= 0 || this.isAtEnd) return
    const { promise, resolve } = Promise.withResolvers<void>()
    const go = (): void => resolve()
    const timer = setTimeout(go, wait)
    this.hurry = go
    this.enough.addEventListener('abort', go, { once: true })
    await promise
    clearTimeout(timer)
    this.enough.removeEventListener('abort', go)
  }

  private async look(): Promise<void> {
    const { reader, content, scope: { areaId, caseId, runId }, sources, before } = this.parts
    const { text: read, sources: named } = sources.readBeginning(before + this.raw.trimStart())
    const settled = content.settledTo ? await content.settledTo({ areaId, caseId, about: { run: runId } }, read) : null
    if (settled === null) {
      this.isHeld = true
      return
    }
    const holds = this.parts.holdsAt?.(read.slice(0, settled)) ?? null
    const to = holds?.at ?? settled
    if (holds?.isForGood) this.isHeld = true
    // what is settled stays so
    if (to <= Math.max(this.settled, this.earlier)) return
    const { value, verdict } = await content.check({ areaId, caseId, place: 'to_system', value: read.slice(0, to), forPerson: true, isBeginning: true, about: { run: runId } })
    if (verdict !== 'pass') {
      // the model hears of it at the end, and writes another answer
      this.isHeld = true
      return
    }
    this.settled = to
    this.isShown = true
    await reader.show({ text: value.trimEnd(), sources: named.filter(({ number }) => value.includes(signOf(number))) })
  }
}

/** The parts of one answer, between which the agent has used its tools. A sentence that was cut in the middle goes on, and else the next part is a paragraph of its own. */
export const betweenParts = (part: string): string => (/(?:[.!?:;…。！？：)\]»”"*_`|]|^)$/u.test(part.trimEnd()) ? '\n\n' : ' ')
