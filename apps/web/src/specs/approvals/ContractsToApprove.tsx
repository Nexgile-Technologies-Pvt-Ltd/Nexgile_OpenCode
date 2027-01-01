/**
 * The API contracts approved with the Design phase, in the Approve dialog (DSI-1): each with its breaking changes
 * since its last approval ("2 breaking changes"), and, where the spec's policy asks for them, a reason for each.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { APPROVAL_LIMITS, type ApprovalPolicy } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { SecondaryButton } from '../../pages/page-parts'
import { ChangeWords } from '../contracts/ContractChanges'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { missingReasons, reasonAsks, type ContractComparisonState, type ContractToApprove, type ReasonAsk, type Reasons } from './contracts-model'

/** The changes of one contract drawn at once. */
const ASKS_SHOWN = 20

/** Each contract compared with its last approved version, again when it changes or `round` moves on. */
export function useContractComparisons(client: SpecsClient, orgId: string, contracts: readonly ContractToApprove[], round: number): Readonly<Record<string, ContractComparisonState>> {
  const [states, setStates] = useState<Record<string, ContractComparisonState>>({})
  const key = contracts.map((c) => `${c.documentId}:${c.revision}`).join('|')
  useEffect(() => {
    let live = true
    for (const contract of contracts) {
      setStates((now) => ({ ...now, [contract.documentId]: { status: 'loading' } }))
      client.call('specs.contracts.compare', { params: { orgId, documentId: contract.documentId }, query: { base: 'approved' } }).then(
        (result) => live && setStates((now) => ({ ...now, [contract.documentId]: { status: 'ready', result } })),
        () => live && setStates((now) => ({ ...now, [contract.documentId]: { status: 'failed' } })),
      )
    }
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the contracts are compared by their key
  }, [client, key, orgId, round])
  return states
}

/** The one sentence about a contract. */
function useStateWords() {
  const { t } = useTranslation()
  return (state: ContractComparisonState): string => {
    if (state.status === 'loading') return t('specs.contracts.approval.comparing')
    if (state.status === 'failed') return t('specs.contracts.approval.notCompared')
    const { result } = state
    if (result.state === 'never_approved') return t('specs.contracts.approval.first')
    if (result.state !== 'compared') return t('specs.contracts.approval.unreadable')
    // the design was opened again and its contract was not touched: easily forgotten, and then approved as it was
    if (result.base?.kind === 'approved' && result.base.revision === result.revision) return t('specs.contracts.approval.unchanged')
    return result.breaking === 0 ? t('specs.contracts.approval.noBreaking') : t('specs.contracts.approval.breaking', { count: result.breaking })
  }
}

export interface ContractsToApproveProps {
  contracts: readonly ContractToApprove[]
  states: Readonly<Record<string, ContractComparisonState>>
  policy: Pick<ApprovalPolicy, 'blockOnPendingSuggestions' | 'blockOnOpenComments' | 'requireBreakingChangeReasons'>
  reasons: Reasons
  /** The person pressed Approve: a reason that is missing is said. */
  touched: boolean
  busy: boolean
  onReasons(reasons: Reasons): void
}

export function ContractsToApprove({ contracts, states, policy, reasons, touched, busy, onReasons }: ContractsToApproveProps) {
  const { t } = useTranslation()
  const words = useStateWords()
  return (
    <section className="flex flex-col gap-3" aria-label={t('specs.contracts.approval.title', { count: contracts.length })} data-approve-contracts={contracts.length}>
      <h3 className="text-label-sm font-medium">{t('specs.contracts.approval.title', { count: contracts.length })}</h3>
      <ul className="flex flex-col gap-3">
        {contracts.map((contract) => {
          const state = states[contract.documentId] ?? { status: 'loading' as const }
          const breaking = state.status === 'ready' ? state.result.breaking : null
          return (
            <li key={contract.documentId} className="flex flex-col gap-2 rounded-md border border-border px-3 py-2 text-label-sm" data-approve-contract={contract.name} data-breaking={breaking ?? ''}>
              <p className="break-words">
                <span className="font-mono font-medium">{contract.name}</span>
                <span role="status" className={breaking ? 'font-medium' : 'text-foreground/70'}> · {words(state)}</span>
              </p>
              {contract.pendingSuggestions > 0 && (
                <p>
                  {t('specs.approvals.approve.pendingSuggestions', { count: contract.pendingSuggestions })}
                  {policy.blockOnPendingSuggestions && <span className="text-destructive"> {t('specs.approvals.approve.blocks')}</span>}
                </p>
              )}
              {contract.openComments > 0 && (
                <p>
                  {t('specs.approvals.approve.openComments', { count: contract.openComments })}
                  {policy.blockOnOpenComments && <span className="text-destructive"> {t('specs.approvals.approve.blocks')}</span>}
                </p>
              )}
              <Changes
                asks={reasonAsks(state)}
                asked={policy.requireBreakingChangeReasons === true}
                given={reasons[contract.documentId] ?? {}}
                touched={touched}
                busy={busy}
                onGiven={(given) => onReasons({ ...reasons, [contract.documentId]: given })}
              />
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Changes({ asks, asked, given, touched, busy, onGiven }: { asks: readonly ReasonAsk[]; asked: boolean; given: Readonly<Record<string, string>>; touched: boolean; busy: boolean; onGiven(given: Readonly<Record<string, string>>): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [shown, setShown] = useMoreLines(ASKS_SHOWN)
  const listed = asked ? asks : asks.filter((ask) => ask.change !== null)
  if (listed.length === 0) return null
  const missing = new Set(asked ? missingReasons(asks, given).map((ask) => ask.id) : [])
  const first = asks.find((ask) => given[ask.id]?.trim())
  const rest = listed.length - shown
  return (
    <div className="flex flex-col gap-3">
      {asked && <p className="text-foreground/70">{t('specs.contracts.approval.reasonsAsked')}</p>}
      <ol className="flex flex-col gap-3">
        {listed.slice(0, shown).map((ask, index) => {
          const lacks = touched && missing.has(ask.id)
          return (
            <li key={ask.id} className="flex flex-col gap-1.5">
              <div id={`${id}-${index}-change`}>{ask.change ? <ChangeWords change={ask.change} /> : <p className="font-medium">{t('specs.contracts.approval.unknown')}</p>}</div>
              {asked && (
                <>
                  <textarea
                    rows={2}
                    aria-label={t('specs.contracts.approval.reason')}
                    aria-describedby={`${id}-${index}-change`}
                    aria-invalid={lacks ? true : undefined}
                    maxLength={APPROVAL_LIMITS.reasonChars}
                    placeholder={t('specs.contracts.approval.reason')}
                    value={given[ask.id] ?? ''}
                    disabled={busy}
                    onChange={(event) => onGiven({ ...given, [ask.id]: event.target.value })}
                    className={`w-full rounded-md border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${lacks ? 'border-destructive' : 'border-border'}`}
                    data-approve-reason={ask.change?.rule ?? ask.id}
                  />
                  {lacks && <p className="text-destructive">{t('specs.contracts.approval.reasonRequired')}</p>}
                  {first?.id === ask.id && missing.size > 0 && asks.length > 1 && (
                    <div>
                      <SecondaryButton className="h-7 px-2 text-label-sm" disabled={busy} onClick={() => onGiven({ ...given, ...Object.fromEntries([...missing].map((one) => [one, given[ask.id]!])) })} data-approve-reason-all="">
                        {t('specs.contracts.approval.reasonForAll', { count: missing.size })}
                      </SecondaryButton>
                    </div>
                  )}
                </>
              )}
            </li>
          )
        })}
      </ol>
      {rest > 0 && (
        <div>
          <SecondaryButton className="h-7 px-2 text-label-sm" onClick={() => setShown((n) => n + ASKS_SHOWN)}>{t('specs.contracts.compare.more', { count: Math.min(ASKS_SHOWN, rest) })}</SecondaryButton>
        </div>
      )}
      {touched && missing.size > 0 && rest > 0 && <p className="text-destructive">{t('specs.contracts.approval.reasonsLeft', { count: missing.size })}</p>}
    </div>
  )
}
