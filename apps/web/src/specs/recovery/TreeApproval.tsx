/**
 * WHL-2: the whole product on one page before any of it is written (docs/specs/recovery-runs.md#the-tree-of-the-product): what was read, the
 * features with their parts, what is left out and why, where the sources differ, what it will be and cost, and one press that writes
 * everything, or a part of it first.
 *
 * The tree is changed by hand or in words, by whoever may edit the documents, also by two people at the same time (product-tree-store.ts).
 * It belongs to the run, so it is there tomorrow and for everybody else. `isReading`: the tree of a run that writes it already or did.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Lightbulb, ListPlus, LoaderCircle, NotebookText, Pencil, Send, Undo2 } from 'lucide-react'
import { RECOVERY_TREE_LIMITS, type AutomationOfferId, type RecoveryFeature, type RecoveryRun, type RecoveryTree, type RecoveryTreeAsk, type RecoveryTreeFeatureChange, type SpecProjectDetail } from '@nexgile/platform-client'
import { familiesWithin, isWrittenAlready } from '@nexgile/spec-model/product-tree'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatList, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useJobInLine } from '../../cloud/line/JobInLine'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useKeptOpen } from '../../shell/kept-place'
import { guardLeaving } from '../../shell/router'
import { useUnsentText } from '../../studio/unsent'
import { useWithoutPrice } from '../agent/without-price'
import { FirstWeek, switchOnFirstWeek, useFirstWeek, type FirstWeekAnswer } from '../automations/FirstWeek'
import { LeaveDialog } from '../components/LeaveDialog'
import { useWhoCan } from '../components/only-read'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { openSheet, useSheet } from '../components/sheet-address'
import { SPECS_FIELD, SPECS_LINK_ACTION } from '../components/specs-styles'
import { refusalText } from '../features/FeatureTree'
import { useSendOf } from '../hooks/use-send'
import { useRequestKey } from '../hooks/useRequestKey'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { PriceByWord } from '../model-words/model-words'
import { useModelWords } from '../model-words/use-model-words'
import { knowledgePath } from '../paths'
import type { RunParams } from './dialogs'
import { useAmountFault } from './dialogs'
import { amountOf } from './model'
import { arrowMove, builtCount, builtOf, budgetEnough, budgetFirst, countKnown, differencesOf, doneWords, dropOn, ideasOf, isUnsent, isWaiting, leftKey, leftName, leftOutOf, localProblem, middleOf, money, newOf, oddProducts, planOf, refusedBefore, releasesOf, tickable, ticked, ticks, treeProblem, treeRows, treeSize, wantedWords, type BuiltState, type Chosen, type DropZone, type ModelChoice } from './product-tree'
import { ProductTreeStore, type Stuck } from './product-tree-store'
import { HowItWorks, ToDo, TREE_CARD, useWillWords, WhatItWillBe, WhatNobodyWrote, WhatWasRead, WhereTheyDiffer } from './ProductTreeCards'
import { TreeDialog, type TreeAsk } from './ProductTreeDialogs'
import { ProductTreeRows, type FeatureAct } from './ProductTreeRows'
import { FEATURE_SHEET, featureSheet, FeatureSheet } from './ProductTreeSheet'
import { SomethingOdd } from './SomethingOdd'
import { TreeQuestions } from './TreeQuestions'

/** How often the tree is read again while the agent changes it, and otherwise. */
const ASKED_REFRESH_MS = 3_000
const RESTING_REFRESH_MS = 60_000
const NOBODY: ReadonlySet<string> = new Set()
const NO_PAGES: ReadonlyMap<string, BuiltState> = new Map()

export interface TreeApprovalProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  params: RunParams
  run: Pick<RecoveryRun, 'state' | 'pause' | 'treeVersion' | 'enabled' | 'pages'>
  userId: string
  /** Counts what happened in the project. */
  seq: number
  /** The tree is not asked about any more: it only shows what was approved. */
  isReading?: boolean
  /** The run after the approval, and what came of the automations that were ticked with it (SWI-1). */
  onApproved?(run: RecoveryRun, firstWeek: readonly FirstWeekAnswer[]): void
  /** Reads the run again, for somebody whose press got no answer. */
  onReadRun?(): Promise<void>
  /** The button that discards the run, for who may. */
  onDiscard?: (() => void) | null
}

export function TreeApproval({ org, project, client, params, run, userId, seq, isReading = false, onApproved, onReadRun, onDiscard = null }: TreeApprovalProps) {
  const { t } = useTranslation()
  const { orgId, projectId, runId } = params
  const store = useMemo(() => {
    const at = { params: { orgId, projectId, runId } }
    return new ProductTreeStore({
      read: () => client.call('specs.recovery.tree.get', at),
      change: (changes, idempotencyKey) => client.call('specs.recovery.tree.change', { ...at, body: { changes } }, { idempotencyKey }),
      undo: (version) => client.call('specs.recovery.tree.undo', { ...at, body: { version } }),
      ask: (text, idempotencyKey) => client.call('specs.recovery.tree.ask', { ...at, body: { text } }, { idempotencyKey }),
      answer: (answer) => client.call('specs.recovery.tree.answer', { ...at, body: answer }),
    })
  }, [client, orgId, projectId, runId])
  const { tree, features, isSaving, stuck, problem } = useSyncExternalStore(store.subscribe, store.get, store.get)
  const readAgain = useCallback(() => void store.read(), [store])
  // what happens in the project, and a tree that another tab or the agent changed
  useEffect(readAgain, [readAgain, seq, run.treeVersion])
  const isAsked = tree?.ask?.state === 'working'
  usePeriodicRefresh(readAgain, isAsked ? ASKED_REFRESH_MS : RESTING_REFRESH_MS)

  if (!tree) return problem ? <SpecsProblemNotice problem={problem} onRetry={readAgain} /> : <SkeletonRows rows={6} label={t('specs.recovery.tree.loading')} />
  const shared = { org, project, client, params, tree, features, store }
  if (isReading) return (
    <div className="flex min-w-0 flex-col gap-3">
      {tree.questions && <TreeQuestions questions={tree.questions} mayAnswer={false} isAsked={false} onAnswer={(answer) => store.answerQuestion(answer)} onRead={readAgain} isSettled />}
      <TreeCard {...shared} isReading />
    </div>
  )
  return <Asked {...shared} run={run} userId={userId} isSaving={isSaving} stuck={stuck} problem={problem} onApproved={onApproved} onReadRun={onReadRun} onDiscard={onDiscard} />
}

interface TreeProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  params: RunParams
  tree: RecoveryTree
  features: readonly RecoveryFeature[]
  store: ProductTreeStore
}

/** What the page says over the tree: what was done, or why not. */
interface Said {
  text: string
  isRefused: boolean
}

function Asked({ org, project, client, params, tree, features, store, run, userId, isSaving, stuck, problem, onApproved, onReadRun, onDiscard }: TreeProps & Pick<TreeApprovalProps, 'run' | 'userId' | 'onApproved' | 'onReadRun' | 'onDiscard'> & { isSaving: boolean; stuck: Stuck | null; problem: ReturnType<typeof treeProblem> | null }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  const may = (action: RecoveryTree['allowed'][number]) => tree.allowed.includes(action)
  const mayApprove = tree.allowed.includes('approve') || (may('change') && features.length > 0)
  const isRest = run.state === 'paused'
  const words = useModelWords(client, org.orgId, project.id, 'agent')
  const isUnpriced = useWithoutPrice(project.id)
  const [model, setModel] = useState<ModelChoice | null>(null)
  const [weaker, setWeaker] = useState<boolean | null>(null)
  const [chosen, setChosen] = useState<Chosen | null>(null)
  const [isChanging, setChanging] = useState(false)
  const [typed, setTyped] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const willWords = useWillWords()
  const amountFault = useAmountFault()
  const readAgain = useCallback(() => void store.read(), [store])
  const approval = useSendOf(treeProblem, readAgain)
  const [isOther, setOther] = useState(false)
  // SWI-1: with the run, what keeps its documents true from then on
  const firstWeek = useFirstWeek(client, org.orgId, project.id, may('approve') && !isRest)
  const [automations, setAutomations] = useState<ReadonlySet<AutomationOfferId>>(new Set())

  const waiting = useMemo(() => features.filter(isWaiting), [features])
  // WHL-7: every feature has a page already. The pages of the system's design may still be to write
  const kept = waiting.filter((f) => f.documentId !== null).length
  const hasPages = waiting.length > 0 && kept === waiting.length
  const designs = run.pages?.waiting ?? 0
  // #2420: what is new since those pages were written is laid beside them, which is work of the agent
  const compares = hasPages ? (tree.toCompare ?? 0) : 0
  const writesNothing = hasPages && designs === 0 && !isRest
  const isFree = writesNothing && compares === 0
  const word = model ?? tree.model
  const whole = useMemo(() => planOf(tree, features, null, word, null).estimate, [tree, features, word])
  const amountTyped = typed ?? String(budgetFirst(tree, whole))
  const setsBudget = may('budget') && !isFree
  const budget = setsBudget ? amountOf(amountTyped) : tree.budgetUsd
  const fault = setsBudget ? (amountFault(amountTyped, tree.spentUsd) ?? (budget !== null && budget <= tree.spentUsd ? t('specs.recovery.budget.belowSpent', { spent: money(tree.spentUsd) }) : null)) : null
  // what stands in the tree by now, of what somebody ticked
  const picked = useMemo(() => {
    if (chosen === null) return null
    const open = tickable(features)
    return new Set([...chosen].filter((one) => open.has(one)))
  }, [chosen, features])
  const plan = useMemo(() => planOf(tree, features, picked, word, fault === null ? budget : null), [tree, features, picked, word, budget, fault])
  // TIM-2: the middle of what it may cost, by each word
  const prices = useMemo((): PriceByWord => {
    const of = (by: ModelChoice) => (isUnpriced ? null : middleOf(planOf(tree, features, picked, by, null).estimate))
    return { recommended: of('recommended'), strong: of('strong'), quick: of('quick') }
  }, [tree, features, picked, isUnpriced])
  const pages = plan.estimate.pages
  const found = useMemo(() => differencesOf(features), [features])
  const known = useMemo(() => countKnown(features), [features])

  const whyNot = (() => {
    if (!run.enabled) return t('specs.recovery.off')
    if (waiting.length === 0) return t(features.some((f) => f.approvedAt !== null) ? 'specs.recovery.tree.not.allApproved' : 'specs.recovery.tree.not.allLeftOut')
    if (picked !== null && pages === 0) return t('specs.recovery.tree.not.noneChosen')
    if (tree.ask?.state === 'working') return t('specs.recovery.tree.refused.asked')
    if (!isFree && !setsBudget && tree.budgetUsd === null) return tree.approvers.length > 0 ? t('specs.recovery.tree.not.noBudget', { count: tree.approvers.length, people: formatList(tree.approvers, { type: 'disjunction' }) }) : who('specs.recovery.now.waitsForBudget')
    if (stuck?.is === 'unsent') return t('specs.recovery.tree.not.unsent')
    return null
  })()

  const approve = () => {
    if (whyNot !== null) return
    if (fault !== null) return void document.getElementById(`${id}-amount`)?.focus()
    setOther(false)
    void approval.send(async () => {
      const settled = await store.settled()
      if (!settled) return
      if (!settled.isAsSeen) {
        // somebody changed it between the last look and the press: nobody approves what they did not see
        store.seen()
        return setOther(true)
      }
      try {
        const body = { version: settled.tree.version, ...(isFree ? {} : { model: word }), ...(weaker === null ? {} : { mayBeWeaker: weaker }), ...(picked === null ? {} : { only: [...picked] }), ...(setsBudget && budget !== null ? { budgetUsd: budget } : {}) }
        const started = await client.call('specs.recovery.tree.approve', { params, body })
        // the run is what was approved: it has started, whatever comes of the ticks
        onApproved?.(started, automations.size > 0 ? await switchOnFirstWeek(client, params, automations) : [])
      } catch (error) {
        // the answer can be lost after the run began: then the page goes on with it
        await onReadRun?.()
        throw error
      }
    })
  }

  // what did not arrive is only in this page
  const [leave, setLeave] = useState<{ go(): void } | null>(null)
  const hasUnsent = stuck?.is === 'unsent' || isSaving
  useEffect(() => (hasUnsent ? guardLeaving((go) => setLeave({ go })) : undefined), [hasUnsent])
  // a button that goes with what it did leaves the person where it goes on: at the tree to choose in it, afterwards at the heading
  const isChoosing = chosen !== null
  useEffect(() => {
    if (!isFocusLost()) return
    if (isChoosing) document.getElementById(`${id}-tree`)?.focus()
    else heading.current?.focus({ preventScroll: true })
  }, [isChoosing, id])
  // on a phone the button stands far below what the page says about it
  const answer = useRef<HTMLDivElement>(null)
  const hasAnswer = approval.problem !== null || isOther
  useEffect(() => {
    if (hasAnswer) answer.current?.scrollIntoView({ block: 'nearest' })
  }, [hasAnswer])

  const readers = tree.approvers.length > 0 ? who('specs.recovery.tree.readers', { count: tree.approvers.length, people: formatList(tree.approvers, { type: 'disjunction' }) }) : who('specs.recovery.tree.reader')
  const within = plan.within
  const enough = budgetEnough(tree.spentUsd, plan.estimate)
  const canPart = may('approve') && waiting.length > 1 && !hasPages
  /**
   * On a narrow page it stands also under the numbers, which come after the whole tree there. It keeps its words, and so its size, while it
   * waits: the second press of somebody who presses twice must not land on the button beside it.
   */
  const approveButton = (where: 'above' | 'below') => (
    <PrimaryButton className={`gap-2 ${whyNot !== null ? 'cursor-not-allowed opacity-50' : ''}`} aria-disabled={whyNot !== null || approval.busy ? true : undefined} aria-describedby={whyNot !== null ? `${id}-not` : hasPages ? `${id}-pages` : `${id}-will`} onClick={approve} data-tree-approve={where === 'above' ? (picked === null ? 'all' : pages) : undefined} data-tree-approve-below={where === 'below' ? '' : undefined}>
      {approval.busy ? <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" /> : <Check aria-hidden="true" className="size-4 shrink-0" />}
      {picked !== null ? t('specs.recovery.tree.approvePart', { count: pages, number: formatNumber(pages) }) : isFree ? t('specs.recovery.tree.built.finish') : writesNothing ? t('specs.recovery.tree.built.compare') : t(isRest ? 'specs.recovery.tree.approveRest' : 'specs.recovery.tree.approve')}
    </PrimaryButton>
  )
  return (
    <div className="@container flex min-w-0 flex-col gap-4" data-tree-approval={run.state} data-tree-version={tree.version}>
      <header className="flex min-w-0 flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 flex-1 basis-80">
          <p className="text-label-sm text-secondary">{t('specs.recovery.tree.above')}</p>
          <h2 ref={heading} tabIndex={-1} className="text-2xl font-semibold tracking-tight text-balance outline-none">{t(isRest ? 'specs.recovery.tree.titleRest' : 'specs.recovery.tree.title')}</h2>
        </div>
        {mayApprove && (
          <div className="flex min-w-0 flex-wrap items-center gap-2 pointer-coarse:[&>button]:min-h-11">
            {chosen !== null ? (
              <SecondaryButton disabled={approval.busy} onClick={() => setChosen(null)} data-tree-choose-end="">{t('specs.recovery.tree.part.end')}</SecondaryButton>
            ) : (
              may('change') && <SecondaryButton className="gap-2" aria-expanded={isChanging} aria-controls={isChanging ? `${id}-change` : undefined} onClick={() => setChanging(!isChanging)} data-tree-change=""><Pencil aria-hidden="true" className="size-4 shrink-0" />{t('specs.recovery.tree.change')}</SecondaryButton>
            )}
            {approveButton('above')}
          </div>
        )}
      </header>
      {whyNot !== null && mayApprove && <p id={`${id}-not`} className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm wrap-anywhere" data-tree-why-not="">{whyNot}</p>}
      {hasPages && (
        <div className="flex min-w-0 flex-col gap-1 rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" id={`${id}-pages`} data-tree-has-pages={designs}>
          <p className="font-medium wrap-anywhere">{t('specs.recovery.tree.built.all')}</p>
          {(isFree || isRest || designs > 0) && <p className="wrap-anywhere">{isRest ? t('specs.recovery.tree.built.allRest') : designs > 0 ? t('specs.recovery.tree.built.allDesigns', { count: designs, number: formatNumber(designs) }) : t('specs.recovery.tree.built.allText')}</p>}
          {compares > 0 && <p className="wrap-anywhere" data-tree-compares={compares}>{t('specs.recovery.tree.built.allCompare', { count: compares, number: formatNumber(compares) })}</p>}
        </div>
      )}
      {!mayApprove && <p className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm wrap-anywhere" data-tree-readers="">{run.enabled ? readers : t('specs.recovery.off')}</p>}
      <p role="status" className="sr-only">{approval.busy && t('specs.recovery.tree.approving')}</p>
      <div ref={answer} className="flex min-w-0 scroll-mt-16 flex-col gap-4 empty:hidden">
        {isOther && <p role="alert" className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-tree-other="">{t('specs.recovery.tree.refused.changed')}</p>}
        <SpecsProblemNotice problem={approval.problem ?? problem} onRetry={approval.problem ? approve : readAgain} sends={approval.problem !== null} />
      </div>
      {!hasPages && <p id={`${id}-will`} className="text-label-sm text-secondary @3xl:sr-only" data-tree-will-words="">{willWords(plan.estimate, !isUnpriced)}{budget !== null && fault === null && !isUnpriced && ` ${t('specs.recovery.tree.will.atMost', { budget: money(budget) })}`}</p>}
      <div className="grid min-w-0 items-start gap-3.5 @3xl:grid-cols-[minmax(0,1fr)_18rem] @min-[68rem]:grid-cols-[17rem_minmax(0,1fr)_18rem]">
        <div className="order-last grid min-w-0 gap-3 @xl:grid-cols-2 @3xl:col-span-2 @min-[68rem]:order-none @min-[68rem]:col-span-1 @min-[68rem]:grid-cols-1">
          <WhatWasRead isNew={tree.isNew} read={tree.read} closed={tree.closed} addHref={may('change') ? knowledgePath(org.slug, project.key) : null} />
          {!writesNothing && <ToDo isMine={may('approve')} product={newOf(tree)} />}
        </div>
        <div className="flex min-w-0 flex-col gap-3 @container">
          {tree.questions && <TreeQuestions questions={tree.questions} mayAnswer={tree.allowed.includes('answer') || (may('change') && tree.ask?.state === 'working')} isAsked={tree.ask?.state === 'working'} version={tree.version} onAnswer={(answer) => store.answerQuestion(answer)} onUndo={tree.allowed.includes('undo') ? () => store.undo() : null} onRead={readAgain} />}
          <TreeCard
            {...{ org, project, client, params, tree, features, store }}
            changing={isChanging && chosen === null ? `${id}-change` : null}
            isSaving={isSaving}
            stuck={stuck}
            userId={userId}
            titleId={`${id}-tree`}
            chosen={picked}
            onChoose={canPart ? setChosen : null}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <WhatItWillBe
            tree={tree}
            plan={plan}
            isWhole={picked === null}
            budget={fault === null ? budget : null}
            isUnpriced={isUnpriced}
            kept={kept}
            designsOnly={hasPages ? designs : null}
            compares={compares}
            amount={setsBudget ? { id: `${id}-amount`, typed: amountTyped, fault, onType: setTyped } : null}
            onChooseWithin={canPart && within ? () => setChosen(new Set(within.map((f) => f.id))) : null}
            onRaise={setsBudget && within ? { to: enough, press: () => setTyped(String(enough)) } : null}
          >
            {canPart && chosen === null && <SecondaryButton onClick={() => setChosen(new Set(firstChoice(tree, features, word)))} data-tree-choose="">{t('specs.recovery.tree.part.start')}</SecondaryButton>}
            {mayApprove && <div className="flex min-w-0 flex-col pointer-coarse:[&>button]:min-h-11 gap-2 @3xl:hidden">{whyNot !== null && <p aria-hidden="true" className="text-label-sm text-secondary wrap-anywhere">{whyNot}</p>}{approveButton('below')}</div>}
          </WhatItWillBe>
          {!isFree && <HowItWorks helpers={writesNothing ? null : tree.rates.helpers} words={words} prices={prices} model={word} onModel={may('approve') ? setModel : null} weaker={weaker ?? tree.mayBeWeaker} onWeaker={may('approve') ? setWeaker : null} />}
          <SomethingOdd products={oddProducts(tree)} orders={tree.orders ?? []} place={{ orgSlug: org.slug, projectKey: project.key }} onUse={may('change') ? (fileId, use) => store.useDocument(fileId, use) : null} onRead={readAgain} />
          <WhereTheyDiffer found={found} known={known} isKept={writesNothing} onShow={(one) => openSheet(featureSheet(one))} />
          <WhatNobodyWrote needs={tree.needs ?? []} />
          <FirstWeek lines={firstWeek} chosen={automations} busy={approval.busy} onChoose={setAutomations} />
          {onDiscard && <button type="button" className={`w-fit text-label-sm text-secondary ${SPECS_LINK_ACTION} pointer-coarse:min-h-11`} onClick={onDiscard} data-recovery-press="stop">{t('specs.recovery.tree.discard')}</button>}
        </div>
      </div>
      {leave && <LeaveDialog name="tree-leave" about="specs.recovery.tree.leaveUnsent" onStay={() => setLeave(null)} onGo={leave.go} />}
    </div>
  )
}

/** The first family that is open: something to begin with. */
function firstChoice(tree: RecoveryTree, features: readonly RecoveryFeature[], model: ModelChoice): string[] {
  const [first] = familiesWithin(features, Number.MAX_SAFE_INTEGER / 1000, { rates: tree.rates, factors: tree.factors, shared: 0, model, isNew: newOf(tree) })
  return first ? [first.id] : []
}

interface TreeCardProps extends TreeProps {
  isReading?: boolean
  /** The id of the line in which the tree is changed; null: it is folded. */
  changing?: string | null
  isSaving?: boolean
  stuck?: Stuck | null
  userId?: string
  titleId?: string
  chosen?: Chosen | null
  /** Null for who cannot write only a part. */
  onChoose?: ((chosen: Chosen) => void) | null
}

/** The features with their parts, what changes them, and what is left out. */
function TreeCard({ org, project, client, params, tree, features, store, isReading = false, changing = null, isSaving = false, stuck = null, userId, titleId, chosen = null, onChoose = null }: TreeCardProps) {
  const { t } = useTranslation()
  const ownId = useId()
  const title = titleId ?? ownId
  const [ask, setAsk] = useState<TreeAsk | null>(null)
  const [said, setSaid] = useState<Said | null>(null)
  const undo = useSendOf(treeProblem, () => void store.read())
  const mayChange = !isReading && tree.allowed.includes('change')
  const size = treeSize(features)
  const isNew = tree.isNew === true
  const releases = useMemo(() => releasesOf(features), [features])
  const ideas = useMemo(() => ideasOf(features), [features])
  const built = useMemo(() => (isNew ? NO_PAGES : builtOf(features)), [features, isNew])
  const code = builtCount(built)
  const left = leftOutOf(features)
  const sheet = useSheet()
  const shownId = sheet?.kind === FEATURE_SHEET ? sheet.id : null
  const latest = useRef(features)
  latest.current = features
  // the same sentence twice is said again: a screen reader passes over a text that did not change
  const say = useCallback((text: string, isRefused = false) => setSaid((was) => ({ text: was?.text === text ? `${text}\u00a0` : text, isRefused })), [])
  // #2231: what was said to be done at the press was refused since: it does not stand below the words that say so
  useEffect(() => {
    if (stuck?.is === 'refused') setSaid(null)
  }, [stuck])

  const change = useCallback(
    (one: RecoveryTreeFeatureChange) => {
      const before = latest.current
      const reason = store.change(one)
      if (reason !== null) return localProblem(reason)
      say(doneWords(one, before, store.get().features, t))
      return null
    },
    [store, say, t],
  )
  const move = (one: RecoveryTreeFeatureChange) => {
    const why = change(one)
    if (why) say(t(why.key, why.values), true)
  }
  const leaveIdeas = () => {
    const reason = store.change(...ideas.map((f): RecoveryTreeFeatureChange => ({ do: 'leave_out', id: f.id, version: f.version })))
    if (reason !== null) {
      const why = localProblem(reason)
      return say(t(why.key, why.values), true)
    }
    say(t('specs.recovery.tree.done.ideas', { count: releases.ideas, number: formatNumber(releases.ideas) }))
  }
  const onAct = (act: FeatureAct, f: RecoveryFeature) => {
    if (act === 'show') openSheet(featureSheet(f.id))
    else if (act === 'add_part') setAsk({ do: 'add', parentId: f.id })
    else if (act === 'first') onChoose?.(new Set([f.id]))
    else if (act === 'later' || act === 'into_first') move({ do: 'release', id: f.id, version: f.version, later: act === 'later' })
    else setAsk({ do: act, id: f.id })
  }
  const hands = useRef({ onAct, move })
  hands.current = { onAct, move }
  const marks = useMemo(() => (chosen === null ? null : ticks(features, chosen)), [features, chosen])
  const fresh = useMemo(() => (tree.ask?.state === 'done' ? new Set(tree.ask.featureIds) : NOBODY), [tree.ask])
  const rows = useMemo(() => treeRows(features, NOBODY), [features])
  const at = rows.findIndex((r) => r.feature.id === shownId)
  const shown = features.find((f) => f.id === shownId) ?? null
  const above = (() => {
    const out: RecoveryFeature[] = []
    for (let up = shown?.parentId ?? null; up !== null; ) {
      const f = features.find((one) => one.id === up)
      if (!f || out.includes(f)) break
      out.unshift(f)
      up = f.parentId
    }
    return out
  })()
  const neighbour = (n: number) => (at >= 0 && rows[n] ? featureSheet(rows[n].feature.id) : null)
  return (
    <section aria-labelledby={title} className={`${TREE_CARD} @container/tree`} data-tree-card="tree">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id={title} tabIndex={-1} aria-describedby={marks ? `${title}-choosing` : undefined} className="scroll-mt-16 text-label-lg font-semibold outline-none" data-tree-size={`${size.features}/${size.parts}`}>
          {size.parts > 0 ? t('specs.recovery.tree.size', { features: t('specs.recovery.tree.sizeFeatures', { count: size.features, number: formatNumber(size.features) }), parts: t('specs.recovery.tree.parts', { count: size.parts, number: formatNumber(size.parts) }) }) : t('specs.recovery.tree.sizeFeatures', { count: size.features, number: formatNumber(size.features) })}
        </h3>
        <p className="text-label-sm text-secondary" data-tree-releases={isNew ? `${releases.first}/${releases.later}` : undefined}>{isNew && releases.later > 0 ? t('specs.recovery.tree.new.releases', { first: formatNumber(releases.first), later: formatNumber(releases.later) }) : t('specs.recovery.tree.named')}</p>
      </div>
      {code && (
        <div className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1 text-label-sm" data-tree-code-does={`${code.built}/${code.partly}/${code.not_built}`}>
          <NotebookText aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />
          <p className="min-w-0 flex-1 basis-56 wrap-anywhere">{t('specs.recovery.tree.built.count', { count: code.all, number: formatNumber(code.all), built: formatNumber(code.built), partly: formatNumber(code.partly), not: formatNumber(code.not_built) })}</p>
        </div>
      )}
      {isNew && releases.ideas > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm" data-tree-ideas={releases.ideas}>
          <Lightbulb aria-hidden="true" className="size-4 shrink-0 text-secondary" />
          <p className="min-w-0 flex-1 basis-56 wrap-anywhere">{t('specs.recovery.tree.new.ideas', { count: releases.ideas, number: formatNumber(releases.ideas) })}</p>
          {mayChange && ideas.length > 0 && <button type="button" className={`${SPECS_LINK_ACTION} pointer-coarse:min-h-11`} onClick={leaveIdeas} data-tree-leave-ideas="">{t('specs.recovery.tree.new.leaveIdeas')}</button>}
        </div>
      )}
      {changing !== null && mayChange && <ChangeLine id={changing} place={`tree.change.${params.runId}`} tree={tree} store={store} onAdd={() => setAsk({ do: 'add', parentId: null })} />}
      {tree.ask && !isReading && <Answer key={tree.ask.id} ask={tree.ask} marked={features.filter((f) => f.state === 'in' && fresh.has(f.id)).length} isMine={tree.ask.person?.id === userId} client={client} params={params} onRead={() => void store.read()} />}
      {stuck && <NotStored stuck={stuck} features={features} store={store} onSaid={say} />}
      <SpecsProblemNotice problem={undo.problem} />
      <div className={said || isSaving || changing !== null ? 'flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1' : 'contents'}>
        <p role="status" data-press-result="" className={said ? `min-w-0 flex-1 text-label-sm wrap-anywhere ${said.isRefused ? 'text-destructive' : 'text-secondary'}` : 'sr-only'} data-tree-said={said ? (said.isRefused ? 'refused' : 'done') : undefined}>{said?.text}</p>
        {isSaving && <span className="inline-flex items-center gap-1.5 text-label-sm text-secondary" data-tree-saving=""><LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />{t('specs.recovery.tree.saving')}</span>}
        {!isReading && tree.allowed.includes('undo') && (said || changing !== null) && !stuck && (
          <button type="button" className={`inline-flex items-center gap-1.5 text-label-sm ${SPECS_LINK_ACTION} pointer-coarse:min-h-11`} disabled={undo.busy} onClick={() => void undo.send(async () => { await store.undo(); say(t('specs.recovery.tree.undone')) })} data-tree-undo=""><Undo2 aria-hidden="true" className="size-4" />{t('specs.recovery.tree.undo')}</button>
        )}
      </div>
      {marks && <p id={`${title}-choosing`} className="text-label-sm" data-tree-choosing="">{t('specs.recovery.tree.part.text')}</p>}
      {rows.length === 0 && <p className="py-4 text-label-sm text-secondary" data-tree-empty="">{t(features.length === 0 ? 'specs.recovery.tree.empty' : 'specs.recovery.tree.not.allLeftOut')}</p>}
      <ProductTreeRows
        features={features}
        label={t('specs.recovery.tree.label')}
        mayChange={mayChange}
        isNew={isNew}
        built={built}
        ticks={marks}
        mayChoose={onChoose !== null}
        shownId={shownId}
        fresh={fresh}
        onAct={(act, f) => hands.current.onAct(act, f)}
        onTick={(one) => onChoose?.(ticked(features, chosen ?? NOBODY, one))}
        onArrow={(f, arrow) => {
          const plan = arrowMove(features, f, arrow)
          if (plan.ok) move(plan.change)
          else say(refusalText(t, plan.reason, f.name) ?? '', true)
        }}
        whyNot={(f, on, zone) => {
          const one = dropOn(features, f, on, zone)
          const why = one && refusedBefore(features, one)
          return why ? t(why.key, why.values) : null
        }}
        onDrop={(f, on, zone: DropZone) => {
          const one = dropOn(features, f, on, zone)
          if (one) move(one)
        }}
        onRefused={(why) => say(why, true)}
      />
      {(left.length > 0 || tree.leftOut.length > 0 || tree.shared.length > 0) && <LeftOutAndWhy left={left} tree={tree} features={features} onTakeBack={mayChange ? (f) => move({ do: 'take_back', id: f.id, version: f.version }) : null} />}
      {sheet?.kind === FEATURE_SHEET && (
        <FeatureSheet sheet={sheet} feature={shown} isReading={false} isNew={isNew} built={shown ? (built.get(shown.id) ?? null) : null} above={above} before={neighbour(at - 1)} after={neighbour(at + 1)} org={org} projectKey={project.key} client={client} params={params} onRename={mayChange && shown && isWaiting(shown) && !isUnsent(shown.id) ? () => setAsk({ do: 'rename', id: shown.id }) : null} />
      )}
      {ask && <TreeDialog ask={ask} features={features} onChange={change} onClose={() => setAsk(null)} />}
    </section>
  )
}

/** In words, or by hand: how the tree is changed. */
function ChangeLine({ id, place, tree, store, onAdd }: { id: string; /** Under which name the words are kept while the line is folded, as when a part is chosen. */ place: string; tree: RecoveryTree; store: ProductTreeStore; onAdd(): void }) {
  const { t } = useTranslation()
  const [text, setText] = useUnsentText(place)
  const [round, setRound] = useState(0)
  const keyFor = useRequestKey()
  const { busy, problem, send } = useSendOf(treeProblem, () => void store.read())
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    field.current?.focus({ preventScroll: true })
    // WLK-1: the questions about the tree stand above it, so the line opens far below the button that was pressed
    const line = field.current?.closest('[data-tree-change-line]')
    if (line && line.getBoundingClientRect().bottom > window.innerHeight) line.scrollIntoView({ block: 'start' })
  }, [])
  const words = text.trim()
  const isLong = words.length > RECOVERY_TREE_LIMITS.askChars
  const mayAsk = tree.allowed.includes('ask')
  const press = () => {
    if (words === '' || isLong || !mayAsk) return field.current?.focus()
    void send(async () => {
      await store.ask(words, keyFor([words, round]))
      setText('')
      setRound((now) => now + 1)
    })
  }
  return (
    <div id={id} className="flex min-w-0 scroll-mt-4 flex-col gap-2 rounded-lg border border-border bg-sunken p-3" data-tree-change-line="">
      <form
        className="flex min-w-0 flex-col gap-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          press()
        }}
      >
        <label htmlFor={`${id}-words`} className="text-label-sm font-medium">{t('specs.recovery.tree.ask.label')}</label>
        <div className="flex min-w-0 flex-wrap items-end gap-2">
          <textarea
            ref={field}
            id={`${id}-words`}
            dir="auto"
            rows={1}
            enterKeyHint="send"
            className={`${SPECS_FIELD} field-sizing-content max-h-40 !w-auto min-w-0 flex-1 basis-56 py-2.5`}
            placeholder={t('specs.recovery.tree.ask.example')}
            value={text}
            readOnly={busy}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
              event.preventDefault()
              press()
            }}
            aria-invalid={isLong ? true : undefined}
            aria-describedby={isLong ? `${id}-long` : undefined}
            data-tree-ask=""
          />
          <SecondaryButton type="submit" className="min-h-11 gap-2" disabled={busy || words === '' || isLong || !mayAsk} data-tree-ask-send=""><Send aria-hidden="true" className="size-4 rtl:-scale-x-100" />{t('specs.recovery.tree.ask.send')}</SecondaryButton>
        </div>
        {isLong && <p id={`${id}-long`} className="text-label-sm text-destructive">{t('specs.cutover.form.tooLong', { max: formatNumber(RECOVERY_TREE_LIMITS.askChars) })}</p>}
      </form>
      <SpecsProblemNotice problem={problem} />
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 basis-64 text-label-sm text-secondary">{t('specs.recovery.tree.changeHow')}</p>
        <SecondaryButton className="gap-2" onClick={onAdd} data-tree-add=""><ListPlus aria-hidden="true" className="size-4" />{t('specs.recovery.tree.add.button')}</SecondaryButton>
      </div>
    </div>
  )
}

const ASK_ERRORS: Readonly<Record<string, string>> = { canceled: 'specs.recovery.tree.ask.canceled', target_gone: 'specs.recovery.tree.refused.missing' }

/** What somebody asked the agent for, and what became of it. */
function Answer({ ask, marked, isMine, client, params, onRead }: { ask: RecoveryTreeAsk; /** Features that it changed and that are still in the tree. */ marked: number; isMine: boolean; client: SpecsClient; params: RunParams; onRead(): void }) {
  const { t } = useTranslation()
  const stop = useSendOf(treeProblem, onRead)
  const isWorking = ask.state === 'working'
  const waits = useJobInLine({ client, projectId: params.projectId, jobId: isWorking && isMine ? ask.jobId : null, onChanged: onRead })
  if (ask.state === 'taken_back') return null
  const who = ask.person?.name ?? t('specs.workItems.formerMember')
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-sunken p-3 text-label-sm" data-tree-answer={ask.state}>
      <p className="text-secondary wrap-anywhere" dir="auto">{t(isMine ? 'specs.recovery.tree.ask.yours' : 'specs.recovery.tree.ask.theirs', { who, text: ask.text })}</p>
      {waits.card}
      {waits.live}
      {!waits.card && (<div className="flex min-w-0 flex-wrap items-center gap-2">
        {isWorking && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 text-accent motion-safe:animate-spin" />}
        <p role="status" dir="auto" className="min-w-0 flex-1 wrap-anywhere">
          {isWorking && t('specs.recovery.tree.ask.working')}
          {ask.state === 'failed' && t(ASK_ERRORS[ask.error ?? ''] ?? 'specs.recovery.tree.ask.failed')}
          {(ask.state === 'done' || ask.state === 'nothing') && (ask.answer || t(ask.state === 'done' ? 'specs.recovery.tree.ask.done' : 'specs.recovery.tree.ask.nothing'))}
          {marked > 0 && ` ${t('specs.recovery.tree.ask.marked', { count: marked, number: formatNumber(marked) })}`}
          {ask.skipped > 0 && ` ${t('specs.recovery.tree.ask.skipped', { count: ask.skipped, number: formatNumber(ask.skipped) })}`}
        </p>
        {isWorking && isMine && ask.jobId && (
          <SecondaryButton disabled={stop.busy} onClick={() => void stop.send(async () => { await client.call('specs.agentJobs.cancel', { params: { orgId: params.orgId, jobId: ask.jobId! } }); onRead() })} data-tree-ask-stop="">{t('specs.recovery.tree.ask.stop')}</SecondaryButton>
        )}
      </div>)}
      <SpecsProblemNotice problem={stop.problem} />
    </div>
  )
}

/** Changes that are not stored: they did not arrive, or somebody else was faster. */
function NotStored({ stuck, features, store, onSaid }: { stuck: Stuck; features: readonly RecoveryFeature[]; store: ProductTreeStore; onSaid(text: string, isRefused: boolean): void }) {
  const { t } = useTranslation()
  const { is, problem, changes } = stuck
  // what cannot be made now cannot be made again
  const canRetry = is === 'unsent' || problem.stale === true
  return (
    <div role="alert" className="flex min-w-0 flex-col gap-2 rounded-lg border border-info/50 bg-info-tint p-3 text-label-sm" data-tree-stuck={is}>
      <p className="wrap-anywhere">{t(problem.key, problem.values)}</p>
      <ul className="list-disc ps-5">{changes.flatMap(({ key, changes: asked }) => asked.map((change, i) => <li key={`${key} ${i}`} className="wrap-anywhere">{wantedWords(change, features, t)}</li>))}</ul>
      <div className="flex min-w-0 flex-wrap gap-2">
        {canRetry && (
          <SecondaryButton
            onClick={() => {
              const reason = store.retry()
              if (reason === null) return is === 'refused' ? onSaid(changes.flatMap(({ changes: asked }) => asked.map((change) => doneWords(change, features, store.get().features, t))).join(' '), false) : undefined
              const why = localProblem(reason)
              onSaid(t(why.key, why.values), true)
            }}
            data-tree-again=""
          >
            {t(is === 'unsent' ? 'specs.recovery.tree.stuck.retry' : 'specs.recovery.tree.stuck.again')}
          </SecondaryButton>
        )}
        <SecondaryButton onClick={() => store.drop()} data-tree-drop="">{t('specs.recovery.tree.stuck.drop')}</SecondaryButton>
      </div>
    </div>
  )
}

const LEFT_SHOWN = 6

/** What is no page of the tree, and why: features that somebody left out, files that nothing is written of, and what several features share. */
function LeftOutAndWhy({ left, tree, features, onTakeBack }: { left: readonly RecoveryFeature[]; tree: RecoveryTree; features: readonly RecoveryFeature[]; /** Null for who may not. */ onTakeBack: ((f: RecoveryFeature) => void) | null }) {
  const { t } = useTranslation()
  const id = useId()
  const [isAll, setAll] = useKeptOpen('tree-left-out')
  const lines = [
    ...left.map((f) => {
      const parts = features.filter((one) => one.leftWith === f.id).length
      return (
        <li key={f.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1" data-tree-left={f.id}>
          <span className="min-w-0 flex-1 basis-56 wrap-anywhere"><b dir="auto" className="font-medium">{f.name}</b>{parts > 0 && ` ${t('specs.recovery.tree.left.withParts', { count: parts, number: formatNumber(parts) })}`}{': '}{isWrittenAlready(f) ? <span data-tree-left-already="">{f.reason ? t('specs.recovery.tree.left.already', { pages: f.reason }) : t('specs.recovery.tree.left.known')}</span> : <span dir="auto">{f.reason ?? t('specs.recovery.tree.left.noReason')}</span>}</span>
          {onTakeBack && f.approvedAt === null && <button type="button" className={`shrink-0 ${SPECS_LINK_ACTION} pointer-coarse:min-h-11`} disabled={isUnsent(f.id)} onClick={() => onTakeBack(f)} data-tree-take-back={f.id}>{t('specs.recovery.tree.left.takeBack')}<span className="sr-only"> {f.name}</span></button>}
        </li>
      )
    }),
    ...tree.leftOut.map((l, i) => <li key={`left ${i}`} className="wrap-anywhere" data-tree-left-why={l.why}><b dir="auto" className="font-medium">{leftName(l, t)}</b>: {t(leftKey(l.why))}{l.files > 0 && ` ${t('specs.recovery.tree.left.files', { count: l.files, number: formatNumber(l.files) })}`}</li>),
    ...(tree.shared.length > 0 ? [<li key="shared" className="wrap-anywhere" data-tree-shared={tree.shared.length}><b dir="auto" className="font-medium">{formatList(tree.shared.slice(0, LEFT_SHOWN).map((s) => s.name))}{tree.shared.length > LEFT_SHOWN && ` ${t('specs.recovery.tree.left.andMore', { count: tree.shared.length - LEFT_SHOWN, number: formatNumber(tree.shared.length - LEFT_SHOWN) })}`}</b>: {t('specs.recovery.tree.left.shared', { count: tree.shared.length })}</li>] : []),
  ]
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5 rounded-lg bg-sunken p-3 text-label-sm" data-tree-card="left">
      <h4 id={id} className="font-semibold">{t('specs.recovery.tree.left.title')}</h4>
      <ul className="flex min-w-0 flex-col gap-1.5 text-secondary">{isAll ? lines : lines.slice(0, LEFT_SHOWN)}</ul>
      {lines.length > LEFT_SHOWN && !isAll && <button type="button" className={`w-fit ${SPECS_LINK_ACTION} pointer-coarse:min-h-11`} onClick={() => setAll(true)} data-tree-left-all="">{t('specs.recovery.tree.left.all', { count: lines.length, number: formatNumber(lines.length) })}</button>}
      {tree.count.files > 0 && <p className="text-secondary" data-tree-count={tree.count.files}>{t('specs.recovery.tree.left.count', { count: tree.count.files, files: formatNumber(tree.count.files), inFeatures: formatNumber(tree.count.inFeatures), shared: formatNumber(tree.count.shared), leftOut: formatNumber(tree.count.leftOut) })}</p>}
    </section>
  )
}
