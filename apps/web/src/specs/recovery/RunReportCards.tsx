/**
 * WHL-5: beside the lines of the report: what was written, each number a way to its list; what is missing; what was left out on purpose; and what
 * comes next, each with what it costs and one button. Nothing of it starts, is sent or costs anything before a person pressed that button.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FlaskConical, History, MessageSquareQuote, Network, RefreshCw, Users, type LucideIcon } from 'lucide-react'
import { createIdempotencyKey, PAST_WORK_LIMITS, type AutomationOfferId, type PagesToTake, type RecoveryReport, type RecoveryReportMissing, type SpecProjectDetail } from '@nexgile/platform-client'
import { leftOutFiles, leftOutWords, missingWords } from '@nexgile/spec-model/run-report-words'
import { formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { useKnownSession } from '../../shell/session'
import { GET_STARTED_SOURCE } from '../agent/chat/get-started'
import { FirstWeek, FirstWeekSaid, switchOnFirstWeek, useFirstWeek, type FirstWeekAnswer } from '../automations/FirstWeek'
import { about as aboutMoney } from '../automations/offers-model'
import { PeopleNotRead } from '../components/lists-not-read'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_LINK } from '../components/specs-styles'
import { useSendOf } from '../hooks/use-send'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { usePastNext } from '../items/past/use-past-next'
import { designPath, featuresPath, knowledgePath, pastWorkPath, projectSettingsPath, recoveryPath, ruleReasonsPath, takeOverPath } from '../paths'
import { mayChangeFeatures, projectAllows } from '../permissions'
import { useProjectMembers } from '../project-people'
import { budgetOffered, isAtWork } from '../rule-reasons/model'
import { draftFlagsOn, draftTestCasesWithAgent, openChatWithSkill } from '../tests/draft-with-agent'
import { Buttons } from './dialogs'
import { Card } from './ProductTreeCards'
import type { RecoveryProblem } from './model'
import { askable, reportProblem, sayOf, type RunReportStore } from './run-report'
import type { LinePlace } from './RunReportLines'
import { ModelsDid } from './WorkModel'

const K = 'specs.recovery.report'

/** Where the pages of the run are read: beside what they rest on; for whoever sees a part of the project where features are. */
const pagesHref = (report: RecoveryReport, place: LinePlace) => (report.isPart ? featuresPath(place.orgSlug, place.projectKey) : takeOverPath(place.orgSlug, place.projectKey, { run: report.runId }))

export function WhatWasWritten({ report, place }: { report: RecoveryReport; place: LinePlace }) {
  const { t } = useTranslation()
  const { written: w, checked, minutes, costUsd } = report
  const say = sayOf((key, values) => t(key, values))
  const n = (key: string, count: number) => t(`${K}.${key}`, { count, formatted: formatNumber(count) })
  const pages = pagesHref(report, place)
  const run = recoveryPath(place.orgSlug, place.projectKey, report.runId)
  const rows: { name: string; words: string; href: string }[] = [
    { name: 'features', words: [n('row.pages', w.features), n('row.requirements', w.requirements)].join(', '), href: pages },
    { name: 'criteria', words: w.edges > 0 ? t(`${K}.row.criteria`, { criteria: formatNumber(w.criteria), edges: formatNumber(w.edges) }) : formatNumber(w.criteria), href: pages },
    ...(w.designs > 0 ? [{ name: 'designs', words: n('row.pages', w.designs), href: pages }] : []),
    ...(w.products > 0 ? [{ name: 'products', words: n('row.pages', w.products), href: pages }] : []),
    ...(w.parts !== null ? [{ name: 'map', words: n('row.parts', w.parts), href: designPath(place.orgSlug, place.projectKey) }] : []),
    ...(checked && checked.all > 0 ? [{ name: 'checked', words: t(`${K}.numbers.agree`, { agree: formatNumber(checked.agree + checked.decided), all: formatNumber(checked.all) }), href: run }] : []),
    ...(minutes !== null || costUsd !== null ? [{ name: 'cost', words: [minutes === null ? null : t(`${K}.minutes`, { count: minutes, formatted: formatNumber(minutes) }), costUsd === null ? null : say.money(costUsd)].filter(Boolean).join(', '), href: run }] : []),
  ]
  return (
    <Card title={t(`${K}.numbers.title`)} data-report-written="">
      <dl className="flex min-w-0 flex-col divide-y divide-border text-label-sm">
        {rows.map(({ name, words, href }) => (
          <div key={name} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 first:pt-0 last:pb-0 pointer-coarse:min-h-11 pointer-coarse:py-0">
            <dt className="text-foreground/70">{t(`${K}.row.name.${name}`)}</dt>
            <dd className="ms-auto min-w-0 text-end font-medium wrap-anywhere"><ShellLink href={href} className={`${SPECS_LINK} decoration-border hover:text-accent pointer-coarse:inline-block pointer-coarse:py-3.5`} data-report-number={name}>{words}</ShellLink></dd>
          </div>
        ))}
      </dl>
      {w.gone > 0 && <p className="text-label-sm text-foreground/70" data-report-gone={w.gone}>{n('gone', w.gone)}</p>}
      {report.models && <ModelsDid did={report.models} newProduct={report.newProduct} />}
    </Card>
  )
}

/** What nobody wrote or checked, each with the way to where a person goes on with it. */
export function WhatIsMissing({ report, place }: { report: RecoveryReport; place: LinePlace }) {
  const { t } = useTranslation()
  if (report.missing.length === 0) return null
  const say = sayOf((key, values) => t(key, values))
  const run = recoveryPath(place.orgSlug, place.projectKey, report.runId)
  const to: Record<RecoveryReportMissing, string> = {
    areas_waiting: `${run}&show=waiting`,
    areas_failed: `${run}&show=failed`,
    repositories: projectSettingsPath(place.orgSlug, place.projectKey, 'repositories'),
    files: knowledgePath(place.orgSlug, place.projectKey),
    rules: run,
    cases: pagesHref(report, place),
    flags: pagesHref(report, place),
    sections: pagesHref(report, place),
  }
  return (
    <Card title={t(`${K}.missing.title`)} data-report-missing={report.missing.length}>
      <ul role="list" className="flex min-w-0 flex-col gap-1.5 text-label-sm pointer-coarse:gap-0">
        {report.missing.map((m) => <li key={m.what} className="min-w-0"><ShellLink href={to[m.what]} className={`wrap-anywhere ${SPECS_LINK} pointer-coarse:block pointer-coarse:py-3.5`} data-report-missing-of={m.what}>{missingWords(m, say)}</ShellLink></li>)}
      </ul>
    </Card>
  )
}

export function WhatWasLeftOut({ report, place }: { report: RecoveryReport; place: LinePlace }) {
  const { t } = useTranslation()
  if (report.leftOut.length === 0) return null
  const say = sayOf((key, values) => t(key, values))
  return (
    <Card title={t(`${K}.leftOut.title`)} data-report-left-out={report.leftOut.length}>
      <ul role="list" className="flex min-w-0 flex-col gap-1.5 text-label-sm text-foreground/80">
        {report.leftOut.map((l, i) => (
          <li key={i} className="min-w-0 wrap-anywhere" data-report-left={l.why}>
            <bdi>{leftOutWords(l, say)}</bdi>{!report.newProduct && '.'}
            {/* a product without code has none, nor a plan that stands only in a document */}
            {!report.newProduct && l.files > 0 && <> <ShellLink href={recoveryPath(place.orgSlug, place.projectKey, report.runId)} className={`${SPECS_LINK} decoration-border`}>{leftOutFiles(l.files, say)}</ShellLink></>}
            {l.names.length > 0 && <span className="text-foreground/70"> (<bdi>{l.names.join(', ')}</bdi>)</span>}
          </li>
        ))}
      </ul>
    </Card>
  )
}

// ---- what comes next ----

interface NextProps {
  report: RecoveryReport
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  store: RunReportStore
  /** The pages of the run; null: not read yet. */
  pages: PagesToTake | null
  /** They could not be read, and how they are read again. */
  pagesProblem: RecoveryProblem | null
  readPages(): void
  onSaid(words: string): void
}

function NextRow({ icon: Icon, name, words, price, busy = false, start, note, onStart }: { icon: LucideIcon; name: string; words: string; price: string | null; busy?: boolean; start?: string; note?: ReactNode; onStart(button: HTMLElement): void }) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-col gap-1.5 py-2.5" data-report-next-step={name}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <Icon aria-hidden="true" className="size-4 shrink-0 text-secondary" />
        <span className="min-w-0 flex-1 basis-40 wrap-anywhere">{words}</span>
        {price && <span className="text-foreground/70" data-report-price="">{price}</span>}
        <SecondaryButton className="min-h-8 px-2.5 py-1 text-label-sm pointer-coarse:min-h-11" disabled={busy} onClick={(e) => onStart(e.currentTarget)} aria-label={t(`${K}.actionOf`, { action: start ?? t(`${K}.next.start`), title: words })} data-report-start={name}>{start ?? t(`${K}.next.start`)}</SecondaryButton>
      </div>
      {note}
    </li>
  )
}

/** Titles that the request to the agent names; the others it finds itself. */
const NAMED = 10
/** The pages of the run that somebody took over: only these have an address that a test can be about. */
const takenOf = (pages: PagesToTake | null): string[] => (pages?.items ?? []).flatMap((p) => (p.state === 'taken' && p.documentType === 'feature' ? [p.title] : []))

function DraftTests({ report, org, project, pages, pagesProblem, readPages }: NextProps) {
  const { t } = useTranslation()
  const [isEarly, setEarly] = useState(false)
  const { criteria } = report.written
  if (criteria === 0 || !projectAllows(project, 'document.edit') || !draftFlagsOn(org.orgId)) return null
  const taken = takenOf(pages)
  const isUnread = pages === null && pagesProblem !== null
  const start = (from: Element) => {
    if (isUnread) return readPages()
    if (taken.length === 0) return setEarly(true)
    const names = formatList(taken.slice(0, NAMED).map((title) => `"${title}"`))
    const request = t(report.newProduct ? `${K}.next.testsRequestNew` : `${K}.next.testsRequest`, { count: taken.length, pages: taken.length > NAMED ? t(`${K}.next.testsMore`, { pages: names, count: taken.length - NAMED }) : names })
    void draftTestCasesWithAgent({ orgId: org.orgId, projectId: project.id, request, from })
  }
  return (
    <NextRow
      icon={FlaskConical} name="tests" words={t(`${K}.next.tests`, { count: criteria, formatted: formatNumber(criteria) })} price={report.testsUsd === null ? null : t(`${K}.next.price`, { cost: aboutMoney(report.testsUsd) })} busy={pages === null && !isUnread} onStart={start}
      note={isUnread ? <SpecsProblemNotice problem={pagesProblem} onRetry={readPages} /> : isEarly && <p role="status" className="ps-7 text-foreground/70 wrap-anywhere" data-report-tests-early="">{t(`${K}.next.testsEarly`)} <ShellLink href={takeOverPath(org.slug, project.key, { run: report.runId })} className={SPECS_LINK}>{t(`${K}.act.read`)}</ShellLink></p>}
    />
  )
}

function SendQuestions({ report, org, project, client, store, onSaid }: NextProps) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const { session } = useKnownSession()
  const me = session?.user.id
  const lines = useMemo(() => askable(report.lines), [report.lines])
  if (lines.length === 0 || !report.allowed.includes('ask')) return null
  // nobody sends a question to themselves: what the reader may know waits for their answer, unless it is all there is
  const others = lines.filter((l) => l.mayKnow?.id !== me)
  const sent = others.length > 0 ? others : lines
  const names = [...new Set(others.flatMap((l) => l.mayKnow?.name ?? []))]
  const n = { count: sent.length, formatted: formatNumber(sent.length) }
  return (
    <>
      <NextRow icon={Users} name="questions" words={names.length > 0 && names.length <= 3 ? t(`${K}.next.questionsTo`, { ...n, people: formatList(names) }) : t(`${K}.next.questions`, n)} price={t(`${K}.next.free`)} onStart={() => setOpen(true)} />
      {isOpen && <QuestionsDialog {...{ lines: sent, me, org, project, client, store, onSaid }} onClose={() => setOpen(false)} />}
    </>
  )
}

/** Who gets which question, before any is sent. */
function QuestionsDialog({ lines, me, org, project, client, store, onSaid, onClose }: Pick<NextProps, 'org' | 'project' | 'client' | 'store' | 'onSaid'> & { lines: ReturnType<typeof askable>; me: string | undefined; onClose(): void }) {
  const { t } = useTranslation()
  const send = useSendOf(reportProblem, () => void store.read())
  const members = useProjectMembers(client, org.orgId, project.id)
  // as they were when the dialog opened: one that somebody else decides meanwhile does not change what is read here
  const [own] = useState(lines)
  const [to, setTo] = useState<ReadonlyMap<string, string>>(() => new Map(own.map((l) => [l.id, l.mayKnow && l.mayKnow.id !== me ? l.mayKnow.id : ''])))
  const unnamed = t('specs.members.unnamed')
  const people = new Map([...own.flatMap((l) => (l.mayKnow ? [[l.mayKnow.id, l.mayKnow.name ?? unnamed] as const] : [])), ...members.filter((m) => !m.accountDeleted).map((m) => [m.userId, m.displayName ?? unnamed] as const)])
  const asks = own.flatMap((l) => (to.get(l.id) ? [{ line: l.id, seen: l.seen, personId: to.get(l.id)! }] : []))
  const [isTouched, setTouched] = useState(false)
  const submit = () => {
    setTouched(true)
    if (asks.length === 0) return
    void send.send(async () => {
      await store.ask({ asks }, createIdempotencyKey())
      onSaid(t(`${K}.said.sent`, { count: asks.length, formatted: formatNumber(asks.length) }))
      onClose()
    })
  }
  return (
    <SettingsDialog name="report-questions" title={t(`${K}.questions.title`)} description={<p>{t(`${K}.questions.how`)}</p>} wide="lg" scrollBody busy={send.busy} onClose={onClose} onSubmit={submit} actions={<Buttons busy={send.busy} onClose={onClose} save={t(`${K}.questions.send`, { count: asks.length, formatted: formatNumber(asks.length) })} />}>
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border text-label-sm">
        {own.map((l) => (
          <li key={l.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5" data-report-question={l.id}>
            <span dir="auto" id={`ask-${l.id}`} className="min-w-0 flex-1 basis-60 font-medium wrap-anywhere">{l.title}</span>
            <select aria-label={t(`${K}.ask.whom`)} aria-describedby={`ask-${l.id}`} className={`${SPECS_FIELD} max-w-60 min-w-36 flex-1 truncate`} disabled={send.busy} value={to.get(l.id)} onChange={(e) => setTo(new Map(to).set(l.id, e.target.value))} data-report-question-to="">
              <option value="">{t(`${K}.questions.nobody`)}</option>
              {[...people].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </li>
        ))}
      </ul>
      {isTouched && asks.length === 0 && <p role="alert" className="text-label-sm text-destructive">{t(`${K}.questions.choose`)}</p>}
      <PeopleNotRead client={client} orgId={org.orgId} projectId={project.id} />
      <SpecsProblemNotice problem={send.problem} />
    </SettingsDialog>
  )
}

function StayInStep({ report, org, project, client }: NextProps) {
  const { t } = useTranslation()
  const [round, setRound] = useState(0)
  const [answers, setAnswers] = useState<readonly FirstWeekAnswer[]>([])
  return (
    <>
      <OffersRow key={round} {...{ report, org, project, client }} onDone={(said) => { setAnswers(said); setRound(round + 1) }} />
      {answers.length > 0 && <li className="py-2.5"><FirstWeekSaid answers={answers} orgSlug={org.slug} projectKey={project.key} />{answers.every((a) => a.problem === null) && <span className="sr-only" role="status">{t(`${K}.next.on`)}</span>}</li>}
    </>
  )
}

function OffersRow({ org, project, client, onDone }: Pick<NextProps, 'report' | 'org' | 'project' | 'client'> & { onDone(answers: readonly FirstWeekAnswer[]): void }) {
  const { t } = useTranslation()
  const lines = useFirstWeek(client, org.orgId, project.id, true)
  const [chosen, setChosen] = useState<ReadonlySet<AutomationOfferId> | null>(null)
  const [isBusy, setBusy] = useState(false)
  if (lines.length === 0) return null
  const month = lines.reduce<number | null>((all, l) => (all === null || l.month.cost.usd === null ? null : all + l.month.cost.usd), 0)
  const close = () => setChosen(null)
  const submit = async () => {
    if (!chosen || chosen.size === 0 || isBusy) return
    setBusy(true)
    const answers = await switchOnFirstWeek(client, { orgId: org.orgId, projectId: project.id }, chosen)
    setBusy(false)
    onDone(answers)
  }
  return (
    <>
      <NextRow icon={RefreshCw} name="in-step" words={t(`${K}.next.inStep`)} price={month === null ? null : t(`${K}.next.month`, { cost: aboutMoney(month) })} onStart={() => setChosen(new Set(lines.map((l) => l.id)))} />
      {chosen && (
        <SettingsDialog name="report-in-step" title={t(`${K}.next.inStep`)} wide="lg" scrollBody busy={isBusy} onClose={close} onSubmit={() => void submit()} actions={<Buttons busy={isBusy} onClose={close} save={t(`${K}.next.switchOn`, { count: chosen.size })} />}>
          <FirstWeek lines={lines} chosen={chosen} busy={isBusy} onChoose={setChosen} />
        </SettingsDialog>
      )}
    </>
  )
}

/**
 * PAS-2: the documents say what the product does; its history also says what was built, and when. Offered until somebody lets it be read; then it
 * says that it goes on, that it waits, or how many finished items wait to be taken over.
 */
function ListPastWork({ org, project, client }: NextProps) {
  const { t } = useTranslation()
  const next = usePastNext(mayChangeFeatures(project), client, org.orgId, project.id)
  if (next === null || next.is === 'read') return null
  const open = (start: boolean) => navigateShell(pastWorkPath(org.slug, project.key, { start }))
  if (next.is === 'offer') return <NextRow icon={History} name="past-work" words={t('specs.pastWork.offer')} price={t(`${K}.next.atMost`, { cost: aboutMoney(PAST_WORK_LIMITS.budgetUsd) })} onStart={() => open(true)} />
  const words = next.is === 'items' ? t('specs.pastWork.next.items', { count: next.count, number: formatNumber(next.count) }) : t(next.is === 'paused' ? 'specs.project.waits.pastWork.goOn' : 'specs.pastWork.next.reading')
  return <NextRow icon={History} name="past-work" words={words} price={null} start={t('common.open')} onStart={() => open(false)} />
}

/** SOU-5: the pages say what holds; the tickets and change requests say why. Offered once pages of the run are pages of the project, while a requirement was not compared. */
function CompareReasons({ org, project, client, pages }: NextProps) {
  const { t } = useTranslation()
  const [mostUsd, setMostUsd] = useState<number | null>(null)
  const mayAsk = projectAllows(project, 'document.edit')
  const [orgId, projectId] = [org.orgId, project.id]
  const taken = takenOf(pages).length
  useEffect(() => {
    if (!mayAsk) return
    let isCurrent = true
    // unread it is not offered here: the page of the reasons has its own button
    client.call('specs.ruleReasons.get', { params: { orgId, projectId } }).then((now) => isCurrent && setMostUsd(now.rules.waiting > 0 && now.allowed.includes('compare') && !isAtWork(now.check) ? budgetOffered(now) : null), () => {})
    return () => {
      isCurrent = false
    }
  }, [mayAsk, client, orgId, projectId, taken])
  if (mostUsd === null) return null
  return <NextRow icon={MessageSquareQuote} name="rule-reasons" words={t('specs.ruleReasons.offer')} price={t(`${K}.next.atMost`, { cost: aboutMoney(mostUsd) })} onStart={() => navigateShell(ruleReasonsPath(org.slug, project.key, null, { start: true }))} />
}

/** The pages of a new product are its requirements: Get started goes on where they end. */
function GoOnWithDesign({ report, org, project }: NextProps) {
  const { t } = useTranslation()
  if (report.isPart || report.written.features === 0 || !projectAllows(project, 'document.edit') || !draftFlagsOn(org.orgId)) return null
  return <NextRow icon={Network} name="design" words={t(`${K}.next.design`)} price={null} onStart={(from) => void openChatWithSkill({ orgId: org.orgId, projectId: project.id, request: t(`${K}.next.designRequest`), source: GET_STARTED_SOURCE, from })} />
}

export function WhatComesNext(props: NextProps) {
  const { t } = useTranslation()
  // each row says itself whether there is something to start; without any the card has nothing to say
  const [list, setList] = useState<HTMLUListElement | null>(null)
  const [isEmpty, setEmpty] = useState(true)
  useEffect(() => {
    if (!list) return
    const look = () => setEmpty(list.children.length === 0)
    look()
    const observer = new MutationObserver(look)
    observer.observe(list, { childList: true })
    return () => observer.disconnect()
  }, [list])
  return (
    <div className={isEmpty ? 'hidden' : 'contents'} data-print-hide="">
      <Card title={t(`${K}.next.title`)} data-report-next="">
        <ul ref={setList} role="list" className="flex min-w-0 flex-col divide-y divide-border text-label-sm">
          {props.report.newProduct && <GoOnWithDesign {...props} />}
          <DraftTests {...props} />
          {/* what looks at code or asks why it is as it is has nothing to do in a product without any: each of its pages says who asked for what */}
          {!props.report.newProduct && <ListPastWork {...props} />}
          {!props.report.newProduct && <CompareReasons {...props} />}
          <SendQuestions {...props} />
          {!props.report.newProduct && <StayInStep {...props} />}
        </ul>
      </Card>
    </div>
  )
}
