/**
 * What the Approve dialog says and sends about the API contracts approved with the Design phase (DSI-1), without
 * React: what a reason is asked for, and the reasons as the API takes them. The server compares again and decides the
 * same (`apps/platform-api/src/specs/contracts/approval.ts`).
 */
import { CONTRACT_NOT_COMPARED, type ApproveContract, type ContractChangeJson, type ContractComparisonResult, type SpecPhaseStatus } from '@nexgile/platform-client'

export type ContractToApprove = NonNullable<SpecPhaseStatus['contracts']>[number]

/** `failed`: the comparison took too long or could not be read; the contract can be approved all the same. */
export type ContractComparisonState = { status: 'loading' } | { status: 'ready'; result: ContractComparisonResult } | { status: 'failed' }

export interface ReasonAsk {
  id: string
  /** Null for what stands for the changes nobody could find out. */
  change: ContractChangeJson | null
}

/** What a reason is asked for where the policy wants them: each breaking change, and one more when not all are known. */
export function reasonAsks(state: ContractComparisonState): ReasonAsk[] {
  if (state.status === 'loading') return []
  const unknown: ReasonAsk = { id: CONTRACT_NOT_COMPARED, change: null }
  if (state.status === 'failed') return [unknown]
  const { result } = state
  if (result.state === 'never_approved') return []
  const asks = result.changes.filter((change) => change.breaking).map((change): ReasonAsk => ({ id: change.id, change }))
  return result.state === 'compared' && result.complete && result.breaking === asks.length ? asks : [...asks, unknown]
}

/** Reasons by contract, then by what they are for. */
export type Reasons = Readonly<Record<string, Readonly<Record<string, string>>>>

/** The asks without a reason. */
export function missingReasons(asks: readonly ReasonAsk[], given: Readonly<Record<string, string>> | undefined): ReasonAsk[] {
  return asks.filter((ask) => !given?.[ask.id]?.trim())
}

/** The name of a contract that changed, came or went since the person saw them; null when none did. */
export function otherContract(seen: readonly Pick<ContractToApprove, 'documentId' | 'name' | 'revision'>[], now: readonly Pick<ContractToApprove, 'documentId' | 'name' | 'revision'>[]): string | null {
  const isIn = (one: (typeof now)[number], list: typeof now) => list.some((c) => c.documentId === one.documentId && c.revision === one.revision)
  return (now.find((c) => !isIn(c, seen)) ?? seen.find((c) => !isIn(c, now)))?.name ?? null
}

/** The contracts as `specs.phases.approve` takes them: the revision looked at, and each reason once with its changes. */
export function approveContracts(contracts: readonly ContractToApprove[], states: Readonly<Record<string, ContractComparisonState>>, reasons: Reasons, required: boolean): ApproveContract[] {
  return contracts.map((contract) => {
    const state = states[contract.documentId] ?? { status: 'loading' as const }
    const revision = state.status === 'ready' ? state.result.revision : contract.revision
    const base = { documentId: contract.documentId, revision }
    if (!required) return base
    const byText = new Map<string, string[]>()
    for (const ask of reasonAsks(state)) {
      const text = reasons[contract.documentId]?.[ask.id]?.trim()
      if (text) byText.set(text, [...(byText.get(text) ?? []), ask.id])
    }
    return byText.size === 0 ? base : { ...base, reasons: [...byText].map(([reason, changeIds]) => ({ changeIds, reason })) }
  })
}
