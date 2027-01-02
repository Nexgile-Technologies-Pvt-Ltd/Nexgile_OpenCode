/**
 * IMP-11: on a feature's page, its way out of the product (`docs/specs/features.md`): **Retire this feature** for whoever edits the
 * project's documents, the plan that waits for its approver, the day it will be retired, and since then what is left of it: open
 * specs and work items with a decision for each, a work item for each thing it leaves behind, the test cases that check nothing
 * else, and the code that is still there. **Bring it back** makes it part of the product again.
 *
 * It stands (PGE-5) in the History of the page: **Retire this feature** is an entry of the menu, a card above the text
 * tells the approver that the plan waits for them, and `onRead` gives the page what its facts say of it.
 *
 * Everyone who reads the feature sees the plan; the server decides every request. While the switch `specs.feature_retirement` is off,
 * only a feature that is retired shows it, so that it can be brought back.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Archive } from 'lucide-react'
import { focusSoon } from '@nexgile/ui/focus-soon'
import type { FeatureRetirement, RetirementPart, RetirementPerson, RetirementPlan, RetirementWorkAnswer } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useDocumentAlerts } from '../editor/DocumentAlerts'
import { useDocumentFrame } from '../editor/DocumentFrame'
import { useInDocumentMenu } from '../editor/document-menu'
import { useOneAction } from '../hooks/useOneAction'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { statusLabel } from '../items/statuses'
import { featurePath, specImpactPath, specPath, testCasePath, workItemPath } from '../paths'
import { useVersionTimes } from '../versions/parts'
import { AnswerDialog, PlanDialog, WorkDialog, type AnswerKind, type OpenWork } from './dialogs'
import { RETIREMENT_FLAG } from './flag'
import { approverLeft, DECISION_KEYS, linesOf, PART_KEYS, planStand, retirementProblem, utcDay, type RetirementProblem } from './model'

const LINK = 'rounded-sm text-accent underline underline-offset-2 wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const MUTED = 'text-foreground/70'

export interface RetirementViewProps {
  orgSlug: string
  projectKey: string
  me: string
  answer: FeatureRetirement
  busy: boolean
  problem: RetirementProblem | null
  /** The button that begins a plan stands elsewhere. */
  hasNoStart?: boolean
  onPlan(): void
  onAnswer(kind: AnswerKind): void
  onDecide(work: OpenWork): void
  onMakeItems(parts: RetirementPart[]): void
  onDeprecate(caseIds: string[]): void
}

function Section({ title, intro, children, name }: { title: string; intro?: string; children: ReactNode; name: string }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2 border-t border-border pt-3" data-retirement-section={name}>
      <h3 id={id} className="font-semibold">{title}</h3>
      {intro && <p className={MUTED}>{intro}</p>}
      {children}
    </section>
  )
}

function More({ shown, all }: { shown: number; all: number }) {
  const { t } = useTranslation()
  return shown < all ? <p className={MUTED} data-retirement-more="">{t('specs.retirement.more', { shown: formatNumber(shown), all: formatNumber(all) })}</p> : null
}

/** Where the plan stands, in one sentence with what it means. */
function Standing({ answer, plan, me }: { answer: FeatureRetirement; plan: RetirementPlan; me: string }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const name = (p: RetirementPerson | null) => p?.name ?? t('specs.members.unnamed')
  const on = day(plan.retireOn)
  if (plan.state === 'retired') {
    return (
      <>
        <h2 className="text-label-lg font-semibold">{t('specs.retirement.retired.title', { day: day(plan.retiredAt ? utcDay(plan.retiredAt) : plan.retireOn) })}</h2>
        <p>{t('specs.retirement.retired.text')}</p>
        <p className={MUTED}>{t('specs.retirement.retired.approved', { asked: name(plan.askedBy), approved: name(plan.decidedBy) })}</p>
      </>
    )
  }
  if (plan.state === 'approved') {
    return (
      <>
        <h2 className="text-label-lg font-semibold">{t('specs.retirement.approved.title', { day: on })}</h2>
        <p>{t('specs.retirement.approved.by', { name: name(plan.decidedBy), day: plan.decidedAt ? day(utcDay(plan.decidedAt)) : on })}</p>
      </>
    )
  }
  return (
    <>
      <h2 className="text-label-lg font-semibold">{t('specs.retirement.waiting.title', { name: name(plan.askedBy), day: on })}</h2>
      <p>
        {answer.mayDecide
          ? answer.standsInFor
            ? t('specs.retirement.waiting.standIn', { name: answer.standsInFor })
            : t('specs.retirement.waiting.you')
          : approverLeft(answer, me)
            ? t('specs.retirement.waiting.noApprover', { name: name(plan.approver) })
            : t('specs.retirement.waiting.for', { name: name(plan.approver) })}
      </p>
      {plan.retireOn < answer.today && <p>{t('specs.retirement.waiting.overdue')}</p>}
    </>
  )
}

function Facts({ plan, orgSlug, projectKey }: { plan: RetirementPlan; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  const facts: Array<readonly [string, ReactNode]> = [
    [t('specs.retirement.field.reason'), plan.reason],
    [t('specs.retirement.field.replacedBy'), plan.replacedBy ? <ShellLink href={featurePath(orgSlug, projectKey, plan.replacedBy.name)} className={LINK}>{plan.replacedBy.title}</ShellLink> : t('specs.retirement.field.nothing')],
    [t('specs.retirement.field.touched'), plan.touched],
    [t('specs.retirement.field.told'), plan.told],
    ...(plan.decisionNote ? [[t('specs.retirement.field.answerNote'), plan.decisionNote] as const] : []),
    ...(plan.spec ? [[t('specs.retirement.impact'), <ShellLink href={specImpactPath(orgSlug, projectKey, plan.spec.slug)} className={LINK} data-retirement-impact="">{t('specs.retirement.impactText', { spec: plan.spec.title })}</ShellLink>] as const] : []),
  ]
  return (
    <dl className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[max-content_minmax(0,1fr)]" data-retirement-facts="">
      {facts.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className={MUTED}>{label}</dt>
          <dd dir="auto" className="min-w-0 whitespace-pre-wrap wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Decision({ work, onDecide }: { work: OpenWork; onDecide?: (work: OpenWork) => void }) {
  const { t } = useTranslation()
  const said = (a: RetirementWorkAnswer) => t('specs.retirement.work.by', { decision: t(DECISION_KEYS[a.decision]), name: a.by.name ?? t('specs.members.unnamed') })
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <span className={work.answer ? 'font-medium' : MUTED} data-retirement-decision={work.answer?.decision ?? ''}>
        {work.answer ? said(work.answer) : t(work.kind === 'spec' ? 'specs.retirement.work.undecided' : 'specs.retirement.work.followsSpec')}
      </span>
      {onDecide && <SecondaryButton onClick={() => onDecide(work)} aria-label={t('specs.retirement.work.decideOf', { title: work.title })} data-retirement-decide={work.id}>{t('specs.retirement.work.decide')}</SecondaryButton>}
      {work.answer?.note && <span dir="auto" className={`min-w-0 basis-full whitespace-pre-wrap wrap-anywhere ${MUTED}`}>{work.answer.note}</span>}
    </span>
  )
}

function Work({ answer, orgSlug, projectKey, onDecide }: Pick<RetirementViewProps, 'answer' | 'orgSlug' | 'projectKey' | 'onDecide'>) {
  const { t } = useTranslation()
  const decide = answer.mayPlan ? onDecide : undefined
  if (answer.specs.length === 0) return <Section name="work" title={t('specs.retirement.work.title')} intro={t('specs.retirement.work.none')}>{null}</Section>
  return (
    <Section name="work" title={t('specs.retirement.work.title')} intro={t('specs.retirement.work.intro')}>
      <ul className="flex min-w-0 flex-col gap-3">
        {answer.specs.map((s) => (
          <li key={s.id} className="flex min-w-0 flex-col gap-1.5" data-retirement-spec={s.slug}>
            <ShellLink href={specPath(orgSlug, projectKey, s.slug)} className={`${LINK} font-medium`}>{s.title}</ShellLink>
            <Decision work={{ kind: 'spec', id: s.id, title: s.title, answer: s.answer }} onDecide={decide} />
            {s.items.length > 0 && (
              <ul className="flex min-w-0 flex-col gap-2 border-l-2 border-border ps-3">
                {s.items.map((i) => (
                  <li key={i.id} className="flex min-w-0 flex-col gap-1" data-retirement-item={i.key}>
                    <span className="min-w-0 wrap-anywhere">
                      <ShellLink href={workItemPath(orgSlug, projectKey, i.key)} className={LINK}>{i.key}</ShellLink> <span dir="auto">{i.title}</span> <span className={MUTED}>{statusLabel(t, i)}</span>
                    </span>
                    <Decision work={{ kind: 'work_item', id: i.id, title: i.key, answer: i.answer }} onDecide={decide} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <More shown={answer.specs.length} all={answer.counts.specs} />
    </Section>
  )
}

function Parts({ plan, mayPlan, busy, orgSlug, projectKey, onMakeItems }: { plan: RetirementPlan; mayPlan: boolean } & Pick<RetirementViewProps, 'busy' | 'orgSlug' | 'projectKey' | 'onMakeItems'>) {
  const { t } = useTranslation()
  const [ticked, setTicked] = useState<ReadonlySet<RetirementPart>>(new Set())
  // one that was made meanwhile is no longer to be made
  const chosen = plan.parts.filter((p) => p.item === null && ticked.has(p.part)).map((p) => p.part)
  const open = mayPlan && plan.parts.some((p) => p.item === null)
  const toggle = (part: RetirementPart) =>
    setTicked((now) => {
      const next = new Set(now)
      if (!next.delete(part)) next.add(part)
      return next
    })
  return (
    <Section name="parts" title={t('specs.retirement.parts.title')} intro={open ? t('specs.retirement.parts.intro') : undefined}>
      <ul className="flex min-w-0 flex-col gap-1.5">
        {plan.parts.map(({ part, item }) => (
          <li key={part} className="min-w-0 wrap-anywhere" data-retirement-part={part}>
            {item ? (
              <>
                {t(PART_KEYS[part])}: <ShellLink href={workItemPath(orgSlug, projectKey, item.key)} className={LINK}>{item.key}</ShellLink> <span dir="auto">{item.title}</span> <span className={MUTED}>{statusLabel(t, item)}</span>
              </>
            ) : mayPlan ? (
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" className="size-4 shrink-0" checked={ticked.has(part)} disabled={busy} onChange={() => toggle(part)} />
                {t(PART_KEYS[part])}
              </label>
            ) : (
              <>{t(PART_KEYS[part])}: <span className={MUTED}>{t('specs.retirement.parts.noItem')}</span></>
            )}
          </li>
        ))}
      </ul>
      {open && (
        <div>
          <SecondaryButton onClick={() => onMakeItems(chosen)} disabled={busy || chosen.length === 0} data-retirement-make="">
            {chosen.length === 0 ? t('specs.retirement.parts.makeNone') : t('specs.retirement.parts.make', { count: chosen.length, formatted: formatNumber(chosen.length) })}
          </SecondaryButton>
        </div>
      )}
    </Section>
  )
}

function Cases({ answer, busy, orgSlug, projectKey, onDeprecate }: Pick<RetirementViewProps, 'answer' | 'busy' | 'orgSlug' | 'projectKey' | 'onDeprecate'>) {
  const { t } = useTranslation()
  const cases = answer.testCases ?? []
  if (cases.length === 0) return null
  const retired = answer.plan?.state === 'retired'
  return (
    <Section name="cases" title={t('specs.retirement.cases.title')} intro={t(retired ? 'specs.retirement.cases.after' : 'specs.retirement.cases.before')}>
      <ul className="flex min-w-0 flex-col gap-1.5">
        {cases.map((c) => (
          <li key={c.id} className="min-w-0 wrap-anywhere" data-retirement-case={c.number}>
            <ShellLink href={testCasePath(orgSlug, projectKey, c.number)} className={LINK}>{c.title}</ShellLink>
          </li>
        ))}
      </ul>
      <More shown={cases.length} all={answer.counts.testCases ?? 0} />
      {retired && answer.mayDeprecate && (
        <div>
          <SecondaryButton onClick={() => onDeprecate(cases.map((c) => c.id))} disabled={busy} data-retirement-deprecate="">{t('specs.retirement.cases.set', { count: cases.length, formatted: formatNumber(cases.length) })}</SecondaryButton>
        </div>
      )}
    </Section>
  )
}

function Code({ answer }: { answer: FeatureRetirement }) {
  const { t } = useTranslation()
  const retired = answer.plan?.state === 'retired'
  const none = answer.code.length === 0
  if (none && !retired) return null
  return (
    <Section name="code" title={t(retired ? 'specs.retirement.code.leftTitle' : 'specs.retirement.code.title')} intro={t(none ? 'specs.retirement.code.none' : retired ? 'specs.retirement.code.leftIntro' : 'specs.retirement.code.beforeIntro')}>
      {!none && (
        <ul className="flex min-w-0 flex-col gap-1.5" data-retirement-code={answer.counts.code}>
          {answer.code.map((c, i) => {
            const lines = linesOf(c)
            return (
              <li key={i} className="flex min-w-0 flex-col">
                <span className="font-mono wrap-anywhere">{c.repository ? `${c.repository}: ` : ''}{c.path}{lines && <span className="font-sans">, {t(lines.key, lines.values)}</span>}</span>
                <span dir="auto" className={`wrap-anywhere ${MUTED}`}>
                  {c.rule === null ? t('specs.retirement.code.link') : t('specs.retirement.code.rule', { rule: c.rule })}
                  {!c.checked && ` · ${t('specs.retirement.code.unchecked')}`}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      <More shown={answer.code.length} all={answer.counts.code} />
    </Section>
  )
}

function Earlier({ earlier }: { earlier: FeatureRetirement['earlier'] }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  if (earlier.length === 0) return null
  const name = (p: RetirementPerson | null) => p?.name ?? t('specs.members.unnamed')
  const on = (at: string | null) => (at ? day(utcDay(at)) : '')
  const line = (p: FeatureRetirement['earlier'][number]) => {
    if (p.state === 'withdrawn') return t('specs.retirement.earlier.withdrawn', { day: day(p.retireOn) })
    if (p.state === 'refused') return t('specs.retirement.earlier.refused', { day: day(p.retireOn), name: name(p.decidedBy), on: on(p.decidedAt) })
    return t('specs.retirement.earlier.broughtBack', { day: on(p.retiredAt), name: name(p.backBy), on: on(p.backAt) })
  }
  return (
    <details className="min-w-0" data-retirement-earlier={earlier.length}>
      <summary className="w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.retirement.earlier.title', { count: earlier.length, formatted: formatNumber(earlier.length) })}</summary>
      <ul className="mt-2 flex min-w-0 flex-col gap-2">
        {earlier.map((p) => (
          <li key={p.id} className="flex min-w-0 flex-col gap-0.5" data-retirement-earlier-state={p.state}>
            <span>{line(p)}</span>
            <span dir="auto" className={`wrap-anywhere ${MUTED}`}>{t('specs.retirement.earlier.why', { reason: p.reason })}</span>
            {p.decisionNote && <span dir="auto" className={`wrap-anywhere ${MUTED}`}>{t('specs.retirement.earlier.answer', { note: p.decisionNote })}</span>}
            {p.backReason && <span dir="auto" className={`wrap-anywhere ${MUTED}`}>{t('specs.retirement.earlier.back', { reason: p.backReason })}</span>}
          </li>
        ))}
      </ul>
    </details>
  )
}

/** The panel, apart from the requests (unit tests render it with `react-dom/server`). */
export function RetirementView(props: RetirementViewProps) {
  const { answer, busy, problem, me, orgSlug, projectKey, hasNoStart = false, onPlan, onAnswer } = props
  const { t } = useTranslation()
  const { plan } = answer
  if (!plan) {
    const mayStart = answer.mayPlan && !hasNoStart
    if (!mayStart && answer.earlier.length === 0) return null
    return (
      <section aria-label={t('specs.retirement.region')} className="flex min-w-0 flex-col gap-2 text-label-sm" data-retirement="none">
        {mayStart && <div><SecondaryButton onClick={onPlan} data-retirement-start="">{t('specs.retirement.start')}</SecondaryButton></div>}
        <Earlier earlier={answer.earlier} />
      </section>
    )
  }
  return (
    <section aria-label={t('specs.retirement.region')} tabIndex={-1} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent sm:p-4`} data-retirement={plan.state}>
      <div className="flex min-w-0 flex-col gap-1">
        <Standing answer={answer} plan={plan} me={me} />
      </div>
      <Facts plan={plan} orgSlug={orgSlug} projectKey={projectKey} />
      <div className="flex min-w-0 flex-wrap gap-2 empty:hidden">
        {answer.mayDecide && <PrimaryButton onClick={() => onAnswer('approve')} disabled={busy} data-retirement-approve="">{t('specs.retirement.action.approve')}</PrimaryButton>}
        {answer.mayDecide && <SecondaryButton onClick={() => onAnswer('refuse')} disabled={busy} data-retirement-refuse="">{t('specs.retirement.action.refuse')}</SecondaryButton>}
        {answer.mayPlan && plan.state !== 'retired' && <SecondaryButton onClick={onPlan} disabled={busy} data-retirement-change="">{t('specs.retirement.action.change')}</SecondaryButton>}
        {answer.mayPlan && plan.state !== 'retired' && <SecondaryButton onClick={() => onAnswer('withdraw')} disabled={busy} data-retirement-withdraw="">{t('specs.retirement.action.withdraw')}</SecondaryButton>}
        {answer.mayBringBack && <SecondaryButton onClick={() => onAnswer('back')} disabled={busy} data-retirement-back="">{t('specs.retirement.action.bringBack')}</SecondaryButton>}
      </div>
      <SpecsProblemNotice problem={problem} />
      <Work {...props} />
      <Parts {...props} plan={plan} mayPlan={answer.mayPlan} />
      <Cases {...props} />
      <Code answer={answer} />
      <Earlier earlier={answer.earlier} />
    </section>
  )
}

/** Opens the History beside the text, where the plan stands, and goes to it. */
export function showRetirement(frame: ReturnType<typeof useDocumentFrame>): void {
  frame?.reveal('history')
  requestAnimationFrame(() => {
    const plan = document.querySelector<HTMLElement>('[data-retirement]')
    plan?.scrollIntoView({ block: 'start' })
    plan?.focus({ preventScroll: true })
  })
}

type Open = { kind: 'plan' } | { kind: 'answer'; answer: AnswerKind; plan: RetirementPlan } | { kind: 'work'; work: OpenWork }

export interface RetirementPanelProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  documentId: string
  me: string
  /** The feature is retired: its panel shows also while the switch is off. */
  retired: boolean
  /** The feature was retired or brought back by what the person did here. */
  onMoved(): void
  /** What was read of it; null while nothing is known. */
  onRead?(answer: FeatureRetirement | null): void
}

export function RetirementPanel({ client, orgId, orgSlug, projectId, projectKey, documentId, me, retired, onMoved, onRead }: RetirementPanelProps) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const frame = useDocumentFrame()
  const on = useFlag(RETIREMENT_FLAG, orgId) || retired
  const [answer, setAnswer] = useState<FeatureRetirement | null>(null)
  const [unread, setUnread] = useState<RetirementProblem | null>(null)
  const [isRead, setRead] = useState(false)
  const [open, setOpen] = useState<Open | null>(null)
  // what the person did here; somebody else's answer to it makes the line untrue ("It waits for the approval")
  const [told, setTold] = useState<{ words: string; stand: string } | null>(null)
  const said = told && answer && told.stand === planStand(answer) ? told.words : null
  const saidLine = useRef<HTMLParagraphElement>(null)
  const round = useRef(0)
  const params = { orgId, documentId }
  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const found = await client.call('specs.retirement.get', { params: { orgId, documentId } })
      if (mine !== round.current) return
      setAnswer(found)
      setRead(true)
      setUnread(null)
    } catch (error) {
      if (mine !== round.current) return
      setRead(true)
      const why = retirementProblem(error)
      // a document that is gone, or that they may no longer read, is for the page itself to say
      setUnread(why.gone || why.notAllowed ? null : why)
      if (why.gone || why.notAllowed) setAnswer(null)
    }
  }, [client, orgId, documentId])
  const { busy, problem, run } = useOneAction((error) => {
    const why = retirementProblem(error)
    if (why.stale) void read()
    return why
  })
  useEffect(() => {
    if (!on) return
    void read()
    return () => {
      round.current += 1
    }
  }, [on, read])
  useProjectEvents(orgId, on ? projectId : null, () => void read())
  // the button that was pressed may be gone with what it did
  useEffect(() => {
    if (!said) return
    saidLine.current?.focus()
    // the tab that holds it may only just open
    if (document.activeElement !== saidLine.current) focusSoon(() => saidLine.current)
  }, [said])
  const tell = useRef(onRead)
  tell.current = onRead
  useEffect(() => tell.current?.(answer), [answer])

  const show = (dialog: Open) => {
    setTold(null)
    setOpen(dialog)
  }
  const isInMenu = useInDocumentMenu('retirement', [
    on && answer !== null && answer.plan === null && answer.mayPlan && { id: 'retire', group: 'danger', order: 5, icon: Archive, label: t('specs.retirement.start'), data: { 'data-retirement-start': '' }, onSelect: () => show({ kind: 'plan' }) },
  ])
  const waiting = on && answer?.mayDecide && answer.plan?.state === 'waiting' ? answer.plan : null
  useDocumentAlerts('retirement', [
    waiting && {
      id: `retirement-${waiting.id}`,
      weight: 60,
      kind: 'info',
      title: t('specs.retirement.waiting.title', { name: waiting.askedBy?.name ?? t('specs.members.unnamed'), day: day(waiting.retireOn) }),
      text: answer?.standsInFor ? t('specs.retirement.waiting.standIn', { name: answer.standsInFor }) : t('specs.retirement.waiting.you'),
      main: { label: t('specs.frame.alert.retirement.main'), onPress: () => showRetirement(frame) },
    },
  ], on && !isRead)

  if (!on) return null
  if (unread && !answer) return <SpecsProblemNotice problem={unread} onRetry={() => void read()} />
  if (!answer) return <div data-answer-waits="" />

  const done = (now: FeatureRetirement, words: string) => {
    // an answer that is under way was asked for before this
    round.current += 1
    setAnswer(now)
    setOpen(null)
    setTold({ words: t(words), stand: planStand(now) })
    // where it is said
    frame?.reveal('history')
    if ((now.plan?.state === 'retired') !== retired) onMoved()
  }
  const act = (action: () => Promise<FeatureRetirement>, words: string) => {
    setTold(null)
    void run(async () => done(await action(), words))
  }
  const dialog = { client, params, answer, onClose: () => setOpen(null), onDone: done, onStale: () => void read() }
  return (
    <>
      <div role="status" data-press-result="" className="empty:hidden">
        {said && <p ref={saidLine} tabIndex={-1} className="rounded-md border border-border bg-accent-tint px-3 py-2 text-label-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-retirement-said="">{said}</p>}
      </div>
      <RetirementView
        orgSlug={orgSlug}
        projectKey={projectKey}
        me={me}
        answer={answer}
        busy={busy}
        problem={problem}
        hasNoStart={isInMenu}
        onPlan={() => show({ kind: 'plan' })}
        onAnswer={(kind) => answer.plan && show({ kind: 'answer', answer: kind, plan: answer.plan })}
        onDecide={(work) => show({ kind: 'work', work })}
        onMakeItems={(parts) => act(() => client.call('specs.retirement.makeItems', { params, body: { parts } }), 'specs.retirement.said.items')}
        onDeprecate={(ids) =>
          act(async () => {
            await client.call('specs.testCases.bulk', { params: { orgId, projectId }, body: { ids, status: 'deprecated' } })
            return client.call('specs.retirement.get', { params })
          }, 'specs.retirement.said.deprecated')
        }
      />
      {open?.kind === 'plan' && <PlanDialog {...dialog} projectId={projectId} />}
      {open?.kind === 'answer' && <AnswerDialog {...dialog} plan={open.plan} kind={open.answer} />}
      {open?.kind === 'work' && <WorkDialog {...dialog} work={open.work} />}
    </>
  )
}
