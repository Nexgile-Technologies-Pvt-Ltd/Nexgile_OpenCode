/**
 * What the Runtime does with an order of Studio (STU-12): it looks at its own settings first, whatever Studio looked at, fetches the draft,
 * and lets the part of the program that can run it do so. There are two kinds, `try` and `tests`, and both only in an area for tests.
 */
import { readOrder, STUDIO_LINK_LIMITS, type StudioLinkAnswer, type StudioLinkFailure, type StudioLinkOrder, type StudioLinkOrderKind, type StudioLinkTakes } from '@nexgile/agent-spec/studio-link'

export interface OrderInput<K extends StudioLinkOrderKind = StudioLinkOrderKind> {
  /**
   * `order.id` is the id of the work: an order that comes a second time, because the program that had it stopped or its answer got lost,
   * goes on with the work of the first time or answers with its result, and starts nothing twice.
   */
  order: Extract<StudioLinkOrder, { do: K }>
  /** The draft as `packPackage` makes it. It is not signed, so nothing but this order may run it. */
  archive: Uint8Array
  /** Aborted when nobody waits for it any more: the work ends. */
  stopped: AbortSignal
  /** Aborted when this program ends: what is begun stays as it is, and another program or the next start goes on with it. */
  leaving: AbortSignal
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

export interface OrderRules {
  /** What the settings let Studio order. */
  takes: readonly StudioLinkTakes[]
  areas: ReadonlyArray<{ id: string; forTests: boolean }>
  runners: OrderRunners
}

/** The kinds that this Runtime tells Studio that it takes: the settings let them in, and the program can do them. */
export const takesOf = ({ takes, runners }: Pick<OrderRules, 'takes' | 'runners'>): StudioLinkTakes[] => takes.filter((kind) => kind === 'releases' || runners[kind] !== undefined)

/** The order, when this Runtime does it. Throws `OrderFailed` with what is in the way. */
export function acceptedOrder(value: unknown, { takes, areas, runners }: OrderRules): { order: StudioLinkOrder; run: OrderRunner } {
  const { order } = readOrder(value)
  if (!order) throw new OrderFailed('not_understood', 'This Runtime does not know what this order means. Install a newer version of it.')
  if (!takes.includes(order.do)) throw new OrderFailed('not_allowed', `The settings of this Runtime do not take "${order.do}" from Studio.`)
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

export const failure = ({ code, message }: OrderFailed): StudioLinkAnswer => ({ failed: code, message: message.slice(0, STUDIO_LINK_LIMITS.messageChars) })
