/**
 * OLD-1: **What the old system does**, `/o/:orgSlug/specs/:projectKey/old-system` (docs/specs/old-systems.md): an old system in seven steps,
 * from its code to rules that experts trust. A card for each step; the one that is pressed shows its work below. `?system=` names one of
 * several systems, `?step=` the step.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Archive, Bot, Coins, Download, Pencil, Plus, Replace, Trash2 } from 'lucide-react'
import { createIdempotencyKey, type OldSystem, type OldSystemNext, type OldSystemReason, type OldSystemStepName, type OldSystemStepOf, type OldSystemView, type SpecProjectDetail } from '@nexgile/platform-client'
import { isMac } from '@/lib/platform'
import { useWhoCan } from '../components/only-read'
import { unlessGone } from '../specs-errors'
import { formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch, useWayFromHere } from '../../shell/router'
import { useSession } from '../../shell/session'
import { agentShortcutLabel, toggleAgentDrawer, useHasAgent } from '../agent/chat/drawer-state'
import { useWithoutPrice } from '../agent/without-price'
import { EmptyWays } from '../components/EmptyWays'
import { PageBar } from '../components/PageBar'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FILTER_SELECT, SPECS_LINK_WRAP, SPECS_PANEL } from '../components/specs-styles'
import { UnreadOfProject } from '../components/UnreadRepositories'
import { focusControl } from '../first-steps/focus-control'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useSendOf } from '../hooks/use-send'
import { KindBars } from '../old-specs/KindBars'
import { oldSpecsSearch } from '../old-specs/model'
import { PublishStep } from '../old-system-files/PublishStep'
import { WithProject } from '../pages/WithProject'
import { codeForOldSystemPath, featuresPath, forOldSystem, oldSpecsPlanPath, oldSystemPath, ownDocPath, recoveryPath, ruleCheckProgressPath, ruleChecksPath, wordChangesPath } from '../paths'
import { projectAllows, readsRecords } from '../permissions'
import { recoverySearch, usd } from '../recovery/model'
import { RunView } from '../recovery/RunView'
import { SampleWork } from '../rule-samples/SampleWork'
import { runFilters } from '../suggestions/decide-run'
import { NO_REVIEW_FILTERS, withReviewFilters } from '../suggestions/review-model'
import { RunOutcome, useRunDecision } from '../suggestions/RunDecision'
import { undoStackFor } from '../suggestions/undo-stack'
import { CheckStep, useRunQuery, type WordsToAccept } from './CheckStep'
import { CompareStep } from './CompareStep'
import { AutoDialog, SystemDialog } from './dialogs'
import { Fact, Facts } from './Facts'
import { hasRules, oldSystemProblem, oldSystemSearch, pieceFilterSearch, readOldSystemQuery, readPieceFilter, reasonWords, sizeOf, standsAt, stateKey, STEP_KEYS, stepInFocus, stepOf, whoseTurn, type OldSystemQuery } from './model'
import { NextStep } from './NextStep'
import { ReadStep } from './ReadStep'
import { SortStep } from './SortStep'
import { StepCards } from './StepCards'
import { useOldSystem, type ProjectParams } from './useOldSystem'

type Dialog = 'new' | 'edit' | 'auto' | 'delete'

/** What a person presses next for that which waits for them, or the first of what they decide. */
const WAITS_AT: Partial<Record<OldSystemReason, string>> = {
  documents_to_review: '[data-recovery-area-press="create"]',
  pieces_to_decide: '[data-piece-queue] [data-decide]',
  rules_to_decide: '[data-recovery-rule-state="person"]',
  differences_to_decide: '[data-old-difference-state="open"]',
}

/** The rules that were sent to the people who know them: beside a sample, or alone where nobody draws one. */
function SentRules({ step: { numbers, reason }, mayEdit, seesProgress, at }: { step: OldSystemStepOf<'experts'>; mayEdit: boolean; seesProgress: boolean; at: { orgSlug: string; key: string } }) {
  const { t } = useTranslation()
  if (!numbers) return null
  return (
    <div className="flex min-w-0 flex-col gap-4" data-old-sent="">
      {numbers.asked > 0 && <Facts>
        <Fact name="asked" label={t('specs.oldSystem.experts.asked')}>{formatNumber(numbers.asked)}</Fact>
        <Fact name="confirmed" label={t('specs.oldSystem.experts.confirmed')}>{formatNumber(numbers.confirmed)}</Fact>
        <Fact name="waiting" label={t('specs.oldSystem.experts.waiting')}>{formatNumber(numbers.waiting)}</Fact>
        <Fact name="toRead" label={t('specs.oldSystem.experts.toRead')}>{formatNumber(numbers.toRead)}</Fact>
      </Facts>}
      {reason !== 'switched_off' && (
        <>
          {mayEdit && <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.oldSystem.experts.how')}</p>}
          <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-2 text-label-sm">
            {seesProgress && <ShellLink href={ruleCheckProgressPath(at.orgSlug, at.key)} className={SPECS_LINK_WRAP} data-old-step-more="">{t('specs.oldSystem.experts.progress')}</ShellLink>}
            <ShellLink href={ruleChecksPath(at.orgSlug, at.key)} className={SPECS_LINK_WRAP} data-old-step-mine="">{t('specs.oldSystem.experts.mine')}</ShellLink>
          </div>
        </>
      )}
    </div>
  )
}

function ExpertsStep({ org, project, client, params, system, seq, onChanged }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; params: ProjectParams; system: OldSystem; seq: number; onChanged(): void }) {
  const { t } = useTranslation()
  const sent = <SentRules step={stepOf(system, 'experts')} mayEdit={projectAllows(project, 'document.edit')} seesProgress={readsRecords(project)} at={{ orgSlug: org.slug, key: project.key }} />
  const compared = stepOf(system, 'compare').numbers
  const plan = compared?.planId ? oldSpecsPlanPath(org.slug, project.key, compared.planId) : null
  return (
    <SampleWork
      {...{ org, project, client, params, seq, onChanged }}
      systemId={system.id}
      beside={plan !== null && compared!.compared > 0 ? <KindBars kinds={compared!.kinds} same={compared!.same} hrefOf={(kind, state) => `${plan}${oldSpecsSearch({ show: 'differs', kind, state }, forOldSystem(system.id))}`} /> : null}
      below={
        <section className="flex min-w-0 flex-col gap-3 border-t border-border pt-4">
          <h3 className="text-label-lg font-semibold">{t('specs.oldSystem.experts.sent')}</h3>
          {sent}
        </section>
      }
      otherwise={sent}
    />
  )
}

/** What the run wrote in a new document: the review bar there goes on to the next one of the run that has some, and back here after the last. */
const acceptPath = (orgSlug: string, key: string, systemId: string, runId: string | null, doc: { kind: string; name: string }) => `${ownDocPath(orgSlug, key, doc)}${withReviewFilters(forOldSystem(systemId), runId ? runFilters(runId) : { ...NO_REVIEW_FILTERS, source: 'agent' })}`

/** Accepts the text of all documents of the run at once. */
interface AcceptAll {
  isBusy: boolean
  onPress(): Promise<void>
}

function WriteStep({ org, project, client, systemId, numbers, seq, starting, acceptAll, onStarting, onChanged }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; systemId: string; numbers: OldSystemStepOf<'write'>['numbers']; seq: number; starting: string | null; acceptAll: AcceptAll | null; onStarting(id: string | null): void; onChanged(): void }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const { query, onQuery } = useRunQuery()
  if (!numbers) return null
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Facts>
        {numbers.rulesWaiting > 0
          ? <Fact name="rules" label={t('specs.oldSystem.write.rulesAccepted')}>{t('specs.oldSystem.of', { part: formatNumber(numbers.rules), all: formatNumber(numbers.rules + numbers.rulesWaiting) })}</Fact>
          : <Fact name="rules" label={t('specs.oldSystem.write.rules')}>{formatNumber(numbers.rules)}</Fact>}
        <Fact name="features" label={t('specs.oldSystem.write.features')}>{formatNumber(numbers.features)}</Fact>
        {numbers.areas.all > 0 && <Fact name="areas" label={t('specs.oldSystem.write.areas')}>{t('specs.oldSystem.of', { part: formatNumber(numbers.areas.done), all: formatNumber(numbers.areas.all) })}</Fact>}
        {numbers.toReview > 0 && <Fact name="toReview" label={t('specs.oldSystem.write.toReview')}>{formatNumber(numbers.toReview)}</Fact>}
        {numbers.toAccept > 0 && <Fact name="toAccept" label={t('specs.oldSystem.write.toAccept')}>{formatNumber(numbers.toAccept)}</Fact>}
      </Facts>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-label-sm">
        {numbers.firstToAccept && <ShellLink href={acceptPath(org.slug, project.key, systemId, numbers.runId, numbers.firstToAccept)} className={SPECS_LINK_WRAP} data-old-step-accept="">{t('specs.oldSystem.next.accept')}</ShellLink>}
        {numbers.firstToAccept && acceptAll && <SecondaryButton onClick={() => void acceptAll.onPress()} disabled={acceptAll.isBusy} aria-busy={acceptAll.isBusy || undefined} data-old-step-accept-all="">{t('specs.suggestions.dock.acceptAll')}</SecondaryButton>}
        <ShellLink href={featuresPath(org.slug, project.key)} className={SPECS_LINK_WRAP}>{t('specs.oldSystem.write.more')}</ShellLink>
        <ShellLink href={recoveryPath(org.slug, project.key, numbers.runId ?? undefined)} className={SPECS_LINK_WRAP} data-old-step-more="">{t('specs.oldSystem.write.runs')}</ShellLink>
      </div>
      {numbers.runId && session && <RunView key={numbers.runId} org={org} project={project} client={client} runId={numbers.runId} userId={session.user.id} seq={seq} query={query} isStarting={starting === numbers.runId} onStarted={() => onStarting(null)} onQuery={onQuery} onChanged={onChanged} />}
    </div>
  )
}

/** The first visit: what the page is for, and one button. `takesUploads`: the code of an old system that is in no Git repository comes as files. */
export function FirstSystem({ view, project, orgSlug, takesUploads = false, onAdd }: { view: Pick<OldSystemView, 'free' | 'allowed'>; project: SpecProjectDetail; orgSlug: string; takesUploads?: boolean; onAdd(): void }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const words = { icon: Archive, heading: t('specs.oldSystem.first.title'), sentence: t('specs.oldSystem.first.text') }
  if (!view.allowed.includes('create')) return <EmptyWays {...words}><p className="text-center text-label-sm text-foreground/70" data-old-first="reader">{who('specs.oldSystem.first.reader')}</p></EmptyWays>
  if (view.free.length > 0) return <EmptyWays {...words} main={{ label: t('specs.oldSystem.first.button'), onPress: onAdd }} />
  if (projectAllows(project, 'repositories.manage') || projectAllows(project, 'project.manage')) {
    const href = codeForOldSystemPath(orgSlug, project.key)
    const upload = () => {
      navigateShell(href)
      focusControl(['[data-uploads] > [data-upload-code] [data-upload-open]'], href)
    }
    return <EmptyWays {...words} main={{ label: t('specs.oldSystem.first.connect'), href }} {...(takesUploads && { others: [{ label: t('specs.oldSystem.first.upload'), onPress: upload }] })} />
  }
  return <EmptyWays {...words}><p className="text-center text-label-sm text-foreground/70" data-old-first="no-repository">{who('specs.oldSystem.first.noRepository')}</p></EmptyWays>
}

function OldSystemHome({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const hasAgent = useHasAgent()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const userId = useSession().session?.user.id
  const takesUploads = useFlag('specs.code_uploads', org.orgId)
  const id = useId()
  const heading = usePageHeadingFocus()
  const search = useShellSearch()
  const query = useMemo(() => readOldSystemQuery(search), [search])
  const filter = readPieceFilter(search)
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const { view, isOther, problem, seq, readAgain, show, leave } = useOldSystem(client, params, query.system)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const isUnpriced = useWithoutPrice(project.id)
  /** The sorting or the comparison for which the page asks what it may cost. */
  const [starting, setStarting] = useState<string | null>(null)
  /** What came of the last "Accept all", of the text that a run wrote or of new words for rules. */
  const [accepted, setAccepted] = useState<{ systemId: string | undefined; runId: string | null; isOfRules: boolean; words: string[]; at: number | null } | null>(null)
  const system = isOther ? null : (view?.system ?? null)
  const { busy, problem: refused, send } = useSendOf(oldSystemProblem, readAgain)

  const path = oldSystemPath(org.slug, project.key)
  const leadOn = useWayFromHere()
  const go = useCallback((next: Partial<OldSystemQuery>) => leadOn(`${path}${oldSystemSearch({ ...readOldSystemQuery(window.location.search), ...next }, window.location.search)}`, { replace: true }), [path, leadOn])
  // decided once for each system: a step that ends does not take the page away from who reads it
  const [first, setFirst] = useState<{ of: string; step: OldSystemStepName } | null>(null)
  if (system && first?.of !== system.id) setFirst({ of: system.id, step: stepInFocus(system) })
  const steps = system?.steps ?? []
  const open = steps.find((s) => s.step === query.step)?.step ?? (system && first?.of === system.id ? first.step : 'read')
  const panel = useRef<HTMLHeadingElement>(null)
  const toPanel = useRef(false)
  useEffect(() => {
    if (!toPanel.current) return
    toPanel.current = false
    panel.current?.focus()
    panel.current?.scrollIntoView({ block: 'nearest' })
  }, [open])
  /** Shows a step and goes there: what was pressed stands above it. */
  const showStep = (step: OldSystemStepName) => {
    toPanel.current = step !== open
    if (step === open) panel.current?.focus()
    else go({ step })
  }
  /** Goes to the very thing that waits, also when its step is open already: a press after which nothing changes says nothing. */
  const showWaiting = (step: OldSystemStepName) => {
    const reason = system ? stepOf(system, step).reason : null
    showStep(step)
    if (reason === 'documents_to_review') navigateShell(`${path}${recoverySearch({ show: 'review' }, oldSystemSearch({ system: query.system, step }, window.location.search))}`, { replace: true })
    const at = reason ? WAITS_AT[reason] : undefined
    // a step that opens gives its heading the focus itself, and its list comes later
    focusControl([...(at ? [at] : []), ...(at && step !== open ? [] : ['[data-old-step-work] h2'])], path)
  }

  const allows = (action: OldSystemView['allowed'][number]) => view?.allowed.includes(action) ?? false
  const onSaved = (next: OldSystemView) => {
    setDialog(null)
    show(next, next.system?.id ?? null)
    if (next.system && next.system.id !== query.system) go({ system: next.system.id, step: query.system ? null : query.step })
  }
  const onGo = async (next: OldSystemNext) => {
    if (next.action !== 'plan') {
      showStep(next.step)
      setStarting(next.id)
      return
    }
    await send(async () => {
      const options = { idempotencyKey: createIdempotencyKey() }
      if (next.step === 'sort') await client.call('specs.codeSorts.create', { params, body: { repositoryIds: next.repositoryIds } }, options)
      else setStarting((await client.call('specs.recovery.create', { params, body: next.step === 'check' ? { kind: 'check' } : { repositoryIds: next.repositoryIds } }, options)).id)
      readAgain()
      showStep(next.step === 'sort' ? 'read' : next.step)
    })
  }

  const at = system && standsAt(system, allows('start'), userId)
  const noRules = system === null || !hasRules(system)
  const words = system && allows('change') && { id: 'words', label: t('specs.wordChanges.title'), icon: Replace, href: wordChangesPath(org.slug, project.key), notNow: noRules ? t('specs.wordChanges.notNow') : undefined, data: { 'data-old-words': '' } }
  const publish = system && { id: 'publish', label: t('specs.oldSystemFiles.form.save'), icon: Download, primary: true, notNow: noRules ? t('specs.oldSystem.publish.notNow') : undefined, data: { 'data-old-publish': '' }, onSelect: () => showStep('publish') }
  const step = system && stepOf(system, open)
  const why = step && reasonWords(step, userId)
  const { firstToAccept: toAccept = null, runId = null } = (system && stepOf(system, 'write').numbers) || {}
  // what the run wrote is accepted one by one with the bar of its documents, or all at once from here
  const undo = undoStackFor(userId ?? null)
  const mayDecide = projectAllows(project, 'suggestion.decide')
  const decisionOf = (runId: string | null, isOfRules: boolean) => ({ client, orgId: org.orgId, projectId: project.id, runId: mayDecide ? runId : null, place: { orgSlug: org.slug, projectKey: project.key }, isOfRules, stack: undo, onDone: (words: string[], at: number | null) => {
    setAccepted({ systemId: system?.id, runId, isOfRules, words, at })
    readAgain()
  } })
  const ofRun = useRunDecision(decisionOf(runId, false))
  const acceptAll: AcceptAll | null = toAccept && mayDecide ? { isBusy: ofRun.isReading, onPress: () => ofRun.ask('accept') } : null
  // the new words of one run after the other: the bar of the documents goes through those of a run too
  const newWords = (system && stepOf(system, 'check').numbers?.rules?.toAcceptIn[0]) || null
  const ofWords = useRunDecision(decisionOf(newWords?.runId ?? null, true))
  const acceptWords: WordsToAccept | null = system && newWords && mayDecide ? { href: acceptPath(org.slug, project.key, system.id, newWords.runId, { kind: 'feature', name: newWords.feature }), all: { isBusy: ofWords.isReading, onPress: () => ofWords.ask('accept') } } : null
  const accept: WordsToAccept | null = system === null ? null : toAccept ? { href: acceptPath(org.slug, project.key, system.id, runId, toAccept), all: acceptAll } : acceptWords
  const size = system && sizeOf(system, t, { locale, list: (names) => formatList(names, { locale }) })
  return (
    <ProjectFrame
      orgSlug={org.slug}
      project={project}
      current="recovery"
      title={t('specs.oldSystem.title')}
      bar={
        <PageBar
          title={t('specs.oldSystem.title')}
          headingRef={heading}
          state={at && { label: at.step ? t('specs.oldSystem.standsAt', { step: t(STEP_KEYS[at.step]), state: t(at.state) }) : t(at.state), tone: at.tone }}
          fact={system && system.spentUsd !== null && system.spentUsd > 0 ? t('specs.oldSystem.spent', { spent: usd(system.spentUsd) }) : null}
          actions={[words, publish]}
          menu={[
            { id: 'agent', entries: [hasAgent && { id: 'agent', label: t('specs.agent.drawer.button'), icon: Bot, shortcut: agentShortcutLabel(isMac), data: { 'data-agent-drawer-toggle': '' }, onSelect: (from) => toggleAgentDrawer({ from }) }] },
            {
              id: 'system',
              label: t('specs.oldSystem.one'),
              entries: [
                system && allows('budget') && { id: 'auto', label: t('specs.oldSystem.auto.button'), icon: Coins, checked: system.auto !== null && system.auto.error === null, onSelect: () => setDialog('auto') },
                system && allows('change') && { id: 'edit', label: t('specs.oldSystem.edit.button'), icon: Pencil, onSelect: () => setDialog('edit') },
                system && allows('create') && { id: 'new', label: t('specs.oldSystem.new.button'), icon: Plus, notNow: view!.free.length === 0 ? t('specs.oldSystem.new.notNow') : undefined, onSelect: () => setDialog('new') },
                system && allows('delete') && { id: 'delete', label: t('specs.oldSystem.delete.button'), icon: Trash2, danger: true, onSelect: () => setDialog('delete') },
              ],
            },
          ]}
        />
      }
    >
      {!view && !problem && <SkeletonRows rows={6} label={t('specs.oldSystem.loading')} />}
      {problem?.isGone && query.system !== null ? (
        <div className="flex flex-col items-start gap-2" data-old-system-gone="">
          <p className="text-label">{t('specs.oldSystem.error.gone')}</p>
          <SecondaryButton onClick={() => go({ system: null, step: null })}>{t('specs.oldSystem.toFirst')}</SecondaryButton>
        </div>
      ) : (
        <>
          {problem && <SpecsProblemNotice problem={problem} onRetry={readAgain} />}
          {view && <UnreadOfProject client={client} org={org} project={project}>{t('specs.oldSystem.unread')}</UnreadOfProject>}
          {view && !isOther && !system && <FirstSystem view={view} project={project} orgSlug={org.slug} takesUploads={takesUploads} onAdd={() => setDialog('new')} />}
          {view && (system || isOther) && (
            <div className="flex min-w-0 flex-col gap-4" data-old-system={system?.id ?? ''} aria-busy={isOther || undefined}>
              <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-foreground/70">
                {view.systems.length > 1 ? (
                  <label className="flex min-w-0 items-center gap-2">
                    {t('specs.oldSystem.one')}:
                    <select className={`${SPECS_FILTER_SELECT} min-w-0 max-w-64 truncate text-foreground`} value={query.system ?? view.systems[0]!.id} onChange={(event) => go({ system: event.target.value, step: null })} data-old-system-switch="">
                      {view.systems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </label>
                ) : (
                  <span className="min-w-0 wrap-anywhere">{t('specs.oldSystem.one')}: <bdi className="text-foreground" data-old-system-name="">{system?.name}</bdi></span>
                )}
                {size && <span className="min-w-0 wrap-anywhere" data-old-system-size="">{size}</span>}
              </p>
              {isOther && <SkeletonRows rows={5} label={t('specs.oldSystem.loading')} />}
              {system && step && (
                <>
                  {!project.switchedOff && <NextStep system={system} isUnpriced={isUnpriced} mayStart={allows('start')} mayBudget={allows('budget')} userId={userId} acceptHref={accept?.href ?? null} onAcceptAll={accept?.all?.onPress} onGo={onGo} onShow={showWaiting} onAuto={() => setDialog('auto')} />}
                  {accepted && accepted.systemId === system.id && (accepted.isOfRules || accepted.runId === runId) && <RunOutcome words={accepted.words} at={accepted.at} client={client} stack={undo} runId={accepted.runId} onUndone={(words) => {
                    setAccepted({ ...accepted, words })
                    readAgain()
                  }} onClose={() => setAccepted(null)} />}
                  <SpecsProblemNotice problem={refused} />
                  <StepCards steps={steps} open={open} panelId={`${id}-step`} mayAct={allows('start')} userId={userId} onOpen={(next) => go({ step: next })} />
                  <section id={`${id}-step`} aria-labelledby={`${id}-title`} aria-busy={busy || undefined} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} data-old-step-work={open}>
                    <div className="flex min-w-0 flex-col gap-1">
                      <h2 ref={panel} id={`${id}-title`} tabIndex={-1} className="text-label-lg font-semibold outline-none">
                        {t(STEP_KEYS[open])} <span className="text-label-sm font-normal text-foreground/70">{t(stateKey(step.state, allows('start') && !whoseTurn(step, userId)))}</span>
                      </h2>
                      {why && <p className="max-w-3xl text-label-sm wrap-anywhere" data-old-reason={step.reason ?? step.state}>{t(why.key, why.values)}</p>}
                    </div>
                    <StepWork key={`${system.id} ${open}`} {...{ org, project, client, params, system, view, open, seq, filter, starting, busy }} mayChange={allows('change')} acceptAll={acceptAll} acceptWords={acceptWords} onStarting={setStarting} onSaved={onSaved} onChanged={readAgain} />
                  </section>
                </>
              )}
            </div>
          )}
        </>
      )}
      {dialog === 'new' && view && <SystemDialog client={client} params={params} system={null} free={view.free} name={view.systems.length === 0 ? project.name : ''} onClose={() => setDialog(null)} onStale={readAgain} onSaved={onSaved} />}
      {dialog === 'edit' && view && system && <SystemDialog client={client} params={params} system={system} free={view.free} name={system.name} onClose={() => setDialog(null)} onStale={readAgain} onSaved={onSaved} />}
      {dialog === 'auto' && system && <AutoDialog client={client} params={params} system={system} onClose={() => setDialog(null)} onStale={readAgain} onSaved={onSaved} />}
      {ofRun.dialog}
      {ofWords.dialog}
      {dialog === 'delete' && system && (
        <ConfirmDialog
          name="old-system-delete"
          title={t('specs.oldSystem.delete.title', { name: system.name })}
          description={t('specs.oldSystem.delete.text')}
          confirmLabel={t('specs.oldSystem.delete.save')}
          busyLabel={t('specs.oldSystem.delete.busy')}
          danger
          describe={oldSystemProblem}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await leave(async () => void (await unlessGone(client.call('specs.oldSystem.delete', { params: { ...params, systemId: system.id } }))))
            setDialog(null)
            if (query.system) go({ system: null, step: null })
            else readAgain()
          }}
        />
      )}
    </ProjectFrame>
  )
}

function StepWork({ org, project, client, params, system, view, open, seq, filter, starting, mayChange, acceptAll, acceptWords, onStarting, onSaved, onChanged }: {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  params: { orgId: string; projectId: string }
  system: OldSystem
  view: OldSystemView
  open: OldSystemStepName
  seq: number
  filter: ReturnType<typeof readPieceFilter>
  starting: string | null
  mayChange: boolean
  acceptAll: AcceptAll | null
  acceptWords: WordsToAccept | null
  onStarting(id: string | null): void
  onSaved(view: OldSystemView): void
  onChanged(): void
}) {
  const { t } = useTranslation()
  switch (open) {
    case 'read':
      return <ReadStep client={client} params={params} system={system} seq={seq} />
    case 'sort': {
      const { numbers } = stepOf(system, 'sort')
      if (!numbers || numbers.sortIds.length === 0) return <p className="text-label-sm text-foreground/70">{t('specs.oldSystem.sort.how')}</p>
      const onFilter = (next: typeof filter) => navigateShell(`${window.location.pathname}${pieceFilterSearch(next, window.location.search)}`, { replace: true })
      return <SortStep client={client} params={params} system={system} sortIds={numbers.sortIds} seq={seq} filter={filter} onFilter={onFilter} starting={starting} offered={system.next?.id ?? null} onStarting={onStarting} onChanged={onChanged} />
    }
    case 'write':
      return <WriteStep org={org} project={project} client={client} systemId={system.id} numbers={stepOf(system, 'write').numbers} seq={seq} starting={starting} acceptAll={acceptAll} onStarting={onStarting} onChanged={onChanged} />
    case 'check': {
      // the list of a run that writes stands on its step
      const at = oldSystemPath(org.slug, project.key)
      const list = stepOf(system, 'write').numbers?.runId ? { href: `${at}${recoverySearch({ rules: 'all' }, oldSystemSearch({ system: system.id, step: 'write' }))}`, onOpen: () => focusControl(['[data-recovery-rules] h2'], at) } : null
      return <CheckStep org={org} project={project} client={client} numbers={stepOf(system, 'check').numbers} list={list} accept={acceptWords} seq={seq} starting={starting} onStarting={onStarting} onChanged={onChanged} />
    }
    case 'compare':
      return <CompareStep client={client} params={params} project={project} orgSlug={org.slug} system={system} handbooks={view.handbooks} mayChange={mayChange} seq={seq} starting={starting} offered={system.next?.id ?? null} onStarting={onStarting} onSaved={onSaved} onChanged={onChanged} />
    case 'experts':
      return <ExpertsStep {...{ org, project, client, params, system, seq, onChanged }} />
    case 'publish':
      return <PublishStep {...{ org, project, client, params, seq, onChanged }} systemId={system.id} checkHref={`${oldSystemPath(org.slug, project.key)}${oldSystemSearch({ system: system.id, step: 'check' })}`} />
  }
}

export default function OldSystemPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <OldSystemHome key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
