/**
 * The way of a check of a ready connection (RDY-3, docs/agents/check-a-connection.md) to its system. An administrator wants to know whether everything works
 * with this account, and no run stands behind it. So there is no package that could say what is allowed. In its place, before each call:
 *
 * - no stop holds for the area or the connection,
 * - whoever wanted it is an administrator of the area still,
 * - the connection is the one for which they wanted it, with the same settings and the same secret,
 * - a change only where the area and the connection are there for tests, and only what the settings of the connection allow.
 *
 * What the check has made it also takes away where the settings let nobody delete, and when nobody is an administrator any more: else it would stay. The
 * check itself sees to it that nothing else goes (`Check` of `@nexgile/agent-connectors/proof`).
 */
import type { DoorNeeds, Doors, Order } from '@nexgile/agent-connectors/proof'
import { doorsOver, type WayOut } from '../connectors/app/index.ts'
import { type Allowed, CHANGED_SINCE } from '../connectors/index.ts'
import { untilItAnswers } from '../ledger/index.ts'
import type { GatewayParts } from './parts.ts'
import type { Systems } from './systems.ts'

/** Why nothing goes out any more. `gone`: the area has no such connection. */
export type CheckHeld = 'stop' | 'no_role' | 'not_for_tests' | 'changed' | 'gone'

export interface CheckWay {
  areaId: string
  connection: string
  /** `digestOf` the connection for which somebody wanted the check. */
  of: string
  /** The administrator who wants it. Null: only what an earlier check has made is taken away. */
  by: string | null
  /** Whose account it is, where each person has one of their own. */
  forPerson: string | null
  /** The area is for tests, by the settings of the installation. */
  isAreaForTests: boolean
  signal: AbortSignal
  /** Hears why nothing goes out any more. The call that would have been next gets this as its code. */
  held(why: CheckHeld): void
}

const CONNECTION_IS: Readonly<Record<string, CheckHeld>> = { [CHANGED_SINCE]: 'changed', no_connection: 'gone' }
/** Of a call that did not go out for a reason that is not about it. */
const NOT_SENT = { kind: 'not_sent', message: 'The check has ended.' } as const

/** Whose check it is, and whether it may change something. `by` null: only what an earlier check has made is taken away. */
export interface OfCheck {
  areaId: string
  by: string | null
  isAreaForTests: boolean
  /** The connection of it. Null: it has none in the area, and only a stop for the area holds it. */
  connection: string | null
}
/** Why a call of a check does not go out now. Null: it may. */
export async function whyHeld({ stops, facts }: Pick<GatewayParts, 'stops' | 'facts'>, { areaId, connection, by, isAreaForTests }: OfCheck, isChange: boolean): Promise<Extract<CheckHeld, 'stop' | 'no_role' | 'not_for_tests'> | null> {
  if (await stops.covering({ areaId, ...(connection !== null && { connection }) })) return 'stop'
  if (by === null) return null
  if ((await facts.person(areaId, by))?.roles.includes('administrator') !== true) return 'no_role'
  return isChange && !(isAreaForTests && connection !== null && (await facts.isForTests(areaId, connection))) ? 'not_for_tests' : null
}

export function doorsOfCheck({ stops, facts, connectors, clock }: Pick<GatewayParts, 'stops' | 'facts' | 'connectors' | 'clock'>, systems: Systems, way: CheckWay, needs: DoorNeeds): Doors {
  const { of, signal } = way
  if (!connectors.ofCheck) throw new TypeError('Nobody has given the gateway a connector for a check.')
  const usual = connectors.ofCheck({ ...needs, of, takesAway: null })
  // a check does one thing after the other
  let next: Allowed = {}
  const away = connectors.ofCheck({ ...needs, of, takesAway: () => next })
  const wayOf = ({ action, allowed, takesAway }: Order) => {
    if (!takesAway) return usual
    next = { [action]: allowed }
    return away
  }

  /** Asks first whether it may go, and hears afterwards whether the connection was still there. */
  const through = async <T extends object, No extends object>(isChange: boolean, send: () => Promise<T>, no: (code: string) => No): Promise<T | No> => {
    if (signal.aborted) return no('ended')
    // a database that is away for a moment ends no check
    const why = await untilItAnswers({ clock, signal }, () => whyHeld({ stops, facts }, way, isChange))
    if (why !== null) {
      way.held(why)
      return no(why)
    }
    const outcome = await send()
    const code = 'code' in outcome ? String(outcome.code) : ''
    if (Object.hasOwn(CONNECTION_IS, code)) way.held(CONNECTION_IS[code]!)
    return outcome
  }
  const notSent = (code: string) => ({ ...NOT_SENT, code })
  const notOk = (code: string) => ({ ok: false as const, code, message: NOT_SENT.message })

  const out: WayOut = {
    read: (call, order) => through(false, () => systems.ofCheck('read', wayOf(order), call, signal), notSent),
    write: (call, order) => through(!order.takesAway, () => systems.ofCheck('write', wayOf(order), call, signal), notSent),
    shows: (call, order) => through(false, () => systems.ofCheck('shows', wayOf(order), call, signal), notSent),
    // it asks and changes nothing, and what it says is no outcome of a call
    findWrite: (call, order) => through(false, async () => (await wayOf(order).findWrite!(call, signal)) ?? { kind: 'not_known' as const, code: 'no_mark', message: '' }, (code) => ({ kind: 'not_known' as const, code, message: NOT_SENT.message })),
    account: (area, name, person) => through(false, () => usual.account(area, name, person, signal), notOk),
    happened: (asked) => through(false, () => usual.happened(asked, signal), notOk),
    choices: (area, name, person, asked) => through(false, () => usual.choices(area, name, person, asked, signal), notOk),
    kinds: (area, name, person) => through(false, () => usual.kinds(area, name, person, signal), notOk),
    fields: (area, name, person, kind) => through(false, () => usual.fields(area, name, person, kind, signal), notOk),
  }
  return doorsOver(out, way, needs)
}
