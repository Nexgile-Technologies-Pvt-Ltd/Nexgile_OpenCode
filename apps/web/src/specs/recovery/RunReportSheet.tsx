/**
 * WHL-5: one line of the report beside the list (`?sheet=line:<id>`): what each side says and where it stands, what the documents say for now,
 * why it stands where it stands, and what a person can do: decide it with a reason, ask somebody, give it another place, take a decision back.
 * After a decision the agent can write it on the page as a suggestion, when the person ticked that; nobody's page changes by itself.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, ArrowUpToLine, Bot, CodeXml, FileText, NotebookText, SquareCheckBig, type LucideIcon } from 'lucide-react'
import { createIdempotencyKey, RECOVERY_REPORT_COSTS, RECOVERY_REPORT_LIMITS, type RecoveryReport, type RecoveryReportCost, type RecoveryReportLine } from '@nexgile/platform-client'
import { decidedWords, isOnlyPlaces, sideWords } from '@nexgile/spec-model/run-report-words'
import { formatDate } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { PeopleNotRead } from '../components/lists-not-read'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SheetLink, SideSheet } from '../components/SideSheet'
import { passTo, type SheetRef } from '../components/sheet-address'
import { SPECS_AREA, SPECS_FIELD, SPECS_LINK, SPECS_LINK_ACTION } from '../components/specs-styles'
import { useSendOf } from '../hooks/use-send'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { openPointPath } from '../paths'
import { useProjectMembers } from '../project-people'
import type { RecoveryProblem } from './model'
import { usePersonName } from './parts'
import { answersOf, elsewhereHref, isDecidedHere, lineOf, linesOf, moved, nextOpen, othersOf, pageHref, pageId, pageOfLine, reportProblem, sideHref, type Answer, type RunReportStore } from './run-report'
import { ChangeState, ELSEWHERE, LineChip, lineSheet, useCostWords, useStateWords, type LinePlace } from './RunReportLines'

const L = RECOVERY_REPORT_LIMITS
const K = 'specs.recovery.report'
const SIDE_ICONS: Record<RecoveryReportLine['sides'][number]['who'], LucideIcon> = { file: FileText, ticket: SquareCheckBig, code: CodeXml, page: NotebookText, agent: Bot }

export interface LineSheetProps {
  sheet: SheetRef
  /** Null: the report has no such line (any more). */
  line: RecoveryReportLine | null
  report: RecoveryReport
  place: LinePlace
  org: { orgId: string }
  projectId: string
  client: SpecsClient
  store: RunReportStore
  isQueued: boolean
  notChanged: RecoveryProblem | null
  /** What the page says after something was done. */
  onSaid(words: string): void
}

function Section({ title, children, ...data }: { title: string; children: ReactNode; [data: `data-${string}`]: string | undefined }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2" {...data}>
      <h3 id={id} className="text-label font-semibold">{title}</h3>
      {children}
    </section>
  )
}

/** What says something, as a link where it opens: beside the page, or on its own host. */
function SideName({ name, href }: { name: string; href: ReturnType<typeof sideHref> }) {
  const words = <bdi>{name}</bdi>
  const link = `min-w-0 wrap-anywhere ${SPECS_LINK}`
  if (!href) return <span className="min-w-0 wrap-anywhere">{words}</span>
  return href.isOutside ? <a href={href.href} target="_blank" rel="noopener noreferrer nofollow" className={link} data-report-source="">{words}</a> : <ShellLink href={href.href} className={link} data-report-source="">{words}</ShellLink>
}

export function LineSheet(props: LineSheetProps) {
  const { sheet, line, report } = props
  if (!line) return <SideSheet sheet={sheet} title="" is="missing" />
  const all = (['differs', 'nobody'] as const).flatMap((g) => Object.values(linesOf(report.lines, g)).flat())
  const at = all.findIndex((l) => l.id === line.id)
  const neighbour = (l: RecoveryReportLine | undefined) => (l ? lineSheet(l.id) : null)
  return (
    <SideSheet sheet={sheet} title={<span dir="auto" title={line.title}>{line.title}</span>} beside={<LineChip kind={line.kind} />} before={neighbour(all[at - 1])} after={neighbour(all[at + 1])}>
      {/* the words that somebody typed belong to one line */}
      <LineBody key={line.id} {...props} line={line} />
    </SideSheet>
  )
}

function LineBody({ line, report, place, org, projectId, client, store, isQueued, notChanged, onSaid }: LineSheetProps & { line: RecoveryReportLine }) {
  const { t } = useTranslation()
  const costWords = useCostWords()
  const may = (what: RecoveryReport['allowed'][number]) => report.allowed.includes(what)
  const { page, now, about } = line
  const link = pageHref(line, place, report.runId)
  const why = costWords(line)
  const main = line.sameAs === null ? null : lineOf(report, line.sameAs)
  const others = othersOf(report.lines, line)
  // the sentence of a page that waits gets an answer of its own, also where another line asks the same
  const canDecide = isDecidedHere(line) && (main === null || line.does === 'waiting')
  return (
    <div className="flex min-w-0 flex-col gap-6 p-5 text-label-sm" data-report-sheet={line.id}>
      <header className="flex min-w-0 flex-col gap-1.5">
        <p dir="auto" className="text-label-lg font-semibold wrap-anywhere">{line.title}</p>
        {page && (
          <p className="text-foreground/70 wrap-anywhere" data-report-page="">
            {link === null ? t(`${K}.pageGone`, { page: page.title }) : <ShellLink href={link} className={SPECS_LINK}>{t(`${K}.onPage`, { page: page.title })}</ShellLink>}
            {!page.isGone && page.documentId === null && `. ${t(line.does === 'waiting' && line.state !== 'decided' && may('decide') ? `${K}.pageTakes` : `${K}.pageWaits`)}`}
          </p>
        )}
        {!page && about && <p className="text-foreground/70 wrap-anywhere">{t(`${K}.foundIn`, { part: about })}</p>}
      </header>
      {line.sides.length > 0 && (
        <Section title={t(`${K}.sides`)}>
          <ul role="list" className="grid min-w-0 gap-2 sm:grid-cols-2">
            {line.sides.map((side, i) => {
              const [Icon, href] = [isOnlyPlaces(side) ? SIDE_ICONS.file : SIDE_ICONS[side.who], sideHref(side, place)]
              const name = sideWords(side, { t: (key, values) => t(key, values) })
              return (
                <li key={i} className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-sunken p-3" data-report-side={side.who}>
                  <p className="flex min-w-0 items-start gap-1.5 font-medium">
                    <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />
                    <SideName name={name} href={href} />
                  </p>
                  {/* the places that the agent names are its words: each opens where it can */}
                  {!isOnlyPlaces(side) ? <p dir="auto" className="whitespace-pre-line wrap-anywhere">{side.says ?? t(`${K}.saysNothing`)}</p> : null}
                  {side.places && (
                    <ul role="list" className="flex min-w-0 flex-col gap-1" data-report-places={side.places.length}>
                      {side.places.map((p) => <li key={p.name} className="min-w-0"><SideName name={p.name} href={sideHref({ file: p.fileId ? { id: p.fileId, version: null, passage: null } : null, url: p.url }, place)} /></li>)}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
        </Section>
      )}
      {now && <p className="wrap-anywhere" data-report-now=""><span className="font-medium">{t(`${K}.forNow`)}</span> <bdi>{now}</bdi></p>}
      {line.state !== 'open' && <Said {...{ line, report, place, store, isQueued, notChanged, onSaid }} />}
      {line.does !== 'decide' && line.does !== 'waiting' && line.state !== 'decided' && (
        <p className="wrap-anywhere" data-report-elsewhere={line.does}>
          {t(ELSEWHERE[line.does].says)}{' '}
          <ShellLink href={elsewhereHref(line, place, report.runId)} className={SPECS_LINK}>{t(ELSEWHERE[line.does].to)}</ShellLink>
        </p>
      )}
      {main && <AsksTheSame {...{ line, main, store, onSaid }} mayOrder={may('order')} />}
      {canDecide && line.state !== 'decided' && may('decide') && <Decide {...{ line, report, store, onSaid }} />}
      {others.length > 0 && <Others lines={others} />}
      {canDecide && line.state !== 'decided' && may('ask') && <Ask {...{ line, org, projectId, client, store, onSaid }} />}
      {!may('decide') && line.state !== 'decided' && <p className="text-foreground/70" data-report-reader="">{t(`${K}.reader`)}</p>}
      {!main && line.state === 'open' && (may('order') ? <Place {...{ line, report, store, why }} /> : why && <Section title={t(`${K}.place.title`)}><p className="wrap-anywhere"><bdi>{why}</bdi></p></Section>)}
    </div>
  )
}

/** Of a line that another one stands for: that one, where it is decided, and the way out when the agent was wrong. */
function AsksTheSame({ line, main, store, mayOrder, onSaid }: { line: RecoveryReportLine; main: RecoveryReportLine; store: RunReportStore; mayOrder: boolean; onSaid(words: string): void }) {
  const { t } = useTranslation()
  const send = useSendOf(reportProblem, () => void store.read())
  const takeApart = () =>
    void send.send(async () => {
      await store.order({ line: line.id, version: line.version, apart: true })
      onSaid(t(`${K}.same.isApart`))
    })
  return (
    <div className="flex min-w-0 flex-col items-start gap-2 rounded-lg border border-border p-3" data-report-same-as={main.id}>
      <p className="wrap-anywhere">{t(line.does === 'decide' ? `${K}.same.settled` : `${K}.same.asks`)}</p>
      <SheetLink sheet={lineSheet(main.id)} className={`wrap-anywhere ${SPECS_LINK}`}><span dir="auto">{main.title}</span></SheetLink>
      {mayOrder && <SecondaryButton disabled={send.busy} onClick={takeApart} data-report-apart="">{t(`${K}.same.apart`)}</SecondaryButton>}
      <SpecsProblemNotice problem={send.problem} />
    </div>
  )
}

/** The other places in which the same is asked: each opens for what it says, and can be taken out. */
function Others({ lines }: { lines: readonly RecoveryReportLine[] }) {
  const { t } = useTranslation()
  const stateWords = useStateWords()
  return (
    <Section title={t(`${K}.same.title`)} data-report-others={String(lines.length)}>
      <p className="text-foreground/70">{t(lines.some((l) => l.does !== 'decide' && l.state !== 'decided') ? `${K}.same.eachPage` : `${K}.same.once`)}</p>
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
        {lines.map((l) => (
          <li key={l.id} className="flex min-w-0 flex-col gap-0.5 py-2" data-report-other={l.id} data-report-state={l.state}>
            <SheetLink sheet={lineSheet(l.id)} className={`wrap-anywhere ${SPECS_LINK}`}><span dir="auto">{l.title}</span></SheetLink>
            {(l.page || l.state !== 'open') && <span className="text-foreground/70 wrap-anywhere">{[l.page && t(`${K}.onPage`, { page: l.page.title }), stateWords(l)].filter(Boolean).join('. ')}</span>}
          </li>
        ))}
      </ul>
    </Section>
  )
}

/** Whom somebody asked, or what was decided with who and why, and what became of it on the page. */
function Said({ line, report, place, store, isQueued, notChanged, onSaid }: Pick<LineSheetProps, 'report' | 'place' | 'store' | 'isQueued' | 'notChanged' | 'onSaid'> & { line: RecoveryReportLine }) {
  const { t } = useTranslation()
  const person = usePersonName()
  const send = useSendOf(reportProblem, () => void store.read())
  const heading = useRef<HTMLDivElement>(null)
  const { asked, decision: d, change } = line
  // the button of the decision went with it
  useEffect(() => {
    if (isFocusLost()) heading.current?.focus({ preventScroll: true })
  }, [])
  // what a line that asks the same settled is taken back there
  const mayTakeBack = report.allowed.includes('decide') && isDecidedHere(line) && (line.sameAs === null || line.does === 'waiting') && d?.where !== 'chat'
  const back = () =>
    void send.send(async () => {
      await store.decide({ line: line.id, seen: line.seen, choice: 'open' }, createIdempotencyKey())
      onSaid(t(`${K}.said.open`))
    })
  const next = nextOpen(report, line.id)
  const link = pageHref(line, place, report.runId)
  return (
    <div ref={heading} tabIndex={-1} className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-border bg-accent-tint p-3 outline-none" data-report-decision={d ? (d.choice ?? 'elsewhere') : 'asked'}>
      {asked && <p className="wrap-anywhere">{t(`${K}.asked`, { name: person(asked.person), day: formatDate(asked.at) })}</p>}
      {d && (
        <>
          <p className="font-medium wrap-anywhere"><bdi>{decidedWords(d, { t: (key, values) => t(key, values) })}</bdi></p>
          {d.why && <p className="wrap-anywhere"><bdi>{d.why}</bdi></p>}
          <p className="text-foreground/70 wrap-anywhere">{[d.at && t(`${K}.decided.byOn`, { name: person(d.by), day: formatDate(d.at) }), d.where !== 'here' && t(`${K}.decided.where.${d.where}`)].filter(Boolean).join(' ')}</p>
        </>
      )}
      {d && <ChangeState line={line} isQueued={isQueued} />}
      {d && change?.state === 'done' && change.suggested > 0 && link !== null && <ShellLink href={link} className={`w-fit ${SPECS_LINK}`} data-report-change-open="">{t(`${K}.change.open`)}</ShellLink>}
      <SpecsProblemNotice problem={notChanged} />
      {d && d.text !== null && !isQueued && change?.state !== 'working' && !(change?.state === 'done') && report.allowed.includes('decide') && <Suggest line={line} store={store} again={change?.state === 'failed'} />}
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        {next && report.allowed.includes('decide') && <PrimaryButton onClick={() => passTo(lineSheet(next.id))} data-report-next="">{t(`${K}.act.next`)}</PrimaryButton>}
        {mayTakeBack && <SecondaryButton disabled={send.busy} onClick={back} data-report-back="">{t(asked ? `${K}.act.askBack` : `${K}.act.takeBack`)}</SecondaryButton>}
        {line.point !== null && <ShellLink href={openPointPath(place.orgSlug, place.projectKey, line.point)} className={SPECS_LINK} data-report-point={line.point}>{t(`${K}.act.point`)}</ShellLink>}
      </div>
      <SpecsProblemNotice problem={send.problem} />
    </div>
  )
}

/** The pages on which the agent can write what is decided. */
function PageChoice({ id, pages, value, onChange }: { id: string; pages: RecoveryReportLine['pages']; value: string; onChange(page: string): void }) {
  const { t } = useTranslation()
  if (pages.length < 2) return null
  return (
    <select id={id} aria-label={t(`${K}.change.which`)} className={`${SPECS_FIELD} max-w-full truncate`} value={value} onChange={(e) => onChange(e.target.value)} data-report-change-page="">
      {pages.map((p) => <option key={pageId(p)} value={pageId(p)}>{p.title}</option>)}
    </select>
  )
}

/** A decision that is on no page yet: the agent can still write or suggest it there. */
function Suggest({ line, store, again }: { line: RecoveryReportLine; store: RunReportStore; again: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const [page, setPage] = useState('')
  const one = line.pages.find((p) => pageId(p) === page) ?? line.pages[0]
  if (!one) return null
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <PageChoice id={id} pages={line.pages} value={pageId(one)} onChange={setPage} />
      <button type="button" className={`text-start wrap-anywhere ${SPECS_LINK_ACTION} pointer-coarse:min-h-11`} onClick={() => store.change(line.id, one)} data-report-suggest="">{t(again ? `${K}.change.again` : one.documentId === null ? `${K}.change.write` : `${K}.change.now`, { page: one.title })}</button>
    </div>
  )
}

function Decide({ line, report, store, onSaid }: { line: RecoveryReportLine; report: RecoveryReport; store: RunReportStore; onSaid(words: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const send = useSendOf(reportProblem, () => void store.read())
  const answers = answersOf(line, (key, values) => t(key, values))
  const [chosen, setChosen] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [why, setWhy] = useState('')
  const [isTouched, setTouched] = useState(false)
  // without a page of its own the line could be about any of them: nobody finds a suggestion on a page that was only the first one
  const [withPage, setWithPage] = useState(pageOfLine(line) !== null)
  const [page, setPage] = useState('')
  // the same press sent again, after an answer that was lost, decides once
  const key = useRef<{ of: string; key: string } | null>(null)
  const answer = answers.find((a) => a.id === chosen) ?? null
  const own = text.trim()
  const fault = !answer ? t(`${K}.decide.choose`) : answer.id === 'other' && own === '' ? t(`${K}.decide.missing`) : null
  const target = line.pages.find((p) => pageId(p) === page) ?? pageOfLine(line) ?? line.pages[0]
  const decide = (a: Answer, goesOn: boolean) =>
    send.send(async () => {
      const body = { line: line.id, seen: line.seen, choice: a.choice, ...(a.optionId ? { optionId: a.optionId } : a.id === 'other' ? { text: own } : {}), ...(why.trim() ? { why: why.trim() } : {}) }
      const of = JSON.stringify(body)
      if (key.current?.of !== of) key.current = { of, key: createIdempotencyKey() }
      const next = nextOpen(report, line.id)
      await store.decide(body, key.current.key)
      if (withPage && target && !a.isInPage) store.change(line.id, target)
      onSaid(t(`${K}.said.decided`, { title: line.title }))
      if (goesOn && next) passTo(lineSheet(next.id))
    })
  const press = (goesOn: boolean) => {
    setTouched(true)
    if (fault !== null || !answer) return void document.getElementById(answer ? `${id}-text` : `${id}-${answers[0]!.id}`)?.focus()
    void decide(answer, goesOn)
  }
  const isFaulty = isTouched && fault !== null
  return (
    <form className="flex min-w-0 flex-col gap-3" onSubmit={(e) => { e.preventDefault(); press(false) }} data-report-decide="">
      <fieldset className="flex min-w-0 flex-col gap-1" aria-describedby={isFaulty ? `${id}-fault` : undefined}>
        <legend className="mb-1.5 text-label font-semibold">{t(`${K}.decide.title`)}</legend>
        {answers.map((a) => (
          <label key={a.id} htmlFor={`${id}-${a.id}`} className="flex min-w-0 items-start gap-2.5 rounded-lg border border-border px-3 py-2.5 has-checked:border-accent has-checked:bg-accent-tint">
            <input id={`${id}-${a.id}`} type="radio" name={`${id}-answer`} className="mt-0.5 size-4 shrink-0 accent-accent-solid" checked={chosen === a.id} disabled={send.busy} onChange={() => setChosen(a.id)} data-report-answer={a.id} />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium wrap-anywhere"><bdi>{a.label}</bdi>{a.isRecommended && <span className="font-normal text-foreground/70"> {t(`${K}.answer.recommended`)}</span>}</span>
              {a.says && <span className="line-clamp-3 text-foreground/70 wrap-anywhere"><bdi>{a.says}</bdi></span>}
            </span>
          </label>
        ))}
      </fieldset>
      {chosen === 'other' && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-text`} className="font-medium">{t(`${K}.decide.text`)}</label>
          <textarea id={`${id}-text`} dir="auto" rows={2} className={SPECS_AREA} value={text} maxLength={L.decisionChars} disabled={send.busy} aria-invalid={isFaulty || undefined} aria-describedby={isFaulty ? `${id}-fault` : undefined} onChange={(e) => setText(e.target.value)} data-report-text="" />
        </div>
      )}
      {isFaulty && <p id={`${id}-fault`} role="alert" className="text-destructive">{fault}</p>}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-why`} className="font-medium">{t(`${K}.decide.why`)}</label>
        <textarea id={`${id}-why`} dir="auto" rows={2} className={SPECS_AREA} value={why} maxLength={L.whyChars} disabled={send.busy} onChange={(e) => setWhy(e.target.value)} data-report-why-field="" />
      </div>
      {target && !answer?.isInPage && (
        <div className="flex min-w-0 flex-col gap-2">
          <label className="flex min-w-0 items-start gap-2.5 pointer-coarse:min-h-11">
            <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-accent-solid" checked={withPage} disabled={send.busy} onChange={(e) => setWithPage(e.target.checked)} data-report-with-page="" />
            <span className="min-w-0 wrap-anywhere">{line.pages.length === 1 ? t(target.documentId === null ? `${K}.change.tickWrite` : `${K}.change.tick`, { page: target.title }) : t(`${K}.change.tickSome`)}</span>
          </label>
          {withPage && <PageChoice id={`${id}-page`} pages={line.pages} value={pageId(target)} onChange={setPage} />}
        </div>
      )}
      <SpecsProblemNotice problem={send.problem} />
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <PrimaryButton type="submit" disabled={send.busy} data-report-save="">{t(send.busy ? `${K}.decide.saving` : `${K}.act.decide`)}</PrimaryButton>
        {nextOpen(report, line.id) && <SecondaryButton disabled={send.busy} onClick={() => press(true)} data-report-save-next="">{t(`${K}.act.decideNext`)}</SecondaryButton>}
      </div>
    </form>
  )
}

function Ask({ line, org, projectId, client, store, onSaid }: Pick<LineSheetProps, 'org' | 'projectId' | 'client' | 'store' | 'onSaid'> & { line: RecoveryReportLine }) {
  const { t } = useTranslation()
  const id = useId()
  const send = useSendOf(reportProblem, () => void store.read())
  const members = useProjectMembers(client, org.orgId, projectId)
  const people = members.filter((m) => !m.accountDeleted).map((m) => ({ id: m.userId, name: m.displayName ?? t('specs.members.unnamed') }))
  const first = line.mayKnow
  // who may know it stands first, also while the list of the others is on its way
  const all = first ? [{ id: first.id, name: first.name ?? t('specs.members.unnamed') }, ...people.filter((p) => p.id !== first.id)] : people
  const [picked, setPicked] = useState('')
  const personId = picked || (first?.id ?? '')
  const askedId = line.asked?.person.id
  const ask = () => {
    const person = all.find((p) => p.id === personId)
    if (!person) return void document.getElementById(`${id}-person`)?.focus()
    void send.send(async () => {
      await store.ask({ asks: [{ line: line.id, seen: line.seen, personId: person.id }] }, createIdempotencyKey())
      onSaid(t(`${K}.said.asked`, { name: person.name }))
    })
  }
  return (
    <Section title={t(line.asked ? `${K}.ask.other` : `${K}.ask.title`)} data-report-ask="">
      <p className="text-foreground/70">{t(`${K}.ask.how`)}</p>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <label htmlFor={`${id}-person`} className="sr-only">{t(`${K}.ask.whom`)}</label>
        <select id={`${id}-person`} className={`${SPECS_FIELD} max-w-72 min-w-40 flex-1 truncate`} value={personId} disabled={send.busy} onChange={(e) => setPicked(e.target.value)} data-report-person="">
          <option value="" disabled>{t(`${K}.ask.choose`)}</option>
          {all.map((p) => <option key={p.id} value={p.id}>{p.id === first?.id ? t(`${K}.ask.mayKnow`, { name: p.name }) : p.name}</option>)}
        </select>
        <SecondaryButton disabled={send.busy || (askedId !== undefined && askedId === personId)} onClick={ask} data-report-ask-send="">{t(send.busy ? `${K}.ask.sending` : `${K}.ask.send`)}</SecondaryButton>
      </div>
      <PeopleNotRead client={client} orgId={org.orgId} projectId={projectId} />
      <SpecsProblemNotice problem={send.problem} />
    </Section>
  )
}

/** Why the line stands where it stands, and what a person changes about it. */
function Place({ line, report, store, why }: { line: RecoveryReportLine; report: RecoveryReport; store: RunReportStore; why: string | null }) {
  const { t } = useTranslation()
  const id = useId()
  const send = useSendOf(reportProblem, () => void store.read())
  const [isOpen, setOpen] = useState(false)
  const [costs, setCosts] = useState<readonly RecoveryReportCost[]>(line.costs)
  const [reason, setReason] = useState(line.reason ?? '')
  const { open } = linesOf(report.lines, line.group)
  const at = open.findIndex((l) => l.id === line.id)
  const move = (to: 'first' | 'up' | 'down') => {
    const body = moved(open, line, to)
    if (body && !send.busy) void send.send(async () => void (await store.order(body)))
  }
  const save = () =>
    void send.send(async () => {
      await store.order({ line: line.id, version: line.version, costs: RECOVERY_REPORT_COSTS.filter((c) => costs.includes(c)), reason: reason.trim() || null })
      setOpen(false)
      document.getElementById(`${id}-change`)?.focus()
    })
  const step = (to: 'first' | 'up' | 'down', Icon: LucideIcon, isOut: boolean) => (
    <SecondaryButton key={to} className="gap-1.5" aria-disabled={isOut || send.busy || undefined} onClick={() => !isOut && move(to)} data-report-move={to}><Icon aria-hidden="true" className="size-4 shrink-0" />{t(`${K}.place.${to}`)}</SecondaryButton>
  )
  return (
    <Section title={t(`${K}.place.title`)} data-report-place={String(at + 1)}>
      <p className="wrap-anywhere" data-report-place-why=""><bdi>{why ?? t(`${K}.place.guessed`)}</bdi> {line.weighedBy && <span className="text-foreground/70">{t(`${K}.place.by.${line.weighedBy}`)}</span>}</p>
      <p role="status" className="text-foreground/70">{t(line.isMoved ? `${K}.place.movedAt` : `${K}.place.at`, { place: at + 1, count: open.length })}</p>
      <div className="flex min-w-0 flex-wrap gap-2">
        {step('first', ArrowUpToLine, at <= 0)}
        {step('up', ArrowUp, at <= 0)}
        {step('down', ArrowDown, at >= open.length - 1)}
      </div>
      <button id={`${id}-change`} type="button" aria-expanded={isOpen} className={`w-fit ${SPECS_LINK_ACTION} pointer-coarse:min-h-11`} onClick={() => setOpen(!isOpen)} data-report-costs="">{t(`${K}.place.change`)}</button>
      {isOpen && (
        <form className="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-3" onSubmit={(e) => { e.preventDefault(); save() }}>
          <fieldset className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
            <legend className="mb-1 font-medium">{t(`${K}.place.costs`)}</legend>
            {RECOVERY_REPORT_COSTS.map((c) => (
              <label key={c} className="flex items-center gap-2 pointer-coarse:min-h-11"><input type="checkbox" className="size-4 accent-accent-solid" checked={costs.includes(c)} disabled={send.busy} onChange={(e) => setCosts(e.target.checked ? [...costs, c] : costs.filter((x) => x !== c))} data-report-cost={c} />{t(`${K}.cost.${c}`)}</label>
            ))}
          </fieldset>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-reason`} className="font-medium">{t(`${K}.place.reason`)}</label>
            <input id={`${id}-reason`} dir="auto" autoComplete="off" className={SPECS_FIELD} value={reason} maxLength={L.reasonChars} disabled={send.busy} onChange={(e) => setReason(e.target.value)} data-report-reason="" />
          </div>
          <SecondaryButton type="submit" className="w-fit" disabled={send.busy} data-report-costs-save="">{t(`${K}.place.save`)}</SecondaryButton>
        </form>
      )}
      <SpecsProblemNotice problem={send.problem} />
    </Section>
  )
}
