/**
 * Computers that stay open (SBX-4): the service of the boxes keeps one for each step that works on one. Its program in the box
 * (infra/agent-runtime/browser/computer.ts) gets one act as a line and gives one line as its answer.
 *
 * An act may have ordered something at a site. So each has a key, and the answers stay here for a while: a Runtime that was ended in the middle asks
 * again with the same key and learns what came of it, and nothing is pressed twice.
 */
import { z } from 'zod'
import { type BoxCall, type BoxLimits, COMPUTER, COMPUTER_REASONS, type ComputerAnswer, type ComputerAsk, type ComputerCall, type ComputerOpened, type Computers, type ComputerSaid } from '../contracts/index.ts'
import type { BoxKeeper, HeldBox } from './keeper.ts'

/** Of one act in the box, and until the service gives the box up that does not answer. */
const ACT_MS = 60_000
const SILENT_MS = ACT_MS + 60_000
/** Until the browser of a new box has begun, with the pages of the one before. */
const BEGIN_MS = 120_000
/** Of one answer: a picture, a file and what is saved. */
export const MOST_ANSWER = 48 * 1024 * 1024
/** Whoever asks for an act again asks for one of the last. */
const ANSWERS_KEPT = 12

const Text = z.string()
const Place = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })
const Asks = z.object({ for: z.enum(COMPUTER_REASONS), on: Text.max(5_000), fields: z.array(z.object({ name: Text.max(1_000), value: Text.max(5_000) })).max(100), to: Text.max(5_000).nullable(), says: z.array(Text.max(20_000)).max(100), seal: Text.max(100) })
const Said = z.object({
  key: Text,
  end: z.enum(['done', 'asks', 'stopped', 'code']),
  why: Text.max(20_000).nullable(),
  asks: Asks.nullable(),
  page: z.object({
    address: Text.max(20_000), title: Text.max(20_000), text: Text.max(200_000), controls: z.array(z.object({ kind: Text.max(100), name: Text.max(1_000), value: Text.max(20_000).optional() })).max(1_000),
    tabs: z.array(z.object({ title: Text.max(20_000), address: Text.max(20_000) })).max(100), here: z.int().min(0),
  }),
  sight: z.object({ png: z.base64(), width: z.int().min(1).max(10_000), height: z.int().min(1).max(10_000), mark: Place.nullable(), words: z.array(Place.extend({ text: Text.max(100_000) })).max(10_000), isCut: z.boolean() }).nullable(),
  focus: z.object({ name: Text.max(1_000), isField: z.boolean(), isSecret: z.boolean() }).nullable(),
  file: z.object({ name: Text.max(1_000), bytes: z.base64() }).nullable(),
  refused: z.array(Text.max(1_000)).max(10_000),
  notes: z.array(Text.max(30_000)).max(1_000),
  hadUnseen: z.boolean(),
  saved: z.unknown(),
})

/** `problem`: this is no answer that the program in the box gives. It names the place in the answer, and nothing that stood there. */
export function readSaid(line: string): (ComputerSaid & { key: string }) | { problem: string } {
  let given: unknown
  try {
    given = JSON.parse(line)
  } catch {
    return { problem: 'no JSON' }
  }
  const read = Said.safeParse(given)
  if (!read.success) return { problem: read.error.issues.slice(0, 3).map(({ path, code }) => `${path.join('.')}: ${code}`).join(', ') }
  const { sight, file, saved, ...rest } = read.data
  return {
    kind: 'said', ...rest,
    page: { ...rest.page, controls: rest.page.controls.map(({ value, ...one }) => ({ ...one, ...(value !== undefined && { value }) })) },
    sight: sight && { picture: new Uint8Array(Buffer.from(sight.png, 'base64')), width: sight.width, height: sight.height, mark: sight.mark, words: sight.words, isCut: sight.isCut },
    file: file && { name: file.name, bytes: new Uint8Array(Buffer.from(file.bytes, 'base64')) },
    saved: saved === null || saved === undefined ? null : JSON.stringify(saved),
  }
}

/** The same, for whoever does not ask what is wrong with it. */
export function saidOf(line: string): (ComputerSaid & { key: string }) | null {
  const said = readSaid(line)
  return 'problem' in said ? null : said
}

export const UNCLEAR = { kind: 'gone', why: 'The program in the box gave an answer that nobody here can read.', isUnclear: true } as const satisfies ComputerAnswer

/** What the program in the box is told when it begins. */
export const taskOf = ({ sites, never, forms, free, language }: ComputerCall): string => JSON.stringify({ sites, never, forms, free, language })
/** The first line: what an earlier computer had. It is JSON as it is. */
export const firstOf = ({ saved }: Pick<ComputerCall, 'saved'>): string => `{"saved":${saved ?? 'null'}}\n`
export const lineOf = (key: string, ask: ComputerAsk): string => `${JSON.stringify({ ...ask, key, ms: ACT_MS })}\n`

/** Puts the pieces of its output together to lines. */
export class Lines {
  private readonly pieces: Uint8Array[] = []
  private size = 0

  /** The lines that end in this piece. Null: one is longer than any answer. */
  push(piece: Uint8Array): string[] | null {
    const lines: string[] = []
    let rest = piece
    for (let end = rest.indexOf(10); end >= 0; end = rest.indexOf(10)) {
      lines.push(Buffer.concat([...this.pieces.splice(0), rest.subarray(0, end)]).toString('utf8'))
      this.size = 0
      rest = rest.subarray(end + 1)
    }
    if (rest.byteLength > 0) this.pieces.push(new Uint8Array(rest))
    this.size += rest.byteLength
    return this.size > MOST_ANSWER ? null : lines
  }
}

/** A line, as it came from the box. The Runtime reads it for itself. */
export type RawAnswer = { kind: 'said'; line: string } | Exclude<ComputerAnswer, ComputerSaid>

interface Kept {
  box: HeldBox
  keepMs: number
  answers: Map<string, Promise<RawAnswer>>
  /** The end of the last act. */
  last: Promise<unknown>
  /** Who waits for the next line. */
  next: ((line: string | null) => void) | null
  timer: ReturnType<typeof setTimeout> | null
  isOver: boolean
}

export interface ComputerKeeperOptions {
  boxes: Pick<BoxKeeper, 'hold'>
  limits: BoxLimits
  log: { info(event: string, details: Record<string, string | number | boolean | null>): void }
}

export class ComputerKeeper {
  private readonly open_ = new Map<string, Promise<Kept | Extract<ComputerOpened, { kind: 'refused' }>>>()

  constructor(private readonly options: ComputerKeeperOptions) {}

  async open(call: ComputerCall, signal?: AbortSignal): Promise<ComputerOpened> {
    const from = performance.now()
    let isNew = false
    let opening = this.open_.get(call.id)
    if (!opening) {
      isNew = true
      opening = this.begin(call)
      this.open_.set(call.id, opening)
      // whoever was refused asks again later
      void opening.then((kept) => 'kind' in kept && this.open_.delete(call.id), () => this.open_.delete(call.id))
    }
    const kept = await until(opening, signal)
    return 'kind' in kept ? kept : { kind: 'open', isNew, startMs: isNew ? Math.round(performance.now() - from) : 0 }
  }

  private async begin(call: ComputerCall): Promise<Kept | Extract<ComputerOpened, { kind: 'refused' }>> {
    const { boxes, limits } = this.options
    const { id, sites, never, keepSeconds } = call
    const lines = new Lines()
    const kept: Kept = { box: null!, keepMs: keepSeconds * 1000, answers: new Map(), last: Promise.resolve(), next: null, timer: null, isOver: false }
    const first = Promise.withResolvers<string | null>()
    kept.next = first.resolve
    const over = () => {
      kept.isOver = true
      if (kept.timer) clearTimeout(kept.timer)
      kept.next?.(null)
      this.open_.delete(id)
    }
    const box: BoxCall = { language: COMPUTER, program: taskOf(call), files: [], sites, never, limits, writtenBy: 'agent' }
    const held = await boxes.hold(box, {
      output: (piece) => {
        const said = lines.push(piece)
        if (said === null) return void kept.box?.end()
        for (const line of said) {
          const { next } = kept
          kept.next = null
          next?.(line)
        }
      },
      ended: over, keepSeconds,
    })
    if ('kind' in held) return held
    kept.box = held
    held.input(Buffer.from(firstOf(call)))
    const time = setTimeout(() => held.end(), BEGIN_MS)
    const begun = await first.promise.finally(() => clearTimeout(time))
    if (begun === null) return { kind: 'refused', code: 'no_box', message: 'The browser of the computer did not begin.' }
    this.wait(kept)
    this.options.log.info('computer_open', { computer: id, open: this.open_.size })
    return kept
  }

  /** From now on somebody has to come within the time. */
  private wait(kept: Kept): void {
    if (kept.timer) clearTimeout(kept.timer)
    if (!kept.isOver) kept.timer = setTimeout(() => kept.box.end(), kept.keepMs)
  }

  async act(id: string, key: string, ask: ComputerAsk, signal?: AbortSignal): Promise<RawAnswer> {
    const kept = await this.open_.get(id)
    if (!kept || 'kind' in kept) return { kind: 'gone', why: 'There is no such computer any more.' }
    let answer = kept.answers.get(key)
    if (!answer) {
      answer = kept.last.then(() => this.actOne(kept, id, key, ask))
      kept.last = answer.catch(() => {})
      kept.answers.set(key, answer)
      for (const old of [...kept.answers.keys()].slice(0, -ANSWERS_KEPT)) kept.answers.delete(old)
    }
    return until(answer, signal)
  }

  private async actOne(kept: Kept, id: string, key: string, ask: ComputerAsk): Promise<RawAnswer> {
    const gone: RawAnswer = { kind: 'gone', why: 'The browser of the computer ended.' }
    if (kept.isOver) return gone
    if (kept.timer) clearTimeout(kept.timer)
    const { promise, resolve } = Promise.withResolvers<string | null>()
    kept.next = resolve
    kept.box.input(Buffer.from(lineOf(key, ask)))
    const time = setTimeout(() => kept.box.end(), SILENT_MS)
    const line = await promise.finally(() => clearTimeout(time))
    this.wait(kept)
    if (line === null) return gone
    const said = readSaid(line)
    if ('problem' in said || said.key !== key) {
      this.options.log.info('computer_unclear', { computer: id, why: 'problem' in said ? said.problem : 'the answer to another act' })
      kept.box.end()
      return UNCLEAR
    }
    return { kind: 'said', line }
  }

  /** Whether there is one, or one is on its way. */
  has(id: string): boolean {
    return this.open_.has(id)
  }

  async close(id: string): Promise<void> {
    const kept = await this.open_.get(id)?.catch(() => undefined)
    if (kept && !('kind' in kept)) await kept.box.end()
  }

  async stop(): Promise<void> {
    await Promise.all([...this.open_.keys()].map((id) => this.close(id)))
  }
}

/** The promise goes on when nobody waits for it any more. */
export function until<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason as Error)
    if (signal.aborted) return cancel()
    signal.addEventListener('abort', cancel, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
  })
}

/** The keeper as the Runtime sees the service: its answers are read. */
export const computersOf = (keeper: Pick<ComputerKeeper, 'open' | 'act' | 'close'>): Computers => ({
  open: (call, signal) => keeper.open(call, signal),
  act: async (id, key, ask, signal) => {
    const answer = await keeper.act(id, key, ask, signal)
    return answer.kind === 'said' ? saidOf(answer.line)! : answer
  },
  close: (id) => keeper.close(id),
})
