/**
 * The breaking changes of an API contract (DSI-1), against a base the person chooses: what clients have now (IMP-4: the
 * newest release that holds the API, or else its last approved version), its last approved version, its file in the
 * repository, a frozen release that holds it, or one of its versions. The server compares the text as it is stored; when the contract
 * changed after that, the view says so and compares again when asked. A change says which routes it is in, where in
 * them, and what a client that was written against the base would meet; its line opens in the source text. IMP-4 adds whom
 * each change touches, and the plan for them.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ContractChangeJson, ContractComparisonResult, DocumentVersionSummary, SpecContract } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { useKeptMost } from '../../shell/kept-place'
import { ChangeCallers } from '../api-callers/ChangeCallers'
import { ChangePlan } from '../api-callers/ChangePlan'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { everyPage, pageAt } from '../every-page'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useVersionTimes, useVersionTitle } from '../versions/parts'
import { changePlace, changeText, COMPARISON_STATE_KEYS, contractProblem, type ContractRequestProblem } from './model'

/** Breaking changes, other changes and new routes drawn at once, each. */
const CHANGES_SHOWN = 100

export interface ContractChangesProps {
  client: SpecsClient
  orgId: string
  contract: SpecContract
  /** Who calls the API is known here (IMP-4). */
  callersOn: boolean
  /** The person may write the plan for the changes. */
  mayPlan: boolean
  /** The view of the callers. */
  callersHref: string
  /** Shows a line of the source text. */
  onShowLine(line: number): void
  /** Opens the dialog that chooses the repository's file; null for a person who may not. */
  onChooseFile: (() => void) | null
}

/** The base a contract opens with: what clients have, or while that is off its approved version, else its repository file, else none yet. */
export function firstBase(contract: Pick<SpecContract, 'approved' | 'repository'>, callersOn: boolean): string {
  return callersOn ? 'last' : contract.approved ? 'approved' : contract.repository ? 'repository' : ''
}

/**
 * What the text of a base depends on, for a comparison that is made again when it changes. What clients have is the
 * approved version or the repository's file as well, while no release has the API.
 */
export function baseTextOf(base: string, { approved, repository }: Pick<SpecContract, 'approved' | 'repository'>): string | null {
  const version = approved?.versionId ?? null
  const file = repository ? `${repository.repositoryId}:${repository.path}` : null
  return base === 'repository' ? file : base === 'approved' ? version : base === 'last' ? `${version} ${file}` : null
}

export function ContractChanges({ client, orgId, contract, callersOn, mayPlan, callersHref, onShowLine, onChooseFile }: ContractChangesProps) {
  const { t } = useTranslation()
  const id = useId()
  const titleOf = useVersionTitle()
  const { dateTime } = useVersionTimes()
  const [base, setBase] = useState(() => firstBase(contract, callersOn))
  const [versions, setVersions] = useState<DocumentVersionSummary[]>([])
  const [state, setState] = useState<{ status: 'none' } | { status: 'loading' } | { status: 'ready'; result: ContractComparisonResult } | { status: 'error'; problem: ContractRequestProblem }>({ status: base ? 'loading' : 'none' })
  const round = useRef(0)

  useEffect(() => {
    let live = true
    everyPage((cursor) => client.call('specs.versions.list', { params: { orgId, documentId: contract.id }, query: pageAt(cursor) })).then(
      (items) => live && setVersions(items),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [client, contract.id, orgId])

  const compare = useCallback(
    async (with_: string, isQuiet = false) => {
      const mine = ++round.current
      if (!isQuiet) setState({ status: 'loading' })
      try {
        const result = await client.call('specs.contracts.compare', { params: { orgId, documentId: contract.id }, query: { base: with_ } })
        if (mine === round.current) setState({ status: 'ready', result })
      } catch (error) {
        if (mine === round.current) setState({ status: 'error', problem: contractProblem(error) })
      }
    },
    [client, contract.id, orgId],
  )
  const baseText = baseTextOf(base, contract)
  useEffect(() => {
    if (base) void compare(base)
    return () => {
      round.current += 1
    }
    // a file or an approval that arrives while its base is chosen is compared with at once
  }, [base, baseText, compare])

  const result = state.status === 'ready' ? state.result : null
  const unsearched = result?.callers?.changes.filter((c) => !c.isSearched).length ?? 0
  const named = versions.filter((v) => v.name !== null || v.kind !== 'auto')
  const others = versions.filter((v) => v.name === null && v.kind === 'auto')
  const option = (v: DocumentVersionSummary) => (
    <option key={v.id} value={v.id}>{v.name === null ? titleOf(v) : `${titleOf(v)}, ${dateTime(v.createdAt)}`}</option>
  )
  return (
    <section className="flex flex-col gap-4" aria-label={t('specs.contracts.compare.label')} data-contract-changes={state.status}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-base`} className="text-label-sm font-medium">{t('specs.contracts.compare.base')}</label>
          <select
            id={`${id}-base`}
            value={base}
            onChange={(event) => setBase(event.target.value)}
            className="h-9 max-w-full overflow-hidden whitespace-nowrap rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-contract-base=""
          >
            {base === '' && <option value="">{t('specs.contracts.compare.choose')}</option>}
            {callersOn && <option value="last">{t('specs.apiCallers.base')}</option>}
            <option value="approved">{contract.approved ? t('specs.contracts.compare.approvedAt', { date: dateTime(contract.approved.at) }) : t('specs.contracts.compare.approved')}</option>
            <option value="repository">{contract.repository ? t('specs.contracts.compare.repositoryFile', { path: contract.repository.path }) : t('specs.contracts.compare.repository')}</option>
            {contract.releases.length > 0 && (
              <optgroup label={t('specs.contracts.compare.releases')}>
                {contract.releases.map((r) => <option key={r.id} value={`release:${r.id}`}>{`${r.name}, ${dateTime(r.at)}`}</option>)}
              </optgroup>
            )}
            {named.length > 0 && <optgroup label={t('specs.contracts.compare.versions')}>{named.map(option)}</optgroup>}
            {others.length > 0 && <optgroup label={t('specs.contracts.compare.automatic')}>{others.map(option)}</optgroup>}
          </select>
        </div>
        {base !== '' && (
          <SecondaryButton onClick={() => void compare(base)} disabled={state.status === 'loading'} aria-disabled={state.status === 'loading'} data-contract-compare-again="">
            {t('specs.contracts.compare.again')}
          </SecondaryButton>
        )}
        {onChooseFile && (base === 'repository' || contract.repository === null) && (
          <SecondaryButton onClick={onChooseFile} data-contract-choose-file="">{t(contract.repository ? 'specs.contracts.compare.changeFile' : 'specs.contracts.compare.chooseFile')}</SecondaryButton>
        )}
      </div>
      {state.status === 'none' && <p className="max-w-prose text-label-sm text-foreground/70">{t('specs.contracts.compare.none')}</p>}
      {state.status === 'loading' && <SkeletonRows rows={3} label={t('specs.contracts.compare.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={{ ...state.problem, field: undefined }} onRetry={state.problem.retryable ? () => void compare(base) : undefined} />}
      {result && result.revision < contract.revision && (
        <Notice tone="info">{t('specs.contracts.compare.changedSince')}</Notice>
      )}
      {result?.plan && result.state === 'compared' && (
        <ChangePlan client={client} orgId={orgId} documentId={contract.id} answer={result.plan} callers={result.callers} changeIds={result.changes.filter((c) => c.breaking).map((c) => c.id)} mayEdit={mayPlan} onChanged={() => void compare(base, true)} />
      )}
      {result && callersOn && !result.callers?.lookedAt && result.breaking > 0 && (
        <p className="text-label-sm" data-contract-callers-unknown={result.callers ? 'code' : 'all'}>{t(result.callers ? 'specs.apiCallers.spec.codeNotLooked' : 'specs.apiCallers.spec.notLooked')} <ShellLink href={callersHref} className="rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.apiCallers.spec.look')}</ShellLink></p>
      )}
      {result?.callers?.lookedAt && unsearched > 0 && (
        <p className="text-label-sm" data-contract-callers-unknown="some">{t('specs.apiCallers.spec.someNotSearched', { count: unsearched, changes: formatNumber(unsearched) })} <ShellLink href={callersHref} className="rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.apiCallers.spec.look')}</ShellLink></p>
      )}
      {result && <Comparison result={result} base={base} onShowLine={onShowLine} />}
    </section>
  )
}

/** The outcome (separate so the tests and the approval dialog render it without a request). */
export function Comparison({ result, base, onShowLine }: { result: ContractComparisonResult; base?: string; onShowLine?: (line: number) => void }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  if (result.state !== 'compared') return <Notice tone="info"><span data-contract-comparison={result.state}>{t(base === 'last' && result.state === 'never_approved' ? 'specs.apiCallers.noLast' : COMPARISON_STATE_KEYS[result.state])}</span></Notice>
  const breaking = result.changes.filter((c) => c.breaking)
  const notes = result.changes.filter((c) => !c.breaking)
  const added = result.routes.added
  return (
    <div className="flex flex-col gap-5" data-contract-comparison="compared" data-contract-breaking={result.breaking}>
      <div className="flex flex-col gap-1">
        <p role="status" className="text-label font-medium">{result.breaking === 0 ? t('specs.contracts.compare.noBreaking') : t('specs.contracts.compare.breaking', { count: result.breaking })}</p>
        {result.base?.repository && (
          <p className="break-words text-label-sm text-foreground/70">
            {t('specs.contracts.compare.fileOn', { repository: result.base.repository.fullName, path: result.base.repository.path, branch: result.base.repository.branch })}
          </p>
        )}
        {result.base?.release && result.base.at && <p className="break-words text-label-sm text-foreground/70">{t('specs.contracts.compare.releaseOf', { name: result.base.release.name, date: dateTime(result.base.at) })}</p>}
        {!result.base?.repository && !result.base?.release && result.base?.at && <p className="text-label-sm text-foreground/70">{t('specs.contracts.compare.versionOf', { date: dateTime(result.base.at) })}</p>}
        {!result.complete && <p className="text-label-sm">{t('specs.contracts.compare.incomplete')}</p>}
      </div>
      {breaking.length > 0 && <ChangeList title={t('specs.contracts.compare.breakingTitle')} group="breaking" changes={breaking} callers={result.callers} onShowLine={onShowLine} />}
      {notes.length > 0 && <ChangeList title={t('specs.contracts.compare.notesTitle')} group="notes" changes={notes} onShowLine={onShowLine} />}
      {added.length > 0 && (
        <section className="flex flex-col gap-2" data-contract-change-group="added">
          <h3 className="text-label-sm font-semibold">{t('specs.contracts.compare.addedTitle', { count: added.length })}</h3>
          <ul className="flex flex-col gap-1">
            {added.slice(0, CHANGES_SHOWN).map((route) => <li key={route} className="break-all font-mono text-label-sm">{route}</li>)}
          </ul>
          {added.length > CHANGES_SHOWN && <p className="text-label-sm text-foreground/70">{t('specs.contracts.compare.moreRoutes', { count: added.length - CHANGES_SHOWN })}</p>}
        </section>
      )}
      {result.omitted > 0 && <p className="text-label-sm text-foreground/70">{t('specs.contracts.compare.omitted', { count: result.omitted })}</p>}
      {breaking.length + notes.length + added.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.contracts.compare.same')}</p>}
    </div>
  )
}

function ChangeList({ title, group, changes, callers = null, onShowLine }: { title: string; group: string; changes: readonly ContractChangeJson[]; callers?: ContractComparisonResult['callers']; onShowLine?: (line: number) => void }) {
  const { t } = useTranslation()
  const [shown, setShown] = useKeptMost(`contract-${group}`, CHANGES_SHOWN)
  const touched = new Map(callers?.changes.map((c) => [c.changeId, c]))
  return (
    <section className="flex flex-col gap-2" data-contract-change-group={group}>
      <h3 className="text-label-sm font-semibold">{title}</h3>
      <ul className="flex flex-col gap-2">
        {changes.slice(0, shown).map((change) => (
          <li key={change.id} className={`rounded-md border px-3 py-2 ${change.breaking ? 'border-destructive/40' : 'border-border'}`}>
            <ChangeWords change={change} />
            {onShowLine && change.afterLine !== null && (
              <button type="button" onClick={() => onShowLine(change.afterLine!)} className="rounded-sm text-label-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" data-contract-line={change.afterLine}>
                {t('specs.contracts.read.showLine', { line: change.afterLine })}
              </button>
            )}
            {touched.has(change.id) && <ChangeCallers touched={touched.get(change.id)!} isCodeKnown={callers?.lookedAt != null} />}
            {change.afterLine === null && change.beforeLine !== null && <p className="text-label-sm text-foreground/70">{t('specs.contracts.compare.lineBefore', { line: change.beforeLine })}</p>}
          </li>
        ))}
      </ul>
      {changes.length > shown && (
        <div>
          <SecondaryButton onClick={() => setShown(shown + CHANGES_SHOWN)}>{t('specs.contracts.compare.more', { count: Math.min(CHANGES_SHOWN, changes.length - shown) })}</SecondaryButton>
        </div>
      )}
    </section>
  )
}

/** One change: its sentence, where it is, and the routes it is in. */
export function ChangeWords({ change }: { change: ContractChangeJson }) {
  const { t } = useTranslation()
  const place = changePlace(change, t)
  const more = change.routeCount - change.routes.length
  return (
    <div className="flex flex-col gap-0.5 text-label-sm" data-contract-change={change.rule}>
      <p className="break-words font-medium">{changeText(change, t)}</p>
      <p className="break-words">
        <span className="font-mono">{change.routes.slice(0, 3).join(', ')}</span>
        {change.routes.length > 3 || more > 0 ? <> {t('specs.contracts.compare.andRoutes', { count: change.routeCount - Math.min(3, change.routes.length) })}</> : null}
        {change.where.part !== 'route' && <span className="text-foreground/70"> · {place}</span>}
      </p>
    </div>
  )
}
