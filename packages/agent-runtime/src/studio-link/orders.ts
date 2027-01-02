/**
 * What the Runtime does with an order of Studio (STU-12): it looks at its own settings first, whatever Studio looked at, fetches the draft,
 * and lets the part of the program that can run it do so. There are ten kinds, `try`, `tests`, `judge`, `tables`, `fields`, `text`,
 * `simulate`, `classify`, `groups` and `improve`, and all of them only in an area for tests. The last two also name an area with real work, whose
 * settings have to let this area for tests improve an agent out of it.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { type OrderProgress, readOrder, STUDIO_LINK_LIMITS, type StudioLinkAnswer, type StudioLinkFailure, type StudioLinkOrder, type StudioLinkOrderKind, type StudioLinkTakes, takesOrder, type TextKeys } from '@nexgile/agent-spec/studio-link'

export interface OrderInput<K extends StudioLinkOrderKind = StudioLinkOrderKind> {
  /**
   * `order.id` is the id of the work: an order that comes a second time, because the program that had it stopped or its answer got lost,
   * goes on with the work of the first time or answers with its result, and starts nothing twice.
   */
  order: Extract<StudioLinkOrder, { do: K }>
  /** The draft as `packPackage` makes it. It is not signed, so nothing but this order may run it. Empty for `judge`, `tables`, `fields`, `text`, `classify` and `groups`, which are about no draft. */
  archive: Uint8Array
  /** The bytes of a file that the order, or what somebody says to it, names. Null: Studio does not have it any more. */
  file(id: string): Promise<Uint8Array | null>
  /** With what this Runtime opens a text that Studio has locked for it. */
  textKeys(): Promise<TextKeys>
  /** What the person who waits for it says meanwhile. */
  said: OrderTalk
  /** Tells how far it is. It is said again until Studio has it, and ends when the order does. */
  tell(progress: OrderProgress): Promise<void>
  /** After `stopped`: tells how it ended and what it has cost, which nobody knows before. Said once, and no mistake when Studio does not hear it. */
  tellLast(progress: OrderProgress): Promise<void>
  /** Says whether it only waits now, for a person, a time or an event. Then it takes no place of the orders that work. */
  waits(isWaiting: boolean): void
  /** Aborted when nobody waits for it any more: the work ends. */
  stopped: AbortSignal
  /** Aborted when this program begins to end. Work that another program can go on with, without losing anything, is left now. */
  closing: AbortSignal
  /** Aborted when this program ends: what is begun stays as it is, and another program or the next start goes on with it. */
  leaving: AbortSignal
}

export interface OrderTalk {
  /** What is new since the last call, in its order. After another program had the order, it comes from the beginning. */
  take(): Array<{ number: number; what: unknown }>
  /** Resolves when there is something to take. */
  come(): Promise<void>
}

/** What Studio's news say about one order, for whoever works on it. */
export class HeardTalk implements OrderTalk {
  /** The highest number that came. */
  heard = 0
  private waiting: Array<{ number: number; what: unknown }> = []
  private bell = Promise.withResolvers<void>()

  hear(number: number, what: unknown): void {
    // the same news come again until the Runtime has said that it heard them
    if (number <= this.heard) return
    this.heard = number
    this.waiting.push({ number, what })
    this.bell.resolve()
  }

  take(): Array<{ number: number; what: unknown }> {
    this.bell = Promise.withResolvers()
    return this.waiting.splice(0)
  }

  come(): Promise<void> {
    return this.bell.promise
  }
}

/** Runs orders of one kind. What it gives back goes to Studio as it is, to the person who asked for it. */
export type OrderRunner<K extends StudioLinkOrderKind = StudioLinkOrderKind> = (input: OrderInput<K>) => Promise<{ [name: string]: unknown }>
export type OrderRunners = { [K in StudioLinkOrderKind]?: OrderRunner<K> }

/** The order cannot be done, and the person in Studio reads why. */
export class OrderFailed extends Error {
  override readonly name = 'OrderFailed'
  constructor(
    readonly code: StudioLinkFailure,
    /** For people. No secret, and nothing of the real work. */
    message: string,
  ) {
    super(message)
  }
}

/** This program ends, and the next one goes on with the order. */
export class OrderLeft extends Error {
  override readonly name = 'OrderLeft'
}

export interface OrderRules {
  /** What the settings let Studio order. */
  takes: readonly StudioLinkTakes[]
  areas: ReadonlyArray<{ id: string; forTests: boolean }>
  runners: OrderRunners
}

/** What this Runtime tells Studio that it takes: the settings let it in, and the program can do it. The lists are for every program, and an order needs one that does it. */
export const takesOf = ({ takes, runners }: Pick<OrderRules, 'takes' | 'runners'>): StudioLinkTakes[] => takes.filter((kind) => kind === 'releases' || kind === 'rules' || runners[kind] !== undefined)

/** The order, when this Runtime does it. Throws `OrderFailed` with what is in the way. */
export function acceptedOrder(value: unknown, { takes, areas, runners }: OrderRules): { order: StudioLinkOrder; run: OrderRunner } {
  const { order } = readOrder(value)
  if (!order) throw new OrderFailed('not_understood', 'This Runtime does not know what this order means. Install a newer version of it.')
  if (!takesOrder(takes, order.do)) throw new OrderFailed('not_allowed', `The settings of this Runtime do not take "${order.do}" from Studio.`)
  const area = areas.find(({ id }) => id === order.area)
  if (!area) throw new OrderFailed('area_unknown', `This Runtime has no area "${order.area}".`)
  if (!area.forTests) throw new OrderFailed('area_not_for_tests', `The area "${order.area}" is for real work. A draft runs only in one that the settings mark with "forTests".`)
  const run = runners[order.do] as OrderRunner | undefined
  if (!run) throw new OrderFailed('not_supported', 'This version of the Runtime cannot do this.')
  return { order, run }
}

/** What Studio hears of a result. One that is too large for a request is said to be so, because it would never arrive. */
export function answerWith(result: { [name: string]: unknown }): StudioLinkAnswer {
  const answer = { result }
  const size = Buffer.byteLength(JSON.stringify(answer))
  if (size > STUDIO_LINK_LIMITS.resultBytes) return failure(new OrderFailed('could_not_run', `It ran, but its result has ${Math.ceil(size / 1024 / 1024)} MB, and at most ${STUDIO_LINK_LIMITS.resultBytes / 1024 / 1024} MB can be shown.`))
  return answer
}

export const failure = ({ code, message }: OrderFailed): StudioLinkAnswer => ({ failed: code, message: startOf(message, STUDIO_LINK_LIMITS.messageChars) })
