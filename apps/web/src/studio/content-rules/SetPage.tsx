/**
 * One ready set of rules for a law, `?set=gdpr` (SAF-8, docs/agents/rules-for-laws.md): each rule with its place in the law, what is there for it, the
 * question that only a person can answer, how it stands, and what in the records of the connected Runtimes proves it. Beside them who has looked through
 * the set, and the report for an auditor.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import {
  asksPerson, findLawSet, isOlderEdition, type LawRule, type LawSetId, type ProofId, proofIn, PROOFS_OF_RUNS, SET_ANSWERS, SET_LIMITS, SET_RULE_STATES, type SetAnswerWord, type SetRuleState, stricterElsewhere, type WrittenRules,
} from '@nexgile/agent-spec/content-rules'
import type { PlatformClient, StudioContentRulesPage, StudioRuleSetArea, StudioRulesReportFormat } from '@nexgile/platform-client'
import { browserTimeZone, formatDate, formatDateTime, formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { saveBlobAs } from '../../settings/audit-export'
import { fileNameOf } from '../../specs/demands/model'
import { consolePath } from '../all-runtimes/words'
import { LINK, Problem } from '../changes/parts'
import { BADGE, Switch } from '../judges/parts'
import { CARD, SECTION_TITLE } from '../layout'
import { LABEL, useStep, WordsField } from '../release/parts'
import { useUnsentFields } from '../unsent'
import { Card, type CardProps, ChangeDialog, placeOf, Refused, SMALL_BUTTON } from './parts'
import { type Rules, withAnswer, withLawyer } from './rules'
import { numberOfDraft, TurnDialog } from './Sets'
import { personIn, type RuleNow, rulesNow, type SetsSeen } from './use-sets'
import { differenceLines, nameOr, setTitle } from './words'

const TONES: Record<SetRuleState, string> = {
  kept: 'bg-success-tint text-success', not_kept: 'bg-destructive-tint text-destructive', needs_answer: 'bg-info-tint text-info', not_ours: 'bg-fill-selected text-secondary', not_known: 'bg-fill-selected text-secondary',
}
const State = ({ state }: { state: SetRuleState }) => {
  const { t } = useTranslation()
  return <span className={`${BADGE} ${TONES[state]}`} data-set-state={state}>{t(`studio.contentRules.sets.state.${state}`)}</span>
}

/** Areas that one table shows before somebody asks for all of them. */
const AREAS_SHOWN = 10

export interface SetPageProps extends CardProps {
  id: LawSetId
  client: Pick<PlatformClient, 'download'>
  orgId: string
  page: StudioContentRulesPage
  sets: SetsSeen
}

export function SetPage({ id, rules, edit, client, orgId, page, sets }: SetPageProps) {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  const law = findLawSet(id)
  const isOn = rules.sets?.[id] !== undefined
  const lines = rulesNow(id, rules, sets.outside)
  useEffect(() => heading.current?.focus(), [id])
  return (
    <div className="flex min-w-0 flex-col gap-4" data-rules-set-page={id} data-on={isOn} data-seen={sets.seen ? '' : undefined}>
      <div className="flex min-w-0 flex-col gap-1">
        <h2 id="rules-set" ref={heading} tabIndex={-1} className={SECTION_TITLE}>{setTitle(t, id)}</h2>
        <p className="text-label-sm text-secondary wrap-anywhere">{t(`studio.contentRules.sets.of.${id}.law`)}. {t(`studio.contentRules.sets.of.${id}.about`)}</p>
      </div>
      {sets.error !== null && <Problem error={sets.error} onRetry={sets.again} />}
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)]">
        <section aria-labelledby="rules-set" className={CARD}>
          <ol role="list" className="flex min-w-0 flex-col">
            {lines.map((line, at) => <OneRule key={line.rule.id} id={id} line={line} number={at + 1} rules={rules} edit={isOn ? edit : null} page={page} sets={sets} />)}
          </ol>
        </section>
        <div className="flex min-w-0 flex-col gap-4 max-lg:order-first">
          <InShort id={id} rules={rules} edit={edit} page={page} sets={sets} lines={lines} />
          <Lawyer id={id} rules={rules} edit={isOn ? edit : null} page={page} sets={sets} asOf={law.asOf} />
          <Report id={id} client={client} orgId={orgId} page={page} />
        </div>
      </div>
    </div>
  )
}

function InShort({ id, rules, edit, page, sets, lines }: CardProps & Pick<SetPageProps, 'id' | 'page' | 'sets'> & { lines: readonly RuleNow[] }) {
  const { t } = useTranslation()
  const [turned, setTurned] = useState<'turn' | 'newer' | null>(null)
  const about = useId()
  const set = rules.sets?.[id]
  const counts = SET_RULE_STATES.map((state) => [state, lines.filter((line) => line.state === state).length] as const).filter(([, count]) => count > 0)
  return (
    <Card title={t('studio.contentRules.sets.inShort')} name="set-in-short">
      <div className="flex min-w-0 items-start gap-3">
        <Switch name={id} isOn={set !== undefined} label={setTitle(t, id)} isLocked={!edit} describedBy={about} onChange={() => setTurned('turn')} />
        <p id={about} dir="auto" className="min-w-0 text-label-sm wrap-anywhere">{!set ? t('studio.contentRules.sets.isOff') : set.at ? t('studio.contentRules.sets.onSince', { name: nameOr(t, personIn(sets, page, set.by)), time: formatDate(set.at) }) : t('studio.contentRules.sets.inUse')}</p>
      </div>
      <dl className="flex min-w-0 flex-wrap gap-x-4 gap-y-2" data-set-counts="">
        {counts.map(([state, count]) => <div key={state} className="flex items-center gap-1.5 text-label-sm"><dt><State state={state} /></dt><dd className="tabular-nums" data-set-count={state}>{formatNumber(count)}</dd></div>)}
      </dl>
      {set && isOlderEdition(id, set) && (
        <Notice tone="info">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <span>{t('studio.contentRules.sets.newer')}</span>
            {edit && <SecondaryButton onClick={() => setTurned('newer')} className={SMALL_BUTTON} data-set-newer="">{t('studio.contentRules.sets.seeNewer')}</SecondaryButton>}
          </div>
        </Notice>
      )}
      <p className="text-label-sm text-secondary">{t('studio.contentRules.sets.noAdvice')}</p>
      {edit && turned && <TurnDialog id={id} rules={rules} edit={edit} number={numberOfDraft(page)} isNewer={turned === 'newer'} onClose={() => setTurned(null)} />}
    </Card>
  )
}

// ── one rule ─────────────────────────────────────────────────────────────────

interface RuleProps extends Pick<SetPageProps, 'id' | 'rules' | 'edit' | 'page' | 'sets'> {
  line: RuleNow
  number: number
}

function OneRule({ id, line, number, rules, edit, page, sets }: RuleProps) {
  const { t } = useTranslation()
  const { rule, state, why, where } = line
  const word = (what: string) => t(`studio.contentRules.sets.of.${id}.${rule.id}.${what}`)
  const answer = rules.sets?.[id]?.answers?.[rule.id]
  const asks = asksPerson(rule) && (rule.held.by === 'person' || state === 'needs_answer' || answer !== undefined)
  return (
    <li className="flex min-w-0 flex-col gap-2 border-t border-border py-4 first:border-t-0 first:pt-0 last:pb-0" data-set-rule={rule.id} data-state={state}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <h3 className="min-w-0 font-medium wrap-anywhere">{number}. {word('title')}</h3>
        <State state={state} />
      </div>
      <p className="text-label-sm text-secondary wrap-anywhere">{word('law')} <a href={rule.url} target="_blank" rel="noreferrer noopener" className={`${LINK} underline underline-offset-2`} data-set-law="">{rule.place}</a></p>
      <p className="text-label-sm wrap-anywhere">{word('here')}</p>
      {why !== null && state !== 'needs_answer' && <p dir="auto" className="text-label-sm wrap-anywhere" data-set-why={why}>{t(`studio.contentRules.sets.why.${why}`, { where: formatList(where), days: 'least' in rule.held ? formatNumber(rule.held.least) : '' })}</p>}
      {rule.held.by === 'texts' && <Stricter id={id} rules={rules} adds={rule.held.adds} />}
      {asks && <Question id={id} rule={rule} words={word('ask')} where={state === 'needs_answer' ? where : []} rules={rules} edit={edit} page={page} sets={sets} />}
      <Proof rule={rule} areas={sets.seen?.areas ?? null} />
    </li>
  )
}

/** Something else asks for more: that holds, and nobody wonders why. */
function Stricter({ id, rules, adds }: { id: LawSetId; rules: Rules; adds: Parameters<typeof stricterElsewhere>[2] }) {
  const { t } = useTranslation()
  if (!rules.sets?.[id]) return null
  const lines = stricterElsewhere(rules as WrittenRules, id, adds)
  if (lines.length === 0) return null
  return (
    <div className="min-w-0 text-label-sm" data-set-stricter={lines.length}>
      <p>{t('studio.contentRules.sets.stricter', { count: lines.length })}</p>
      <ul role="list" className="mt-1 flex min-w-0 flex-col gap-0.5 text-secondary">
        {lines.map(({ asks, holds, because, ...of }, at) => {
          const [line] = differenceLines(t, [{ ...of, before: asks, after: holds }])
          const who = because.map((one) => (one === 'own' ? t('studio.contentRules.sets.ownRules') : setTitle(t, one)))
          return <li key={at} dir="auto" className="wrap-anywhere">{t('studio.contentRules.sets.stricterLine', { what: line!.what, holds: line!.after, asks: line!.before, who: who.length > 0 ? formatList(who) : t('studio.contentRules.sets.together') })}</li>
        })}
      </ul>
    </div>
  )
}

function Question({ id, rule, words, where, rules, edit, page, sets }: Pick<RuleProps, 'id' | 'rules' | 'edit' | 'page' | 'sets'> & { rule: LawRule; words: string; where: string[] }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const answer = rules.sets?.[id]?.answers?.[rule.id]
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5 rounded-lg bg-fill-selected px-3 py-2.5 text-label-sm" data-set-question={answer?.says ?? ''}>
      <p className="font-medium wrap-anywhere">{words}</p>
      {where.length > 0 && <p dir="auto" className="text-secondary wrap-anywhere">{t('studio.contentRules.sets.why.not_compared', { where: formatList(where) })}</p>}
      {answer && (
        <p dir="auto" className="whitespace-pre-line wrap-anywhere" data-set-answer={answer.says}>
          {t(`studio.contentRules.sets.says.${answer.says}`)}. {answer.words}{answer.at && <span className="block text-secondary">{t('studio.contentRules.sets.answeredBy', { name: nameOr(t, personIn(sets, page, answer.by)), time: formatDate(answer.at) })}</span>}
        </p>
      )}
      {edit && <SecondaryButton onClick={() => setOpen(true)} className={SMALL_BUTTON} aria-label={t(answer ? 'studio.contentRules.sets.changeAnswerOf' : 'studio.contentRules.sets.giveAnswerOf', { question: words })} data-set-give-answer="">{t(answer ? 'studio.contentRules.sets.changeAnswer' : 'studio.contentRules.sets.giveAnswer')}</SecondaryButton>}
      {edit && isOpen && <AnswerDialog id={id} rule={rule.id} question={words} was={answer} edit={edit} onClose={() => setOpen(false)} />}
    </div>
  )
}

function AnswerDialog({ id, rule, question, was, edit, onClose }: { id: LawSetId; rule: string; question: string; was: { says: SetAnswerWord; words?: string | undefined } | undefined; edit: NonNullable<CardProps['edit']>; onClose(): void }) {
  const { t } = useTranslation()
  const group = useId()
  const [says, setSays] = useState<SetAnswerWord | null>(was?.says ?? null)
  const { fields: { words }, type, forget } = useUnsentFields(placeOf(edit, 'answer', `${id}.${rule}`), { words: was?.words ?? '' })
  const [isMissing, setMissing] = useState(false)
  const change = () => {
    setMissing(says === null)
    return says && withAnswer(id, rule, { says, ...(words.trim() !== '' && { words: words.trim() }) })
  }
  return (
    <ChangeDialog name="answer" title={t('studio.contentRules.sets.answerTitle')} about={<p className="wrap-anywhere">{question}</p>} save={edit.save} change={change} forget={forget} onClose={onClose}>
      <fieldset className="flex min-w-0 flex-col gap-1" aria-describedby={isMissing && says === null ? `${group}-missing` : undefined}>
        <legend className={`${LABEL} mb-1`}>{t('studio.contentRules.sets.answer')}</legend>
        {SET_ANSWERS.map((one) => (
          <label key={one} className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 text-label-sm max-md:min-h-11">
            <input type="radio" name={group} value={one} checked={says === one} onChange={() => setSays(one)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-set-says={one} />{t(`studio.contentRules.sets.says.${one}`)}
          </label>
        ))}
        {isMissing && says === null && <p id={`${group}-missing`} role="alert" className="text-label-sm text-destructive" data-rules-problem="">{t('studio.contentRules.sets.answerMissing')}</p>}
      </fieldset>
      <WordsField name="answer" label={t('studio.contentRules.sets.answerWords')} hint={t('studio.contentRules.sets.answerHint')} value={words} onChange={(text) => type('words', text)} disabled={false} maxLength={SET_LIMITS.words} />
    </ChangeDialog>
  )
}

// ── what the records hold ────────────────────────────────────────────────────

function Proof({ rule, areas }: { rule: LawRule; areas: readonly StudioRuleSetArea[] | null }) {
  const { t } = useTranslation()
  const [showsAll, setShowsAll] = useState(false)
  const shown = showsAll ? areas : areas?.slice(0, AREAS_SHOWN)
  const test = <p className="text-secondary wrap-anywhere">{t('studio.contentRules.sets.test', { name: rule.test.name })} <code className="font-mono break-all">{rule.test.file}</code></p>
  return (
    <details className="group min-w-0 text-label-sm" data-set-proof="">
      <summary className={`${LINK} inline-flex min-h-9 cursor-pointer items-center max-md:min-h-11`}>{t(rule.proof.length > 0 ? 'studio.contentRules.sets.proofOpen' : 'studio.contentRules.sets.testOpen')}</summary>
      <div className="flex min-w-0 flex-col gap-2 pt-1">
        {rule.proof.length > 0 && areas !== null && (areas.length === 0 ? <p data-set-no-areas="">{t('studio.contentRules.sets.noAreas')}</p> : (
          <div className="min-w-0 overflow-x-auto rounded-lg border border-border outline-none focus-visible:ring-2 focus-visible:ring-accent" role="region" aria-label={t('studio.contentRules.sets.proofOpen')} tabIndex={0}>
            <table className="w-full border-collapse text-start">
              <thead>
                <tr className="text-secondary">
                  <th scope="col" className="px-2.5 py-2 text-start font-normal">{t('studio.contentRules.where.area')}</th>
                  {rule.proof.map((kind) => <th key={kind} scope="col" className="px-2.5 py-2 text-start font-normal">{t(`studio.contentRules.sets.proof.${kind}`)}</th>)}
                </tr>
              </thead>
              <tbody>
                {shown!.map((area) => (
                  <tr key={`${area.runtime.id} ${area.area}`} className="border-t border-border align-top" data-set-area={area.area}>
                    <th scope="row" dir="auto" className="px-2.5 py-2 text-start font-normal wrap-anywhere">{t('studio.contentRules.where.runtimeArea', { name: area.runtime.name, area: area.area })}</th>
                    {rule.proof.map((kind) => <ProofCell key={kind} kind={kind} area={area} />)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {shown?.some((area) => rule.proof.some((kind) => casesOf(kind, area) !== null)) && <p className="text-secondary" data-set-to-console="">{t('studio.allRuntimes.toConsole')}</p>}
        {areas !== null && rule.proof.length > 0 && areas.length > AREAS_SHOWN && (
          <button type="button" aria-expanded={showsAll} onClick={() => setShowsAll(!showsAll)} className={`${LINK} min-h-9 self-start`} data-set-all-areas="">
            {t(showsAll ? 'studio.contentRules.sets.fewerAreas' : 'studio.contentRules.sets.allAreas', { number: formatNumber(areas.length) })}
          </button>
        )}
        {test}
      </div>
    </details>
  )
}

/** Where the cases behind a proof are: in the Console of the Runtime, when its settings let Studio know the address. Studio itself has none of them. */
function casesOf(kind: ProofId, { runtime, area, proofs }: StudioRuleSetArea): string | null {
  if (runtime.console === null || !proofs || proofIn(kind, proofs).state !== 'there') return null
  const asked = kind === 'runs' ? 'time=all' : PROOFS_OF_RUNS.some((one) => one === kind) ? `proof=${kind}` : null
  return asked && consolePath(runtime.console, area, `runs?${asked}`)
}

function ProofCell({ kind, area }: { kind: ProofId; area: StudioRuleSetArea }) {
  const { t } = useTranslation()
  const { proofs, why } = area
  const [found, cases] = [proofs && proofIn(kind, proofs), casesOf(kind, area)]
  const state = found?.state ?? why ?? 'not_told'
  const says = found?.state === 'there' && t(kind === 'lists' ? 'studio.contentRules.sets.proofState.list' : 'studio.contentRules.sets.proofState.there', { number: formatNumber(found.count), first: found.first ? formatDate(found.first) : '', last: formatDate(found.last!) })
  return (
    <td className="px-2.5 py-2 wrap-anywhere" data-set-proof-of={kind} data-state={state}>
      {says ? cases === null ? says : <a href={cases} target="_blank" rel="noopener noreferrer" className={LINK} data-set-cases={kind}>{says}<span className="sr-only">{t('studio.allRuntimes.inConsole')}</span></a>
        : <span className="text-secondary">{t(`studio.contentRules.sets.proofState.${state}`)}</span>}
    </td>
  )
}

// ── beside the rules ─────────────────────────────────────────────────────────

/** Whether somebody of that profession has looked through the set. Until a name and a day stand here, nobody has. */
function Lawyer({ id, rules, edit, page, sets, asOf }: Pick<SetPageProps, 'id' | 'rules' | 'edit' | 'page' | 'sets'> & { asOf: string }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const lawyer = rules.sets?.[id]?.lawyer
  return (
    <Card title={t('studio.contentRules.sets.lawyer.title')} name="set-lawyer" aside={edit && <SecondaryButton onClick={() => setOpen(true)} className={SMALL_BUTTON} data-set-lawyer-open="">{t(lawyer ? 'studio.contentRules.change' : 'studio.contentRules.sets.lawyer.write')}</SecondaryButton>}>
      <p dir="auto" className="text-label-sm wrap-anywhere" data-set-lawyer={lawyer ? 'yes' : 'no'}>
        {lawyer ? t('studio.contentRules.sets.lawyer.yes', { name: lawyer.name, date: formatDate(`${lawyer.on}T12:00:00`) }) : t('studio.contentRules.sets.lawyer.no')}
        {lawyer?.at && <span className="block text-secondary">{t('studio.contentRules.sets.answeredBy', { name: nameOr(t, personIn(sets, page, lawyer.by)), time: formatDate(lawyer.at) })}</span>}
      </p>
      <p className="text-label-sm text-secondary">{t('studio.contentRules.sets.lawyer.asOf', { date: formatDate(`${asOf}T12:00:00`) })}</p>
      {edit && isOpen && <LawyerDialog id={id} was={lawyer} edit={edit} onClose={() => setOpen(false)} />}
    </Card>
  )
}

function LawyerDialog({ id, was, edit, onClose }: { id: LawSetId; was: { name: string; on: string } | undefined; edit: NonNullable<CardProps['edit']>; onClose(): void }) {
  const { t } = useTranslation()
  const field = useId()
  const { fields: { name, on }, type, forget } = useUnsentFields(placeOf(edit, 'lawyer', id), { name: was?.name ?? '', on: was?.on ?? '' })
  const [isTried, setTried] = useState(false)
  const today = new Date(serverNow()).toISOString().slice(0, 10)
  // both empty takes it out
  const isEmpty = name.trim() === '' && on === '' && was !== undefined
  const nameProblem = !isEmpty && name.trim() === '' ? t('studio.contentRules.sets.lawyer.nameMissing') : null
  const onProblem = isEmpty ? null : !/^\d{4}-\d\d-\d\d$/.test(on) ? t('studio.contentRules.sets.lawyer.dayMissing') : on > today ? t('studio.contentRules.sets.lawyer.dayToCome') : null
  const change = () => {
    setTried(true)
    return nameProblem || onProblem ? null : withLawyer(id, isEmpty ? null : { name: name.trim(), on })
  }
  const shown = (problem: string | null) => (isTried && problem ? { error: problem } : {})
  return (
    <ChangeDialog name="lawyer" title={t('studio.contentRules.sets.lawyer.title')} about={<p>{t('studio.contentRules.sets.lawyer.about')}</p>} save={edit.save} change={change} forget={forget} onClose={onClose}>
      <TextField id={`${field}-name`} label={t('studio.contentRules.sets.lawyer.name')} value={name} onChange={(event) => type('name', event.target.value)} maxLength={SET_LIMITS.name} {...shown(nameProblem)} />
      <TextField id={`${field}-on`} type="date" label={t('studio.contentRules.sets.lawyer.day')} value={on} onChange={(event) => type('on', event.target.value)} max={today} {...shown(onProblem)} />
    </ChangeDialog>
  )
}

/** Only of a version that somebody approved: a draft proves nothing. */
function Report({ id, client, orgId, page }: Pick<SetPageProps, 'id' | 'client' | 'orgId' | 'page'>) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep()
  const { newest } = page
  const isIn = (newest?.rules as Rules | undefined)?.sets?.[id] !== undefined
  const save = (format: StudioRulesReportFormat) => run(format, async () => {
    const res = await client.download('studio.contentRules.setReport', { params: { orgId, set: id }, query: { format, ...(format === 'pdf' && { timeZone: browserTimeZone() ?? 'UTC' }) } })
    saveBlobAs(await res.blob(), fileNameOf(res.headers.get('content-disposition'), `${id}.${format}`))
  })
  const button = (format: StudioRulesReportFormat, look: (label: ReactNode) => ReactNode) => look(<span className="inline-flex items-center gap-1.5"><Download aria-hidden="true" className="size-4" />{t(busy === format ? 'studio.contentRules.sets.report.making' : `studio.contentRules.sets.report.${format}`)}</span>)
  return (
    <Card title={t('studio.contentRules.sets.report.name')} name="set-report">
      <p className="text-label-sm text-secondary">{t('studio.contentRules.sets.report.about')}</p>
      {isIn ? (
        <>
          <p className="text-label-sm" data-set-report-of={newest!.version.number}>{t('studio.contentRules.sets.report.of', { number: newest!.version.number, time: formatDateTime(newest!.version.signed!.at) })}</p>
          <div className="flex min-w-0 flex-wrap gap-2" aria-live="polite">
            {button('pdf', (label) => <PrimaryButton onClick={() => void save('pdf')} disabled={busy !== null} aria-busy={busy === 'pdf'} className={SMALL_BUTTON} data-set-report="pdf">{label}</PrimaryButton>)}
            {button('json', (label) => <SecondaryButton onClick={() => void save('json')} disabled={busy !== null} aria-busy={busy === 'json'} className={SMALL_BUTTON} data-set-report="json">{label}</SecondaryButton>)}
          </div>
        </>
      ) : <p className="text-label-sm" data-set-report-of="">{t('studio.contentRules.sets.report.notYet')}</p>}
      <Refused error={error} />
    </Card>
  )
}
