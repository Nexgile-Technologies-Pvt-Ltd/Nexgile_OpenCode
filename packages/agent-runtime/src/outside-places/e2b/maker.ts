/**
 * Boxes in the machines of an E2B account (APP-4, #2149). Each call gets a machine of its own, with a kernel of its own around it. In it `outside.py` makes
 * the walls that Docker and gVisor make at home, and `inside.py` is the first program of the box, the same one as there. So the keeper, the limits, the
 * trial from the inside and the way to the allowed sites are those of the own boxes.
 */
import { endOf } from '@nexgile/agent-spec/cut'
import { type BoxMaker, type MadeFor, memoryOf, NoBox, NoRoom, type OpenBox, OWN_PROCESSES, TEMPORARY } from '../../box/maker.ts'
import type { BoxLimits } from '../../contracts/index.ts'
import { PlaceProblem } from '../ask.ts'
import type { SessionsOfPlace } from '../sessions.ts'
import type { E2bApi, MachineSaid } from './api.ts'

/** Beside the time of the program: for the walls, for the files in and out, and for the way there and back. */
const AROUND_SECONDS = 180
/** What `outside.py` ends with. */
const NO_WALLS = 78
const TOOK_ALL_MEMORY = 128 + 9
/** So much of the input goes in one request. */
const MOST_INPUT = 1024 * 1024
const MOST_ERRORS = 4_000
const NO_BOX_IN_IT = 'The template at E2B has no sealed box in it, or one of another release. Make it with "nexgile-agent-runtime boxes template".'

export interface E2bBoxesOptions {
  api: Pick<E2bApi, 'check' | 'make' | 'start'>
  /** The template with the programs of the box: `nexgile-agent-runtime boxes template` makes it. */
  template: string
  /** As they are now: those of the own boxes, which can change. */
  limits: Readonly<BoxLimits>
  sessions: SessionsOfPlace
}

export class E2bBoxes implements BoxMaker {
  readonly way = 'e2b'

  constructor(private readonly options: E2bBoxesOptions) {}

  async check(signal: AbortSignal): Promise<void> {
    await this.options.api.check(signal).catch(asNoBox(signal))
  }

  /** What an earlier program left behind stands in the list of the sessions, and whoever looks after that ends it. */
  async clear(): Promise<number> {
    return 0
  }

  async make(signal: AbortSignal, made?: MadeFor): Promise<OpenBox> {
    signal.throwIfAborted()
    const { api, template, sessions, limits: usual } = this.options
    const limits = made?.limits ?? usual
    const held = await sessions.begin(limits.seconds + AROUND_SECONDS)
    const over = new AbortController()
    let isMade = false
    try {
      const machine = await api.make({ template, seconds: limits.seconds + AROUND_SECONDS, mine: held.id })
      isMade = true
      await held.isMade(machine.id)
      signal.throwIfAborted()
      const has = { memory: memoryOf({ limits }), disk: limits.disk, temporary: TEMPORARY, processes: limits.processes + OWN_PROCESSES }
      const { said, input } = await api.start(machine, { command: '/usr/local/bin/python3', args: ['-I', '-S', '-B', '/box/outside.py', JSON.stringify(has)] }, over.signal)
      const end = { code: null as number | null }
      return {
        name: machine.id,
        output: outputOf(said, end),
        // a machine that takes no input any more would wait for it until its time is over
        write: inOrder((bytes) => input(bytes).catch(() => over.abort())),
        remove: async () => {
          over.abort()
          await held.end()
          return { outOfMemory: end.code === TOOK_ALL_MEMORY }
        },
      }
    } catch (error) {
      over.abort()
      await held.end(!isMade && error instanceof PlaceProblem && error.status !== null && error.status < 500)
      return asNoBox(signal)(error)
    }
  }
}

const asNoBox = (signal: AbortSignal) => (error: unknown): never => {
  signal.throwIfAborted()
  if (!(error instanceof PlaceProblem)) throw error
  throw error.code === 'busy' ? new NoRoom(error.message) : new NoBox(error.message)
}

/** What the first program of the box says. Rejects with `NoBox` when the walls could not be made. */
async function* outputOf(said: AsyncIterable<MachineSaid>, end: { code: number | null }): AsyncGenerator<Uint8Array> {
  let errors = ''
  // a letter can be in two pieces
  const letters = new TextDecoder()
  let hasSpoken = false
  try {
    for await (const one of said) {
      if (one.is === 'out') {
        hasSpoken = true
        yield one.bytes
      }
      else if (one.is === 'err') errors = endOf(errors + letters.decode(one.bytes, { stream: true }), MOST_ERRORS)
      else end.code = one.code
    }
  } catch {
    // the machine or the line to it is gone, and with it the box
    return
  }
  if (hasSpoken || end.code === null || end.code === TOOK_ALL_MEMORY) return
  if (end.code === NO_WALLS) throw new NoBox(`A box cannot be made in a machine of E2B: ${/^box: (.{1,500})$/m.exec(errors)?.[1] ?? 'its walls do not stand'}.`)
  throw new NoBox(NO_BOX_IN_IT)
}

/** One request after the other, because each piece belongs behind the one before. What waits meanwhile goes together. */
function inOrder(send: (bytes: Uint8Array) => Promise<void>): (bytes: Uint8Array) => Promise<void> {
  const waiting: Uint8Array[] = []
  let sending: Promise<void> | null = null
  const all = async () => {
    while (waiting.length > 0) {
      let size = 0
      const pieces: Uint8Array[] = []
      do {
        const next = waiting.shift()!
        pieces.push(next)
        size += next.byteLength
      } while (waiting.length > 0 && size + waiting[0]!.byteLength <= MOST_INPUT)
      await send(pieces.length === 1 ? pieces[0]! : new Uint8Array(Buffer.concat(pieces)))
    }
    sending = null
  }
  return (bytes) => {
    waiting.push(bytes)
    return (sending ??= all())
  }
}
