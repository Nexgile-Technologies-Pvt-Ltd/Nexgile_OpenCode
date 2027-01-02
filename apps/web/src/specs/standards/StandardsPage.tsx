/**
 * The company's standards for designs, `/o/:orgSlug/specs/standards` (DSI-2): what waits for the person (exceptions to
 * decide about), the rules broken most, exceptions that end soon and designs to look at again since a rule changed; the
 * knowledge files marked as Standards with their numbered rules; and, for the organisation's Owners and Admins, whether
 * designs are checked, what a day of checks may cost and the kinds of project. Every member reads the rules.
 *
 * A rule's words change with its file only. Its level (must or should), the kinds of project it is for and its owner
 * are chosen here, and stay while its number does.
 */
import { DeleteForGood } from '../components/DeleteForGood'
import { insideStandardsFile } from '../inside'
import { SPECS_LIST, SPECS_SECTION as SECTION } from '../components/specs-styles'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BookOpen, Scale } from 'lucide-react'
import type { PlatformClient, StandardException, StandardRule, Standards, StandardsFile, StandardsOverview } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { nameProps } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellTitle } from '../../shell/titles'
import type { PeopleLoad } from '../components/PersonPicker'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SpecsScreen, SpecsSectionHeading } from '../components/SpecsScreen'
import { loadOrgPeople } from '../org-people'
import { ORG_PAGE_REFRESH_MS } from '../org-pages'
import { orgKnowledgePath } from '../paths'
import { DecideExceptionDialog, WithdrawExceptionDialog } from './exception-dialogs'
import { designHref, FILE_PROBLEM_KEYS, ownerWords, standardsProblem, type StandardsProblem } from './model'
import { BADGE, ExceptionCard, RuleLine } from './parts'
import { AddStandardsDialog, OwnerDialog, RuleDialog } from './rule-dialogs'
import { StandardsSettingsForm } from './StandardsSettingsForm'

type Client = Pick<PlatformClient, 'call'>

function RuleRow({ rule, mayManage, onChange }: { rule: StandardRule; mayManage: boolean; onChange(): void }) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-col gap-2 p-3 sm:p-4" data-standard-rule={rule.number}>
      <RuleLine rule={rule} inFile>
        {rule.broken > 0 && <span className={`${BADGE} border-info/50 bg-info-tint`} data-rule-broken={rule.broken}>{t('specs.standards.rule.broken', { count: rule.broken })}</span>}
        {rule.exceptions > 0 && <span className={`${BADGE} border-border bg-foreground/[0.04]`} data-rule-exceptions={rule.exceptions}>{t('specs.standards.rule.exceptions', { count: rule.exceptions })}</span>}
      </RuleLine>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-label-sm text-foreground/70">
        <span className="min-w-0 wrap-anywhere" data-rule-kinds={rule.kinds.length}>{rule.kinds.length === 0 ? t('specs.standards.rule.everyProject') : t('specs.standards.rule.forKinds', { kinds: rule.kinds.join(', ') })}</span>
        {rule.ownOwner && <span className="min-w-0 wrap-anywhere">{t('specs.standards.rule.owner', { name: ownerWords(rule.owner, t) })}</span>}
        {mayManage && <SecondaryButton onClick={onChange} aria-label={t('specs.standards.rule.changeOf', { number: rule.number })} data-rule-change="">{t('specs.standards.rule.change')}</SecondaryButton>}
      </div>
    </li>
  )
}

function FileSection({ file, open, mayManage, onRule, onOwner, onRemove }: { file: StandardsFile; open: boolean; mayManage: boolean; onRule(rule: StandardRule): void; onOwner(): void; onRemove(): void }) {
  const { t } = useTranslation()
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-3 sm:p-4" data-standards-file={file.name} data-standards-file-status={file.status}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="text-label font-semibold wrap-anywhere" {...nameProps(file.name, 200)} />
          <p className="text-label-sm text-foreground/70 wrap-anywhere" data-standards-file-owner="">{t('specs.standards.file.owner', { name: ownerWords(file.owner, t) })}</p>
        </div>
        {mayManage && (
          <div className="flex flex-wrap gap-2">
            <SecondaryButton onClick={onOwner} aria-label={t('specs.standards.file.changeOwnerOf', { name: file.name })} data-standards-owner="">{t('specs.standards.file.changeOwner')}</SecondaryButton>
            <SecondaryButton onClick={onRemove} aria-label={t('specs.standards.file.removeOf', { name: file.name })} data-standards-remove="">{t('common.remove')}</SecondaryButton>
          </div>
        )}
      </div>
      {file.status === 'reading' && <p role="status" className="text-label-sm">{t('specs.standards.file.reading')}</p>}
      {file.problems.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-standards-file-problems={file.problems.map((p) => p.code).join(' ')}>
          {file.problems.map((p) => <li key={p.code}>{t(FILE_PROBLEM_KEYS[p.code], { numbers: (p.numbers ?? []).join(', '), count: p.count ?? p.numbers?.length ?? 0 })}</li>)}
        </ul>
      )}
      {file.rules.length > 0 && (
        <details open={open}>
          <summary className="cursor-pointer text-label-sm font-medium" data-standards-rules-count={file.rules.length}>{t('specs.standards.file.rules', { count: file.rules.length })}</summary>
          <ul className="mt-2 flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background">
            {file.rules.map((rule) => <RuleRow key={rule.id} rule={rule} mayManage={mayManage} onChange={() => onRule(rule)} />)}
          </ul>
        </details>
      )}
    </section>
  )
}

export interface StandardsViewProps {
  orgSlug: string
  standards: Standards
  overview: StandardsOverview | null
  overviewProblem: StandardsProblem | null
  busy: boolean
  onAdd(): void
  onRule(rule: StandardRule): void
  onOwner(file: StandardsFile): void
  onRemove(file: StandardsFile): void
  onDecide(exception: StandardException, approve: boolean): void
  onWithdraw(exception: StandardException): void
  onRetryOverview(): void
}

function OverviewSections(p: StandardsViewProps & { overview: StandardsOverview }) {
  const { t } = useTranslation()
  const { overview, orgSlug } = p
  if (overview.view === 'none') return null
  const left = (count = 0) => count > 0 && <p className="text-label-sm text-foreground/70" data-standards-more={count}>{t('common.andMore', { count, formatted: formatNumber(count) })}</p>
  const exceptions = (name: 'requests' | 'ending') =>
    overview[name].length > 0 && (
      <section aria-labelledby={`standards-${name}`} className={SECTION} data-standards-overview={name}>
        <h2 id={`standards-${name}`} className="text-lg font-semibold tracking-tight">{t(name === 'requests' ? 'specs.standards.overview.requests' : 'specs.standards.overview.ending')}</h2>
        <ul className={SPECS_LIST}>
          {overview[name].map((e) => <ExceptionCard key={e.id} orgSlug={orgSlug} exception={e} showProject busy={p.busy} onDecide={p.onDecide} onWithdraw={p.onWithdraw} />)}
        </ul>
        {left(overview.more?.[name])}
      </section>
    )
  return (
    <>
      {exceptions('requests')}
      {overview.mostBroken.length > 0 && (
        <section aria-labelledby="standards-broken" className={SECTION} data-standards-overview="broken">
          <h2 id="standards-broken" className="text-lg font-semibold tracking-tight">{t('specs.standards.overview.mostBroken')}</h2>
          <ol className={SPECS_LIST}>
            {overview.mostBroken.map((row) => (
              <li key={row.rule.id} className="p-3" data-standards-broken={row.rule.number}>
                <RuleLine rule={row.rule}>
                  <span className={`${BADGE} border-info/50 bg-info-tint`}>{t('specs.standards.rule.broken', { count: row.designs })}</span>
                  {row.exceptions > 0 && <span className={`${BADGE} border-border bg-foreground/[0.04]`}>{t('specs.standards.rule.exceptions', { count: row.exceptions })}</span>}
                </RuleLine>
              </li>
            ))}
          </ol>
          {left(overview.more?.mostBroken)}
        </section>
      )}
      {(overview.again.length > 0 || overview.againMore > 0) && (
        <section aria-labelledby="standards-again" className={SECTION} data-standards-overview="again">
          <h2 id="standards-again" className="text-lg font-semibold tracking-tight">{t('specs.standards.overview.again')}</h2>
          <p className="text-label-sm text-foreground/70">{t('specs.standards.overview.againHint')}</p>
          {overview.again.length > 0 && (
            <ul className={SPECS_LIST}>
              {overview.again.map((d) => {
                const href = designHref(orgSlug, d.project.key, { ...d.document, specSlug: d.specSlug })
                return (
                  <li key={d.document.id} className="flex min-w-0 flex-col gap-1 p-3 text-label-sm" data-standards-again={d.document.id}>
                    <span className="min-w-0 wrap-anywhere">
                      {href ? <ShellLink href={href} className="font-medium underline-offset-2 hover:underline">{d.document.title}</ShellLink> : <span className="font-medium">{d.document.title}</span>} · {d.project.name}
                    </span>
                    <span className="text-foreground/70">{t(d.running ? 'specs.standards.overview.checkingNow' : 'specs.standards.overview.changedRules', { count: d.rules.length, numbers: d.rules.map((r) => r.number).join(', ') })}</span>
                  </li>
                )
              })}
            </ul>
          )}
          {overview.againMore > 0 && <p className="text-label-sm text-foreground/70" data-standards-again-more={overview.againMore}>{t('specs.standards.overview.againMore', { count: overview.againMore })}</p>}
        </section>
      )}
      {exceptions('ending')}
    </>
  )
}

/** The page without its data hooks and dialogs (unit tests render it with `react-dom/server`). */
export function StandardsView(p: StandardsViewProps) {
  const { t } = useTranslation()
  const { standards, overview } = p
  return (
    <>
      {!standards.enabled && <Notice tone="info">{t(standards.mayManage ? 'specs.standards.offManage' : 'specs.standards.off')}</Notice>}
      {overview?.limitReached && <Notice tone="info">{t('specs.standards.settings.limitReached')}</Notice>}
      <SpecsProblemNotice problem={p.overviewProblem} onRetry={p.onRetryOverview} />
      {overview && <OverviewSections {...p} overview={overview} />}
      <section aria-labelledby="standards-files" className={SECTION} data-standards-files={standards.files.length}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <SpecsSectionHeading id="standards-files" icon={Scale}>{t('specs.standards.file.title')}</SpecsSectionHeading>
          {standards.mayManage && <PrimaryButton onClick={p.onAdd} disabled={p.busy} data-standards-add="">{t('specs.standards.file.add')}</PrimaryButton>}
        </div>
        {standards.files.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-sunken p-3" data-standards-empty="">
            <p className="min-w-0 grow basis-64 text-label-sm text-muted-foreground">{t(standards.mayManage ? 'specs.standards.file.emptyManage' : 'specs.standards.file.empty')}</p>
            <ShellLink href={orgKnowledgePath(p.orgSlug)} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border bg-background px-3 text-label-sm font-medium hover:bg-accent-tint">
              <BookOpen aria-hidden="true" className="size-4 shrink-0" />
              {t('specs.standards.file.openKnowledge')}
            </ShellLink>
          </div>
        ) : (
          standards.files.map((file) => (
            <FileSection key={file.id} file={file} open={standards.files.length === 1} mayManage={standards.mayManage} onRule={p.onRule} onOwner={() => p.onOwner(file)} onRemove={() => p.onRemove(file)} />
          ))
        )}
      </section>
    </>
  )
}

type Dialog =
  | { kind: 'add' }
  | { kind: 'rule'; rule: StandardRule }
  | { kind: 'owner'; file: StandardsFile }
  | { kind: 'remove'; file: StandardsFile }
  | { kind: 'decide'; exception: StandardException; approve: boolean }
  | { kind: 'withdraw'; exception: StandardException }
  | null

export const READING_POLL_MS = 5_000

export default function StandardsPage({ client = platform }: { client?: Client }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId } = org
  useShellTitle('specs.standards.title')
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; value: Standards } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [overview, setOverview] = useState<{ value: StandardsOverview | null; error: unknown }>({ value: null, error: null })
  const [people, setPeople] = useState<PeopleLoad>({ status: 'loading' })
  const [dialog, setDialog] = useState<Dialog>(null)
  const [said, setSaid] = useState('')
  const reads = useRef(0)

  const loadOverview = useCallback(async () => {
    const mine = reads.current
    try {
      const value = await client.call('specs.standards.overview', { params: { orgId } })
      if (mine === reads.current) setOverview({ value, error: null })
    } catch (error) {
      if (mine === reads.current) setOverview((now) => ({ value: now.value, error }))
    }
  }, [client, orgId])

  const load = useCallback(async () => {
    const mine = ++reads.current
    void loadOverview()
    try {
      const value = await client.call('specs.standards.get', { params: { orgId } })
      if (mine === reads.current) setState({ status: 'ready', value })
    } catch (error) {
      if (mine === reads.current) setState((now) => (now.status === 'ready' && standardsProblem(error).retryable ? now : { status: 'error', error }))
    }
  }, [client, loadOverview, orgId])

  useEffect(() => {
    void load()
    return () => {
      reads.current += 1
    }
  }, [load])

  usePeriodicRefresh(() => void load(), ORG_PAGE_REFRESH_MS)

  // a file marked a moment ago is read within a minute: look again until it is
  const reading = state.status === 'ready' && state.value.files.some((f) => f.status === 'reading')
  useEffect(() => {
    if (!reading) return
    const timer = setInterval(() => void load(), READING_POLL_MS)
    return () => clearInterval(timer)
  }, [load, reading])

  const mayManage = state.status === 'ready' && state.value.mayManage
  useEffect(() => {
    if (!mayManage) return
    let live = true
    loadOrgPeople(client, orgId).then(
      (value) => live && setPeople({ status: 'ready', value }),
      (error) => live && setPeople({ status: 'error', error }),
    )
    return () => {
      live = false
    }
  }, [client, mayManage, orgId])

  const saved = (value: Standards, words: string) => {
    reads.current += 1
    setState({ status: 'ready', value })
    setDialog(null)
    setSaid(words)
    void loadOverview()
  }
  const decided = (words: string) => {
    setDialog(null)
    setSaid(words)
    void load()
  }

  return (
    <SpecsScreen orgSlug={org.slug} title={t('specs.standards.title')} description={t('specs.standards.intro')} data-standards-page="">
      <p className="sr-only" role="status" data-standards-said="">{said}</p>
      {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.standards.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={standardsProblem(state.error)} onRetry={() => void load()} />}
      {state.status === 'ready' && (
        <>
          <StandardsView
            orgSlug={org.slug}
            standards={state.value}
            overview={overview.value}
            overviewProblem={overview.error ? standardsProblem(overview.error) : null}
            busy={false}
            onAdd={() => setDialog({ kind: 'add' })}
            onRule={(rule) => setDialog({ kind: 'rule', rule })}
            onOwner={(file) => setDialog({ kind: 'owner', file })}
            onRemove={(file) => setDialog({ kind: 'remove', file })}
            onDecide={(exception, approve) => setDialog({ kind: 'decide', exception, approve })}
            onWithdraw={(exception) => setDialog({ kind: 'withdraw', exception })}
            onRetryOverview={() => void loadOverview()}
          />
          {state.value.mayManage && (
            <StandardsSettingsForm
              client={client}
              orgId={orgId}
              standards={state.value}
              spentTodayUsd={overview.value ? overview.value.spentTodayUsd : overview.error ? null : undefined}
              isUnpriced={overview.value?.withoutPrice === true}
              onSaved={(value) => saved(value, t('specs.standards.saved'))}
              onChanged={() => void load()}
            />
          )}
          {dialog?.kind === 'add' && <AddStandardsDialog client={client} orgId={orgId} orgSlug={org.slug} marked={state.value.files.map((f) => f.fileId)} onAdded={(value) => saved(value, t('specs.standards.file.added'))} onClose={() => setDialog(null)} />}
          {dialog?.kind === 'rule' && <RuleDialog client={client} orgId={orgId} rule={dialog.rule} allKinds={state.value.kinds} people={people} onSaved={(value) => saved(value, t('specs.standards.saved'))} onClose={() => setDialog(null)} />}
          {dialog?.kind === 'owner' && <OwnerDialog client={client} orgId={orgId} file={dialog.file} people={people} onSaved={(value) => saved(value, t('specs.standards.saved'))} onClose={() => setDialog(null)} />}
          {dialog?.kind === 'remove' && (
            <DeleteForGood
              name="remove-standards"
              row={dialog.file}
              read={async () => (await client.call('specs.standards.get', { params: { orgId } })).files.find((f) => f.id === dialog.file.id) ?? null}
              inside={insideStandardsFile}
              title={t('specs.standards.file.removeTitle', { name: dialog.file.name })}
              description={() => <p>{t('specs.standards.file.removeIntro')}</p>}
              confirmLabel={t('common.remove')}
              busyLabel={t('specs.standards.decide.saving')}
              describe={standardsProblem}
              remove={() => client.call('specs.standards.remove', { params: { orgId, standardId: dialog.file.id } })}
              onDeleted={() => decided(t('specs.standards.file.removed'))}
              onClose={() => setDialog(null)}
            />
          )}
          {dialog?.kind === 'decide' && (
            <DecideExceptionDialog
              client={client}
              orgId={orgId}
              exception={dialog.exception}
              approve={dialog.approve}
              onDone={() => decided(t(dialog.approve ? 'specs.standards.decide.approved' : 'specs.standards.decide.rejected'))}
              onClose={(changed) => {
                setDialog(null)
                if (changed) void load()
              }}
            />
          )}
          {dialog?.kind === 'withdraw' && <WithdrawExceptionDialog client={client} orgId={orgId} exception={dialog.exception} onDone={() => decided(t('specs.standards.withdraw.done'))} onClose={() => setDialog(null)} />}
        </>
      )}
    </SpecsScreen>
  )
}
