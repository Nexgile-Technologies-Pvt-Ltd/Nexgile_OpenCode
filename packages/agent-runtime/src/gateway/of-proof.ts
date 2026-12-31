/**
 * The way of a check of a database, an index, a model or a service that looks at texts (RDY-4, docs/agents/check-a-connection.md). As with a ready
 * connection, an administrator wants to know whether everything works, and no run stands behind it. Before each question:
 *
 * - no stop holds for the area or the connection,
 * - whoever wanted it is an administrator of the area still,
 * - it is what they wanted it for, with the same settings,
 * - something is made only where the area and the connection are there for tests.
 *
 * What the check has made it also takes away when nobody is an administrator any more: else it would stay.
 */
import type { ToolCall, ToolOutcome } from '../contracts/index.ts'
import { untilItAnswers } from '../ledger/index.ts'
import { type CheckHeld, type OfCheck, whyHeld } from './of-check.ts'
import type { GatewayParts } from './parts.ts'
import type { Systems } from './systems.ts'

export interface ProofWay extends OfCheck {
  /** Its digest when somebody wanted the check, and as it is now. Null: it is gone. */
  of: string
  ofNow(): Promise<string | null>
  signal: AbortSignal
  /** Hears why nothing goes out any more. */
  held(why: CheckHeld): void
}
/** Nothing goes out any more. Whoever asked has heard why in `held`. */
export class ProofHeld extends Error {
  override readonly name = 'ProofHeld'
  constructor(readonly why: CheckHeld | 'ended') {
    super(why)
  }
}
export interface ProofGate {
  /** Rejects with a `ProofHeld` when the next question may not go out. */
  passes(isChange?: boolean): Promise<void>
  /** One read of the connection. It is no outcome of a run, so nothing of it is written down. */
  read(call: ToolCall, signal: AbortSignal): Promise<ToolOutcome>
}

export function gateOfProof({ stops, facts, connectors, clock }: Pick<GatewayParts, 'stops' | 'facts' | 'connectors' | 'clock'>, systems: Systems, way: ProofWay): ProofGate {
  const { areaId, connection, of, ofNow, signal } = way
  const passes = async (isChange = false): Promise<void> => {
    if (signal.aborted) throw new ProofHeld('ended')
    // a database that is away for a moment ends no check
    const why = await untilItAnswers({ clock, signal }, async () => {
      const held = await whyHeld({ stops, facts }, way, isChange)
      if (held !== null) return held
      const now = await ofNow()
      return now === of ? null : now === null ? 'gone' : 'changed'
    })
    if (why === null) return
    way.held(why)
    throw new ProofHeld(why)
  }
  return {
    passes,
    async read(call, ended) {
      await passes()
      const connector = connection === null ? null : await connectors.of(areaId, connection)
      if (!connector) return { kind: 'not_sent', code: 'no_connection', message: '' }
      return systems.ofCheck('read', connector, call, ended)
    },
  }
}
