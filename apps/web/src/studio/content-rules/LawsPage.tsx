/**
 * "Laws and standards", `?view=sets` (GRD-1, docs/agents/rules-for-laws.md): every ready set with its switch and how much of it is kept, and beside it what is
 * missing in this organisation, what brings the most first, each with the button that repairs it. `&set=` says which set the table is about.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { answerOfPoint, askedTogether, findLawSet, LAW_SET_IDS, type LawRule, type LawSetId, POINT_LISTS, type PointList, setsInUse, wordsOfBound, wordsOfFact, wordsOfPoint, wordsOfRule, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import type { StudioContentRulesPage } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatDate, formatList, formatNumber } from '../../format'
import { TextField } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem } from '../changes/parts'
import { BADGE, Segments, Switch } from '../judges/parts'
import { CARD, SECTION_TITLE } from '../layout'
import { studioContentRulesPath } from '../paths'
import { isFound, isLeftToYou, missingOf, type PointNow, pointsNow, proofLines, setKept, shareOf } from './laws'
import { Classes } from './Classes'
import { Card, type CardProps, Choice } from './parts'
import { AnswerDialog, Answered, type Opened, RuleButtons, RuleDialog, State } from './RuleParts'
import { numberOfDraft, TurnDialog } from './Sets'
import { personIn, type RuleNow, rulesNow, type SetsSeen } from './use-sets'
import { factWords, nameOr, setTitle } from './words'
import { useChoiceInAddress, useFindInAddress } from '../find-in-address'

export interface LawsProps extends CardProps {
  page: StudioContentRulesPage
  slug: string
  sets: SetsSeen
  /** Null: the first one that is on, or the first of all. */
  set: LawSetId | null
  /** The person may read the audit log, and so the papers for an assessor. */
  mayReport?: boolean
}

const BARS = { most: 'bg-success', some: 'bg-[color:var(--info-solid)]', few: 'bg-destructive' } as const

export function LawsPage({ rules, edit, page, slug, sets, set, mayReport = false }: LawsProps) {
  const open = set ?? setsInUse(rules as WrittenRules)[0] ?? LAW_SET_IDS[0]
  return (
    <div className="flex min-w-0 flex-col gap-4" data-laws="" data-seen={sets.seen ? '' : undefined}>
      <ul role="list" className="grid min-w-0 gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 15rem), 1fr))' }}>
        {LAW_SET_IDS.map((id) => <SetCard key={id} id={id} isOpen={id === open} rules={rules} edit={edit} page={page} slug={slug} sets={sets} />)}
      </ul>
      {sets.error !== null && <Problem error={sets.error} onRetry={sets.again} />}
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)]">
        <Missing key={open} id={open} rules={rules} edit={edit} page={page} slug={slug} sets={sets} />
        <div className="flex min-w-0 flex-col gap-4">
          {mayReport && (open === 'irap' || open === 'ism') && <ToPapers slug={slug} />}
          <Classes rules={rules} edit={null} slug={slug} />
          <Together rules={rules} />
          <ReadBy id={open} rules={rules} slug={slug} />
          {open !== 'fedramp' && <NotApproved />}
        </div>
      </div>
    </div>
  )
}

/** The way to what an assessor asks for (GRD-3), beside the two sets that it is about. */
function ToPapers({ slug }: { slug: string }) {
  const { t } = useTranslation()
  return (
    <Card title={t('studio.contentRules.papers.card')} name="papers">
      <p className="text-label-sm text-secondary">{t('studio.contentRules.papers.card.about')}</p>
      <ShellLink href={studioContentRulesPath(slug, { view: 'papers' })} className={`${LINK} inline-flex min-h-6 items-center self-start max-md:min-h-11`} {...{ 'data-laws-to-papers': '' }}>{t('studio.contentRules.papers.open')}</ShellLink>
    </Card>
  )
}

function SetCard({ id, isOpen, rules, edit, page, slug, sets }: Omit<LawsProps, 'set'> & { id: LawSetId; isOpen: boolean }) {
  const { t } = useTranslation()
  const [isTurning, setTurning] = useState(false)
  const about = useId()
  const isOn = rules.sets?.[id] !== undefined
  const lines = rulesNow(id, rules, sets.outside)
  const { kept, all } = setKept(id, lines, pointsNow(t, id, rules, lines, answerOfPoint))
  const share = shareOf({ kept, all })
  const name = setTitle(t, id)
  return (
    <li className={`flex min-w-0 flex-col gap-1.5 rounded-xl border bg-raised p-4 shadow-lift-1 ${isOpen ? 'border-accent' : 'border-border'}`} data-law={id} data-on={isOn} data-kept={kept} data-all={all} data-share={share}>
      <div className="flex min-w-0 items-start justify-between gap-3 max-md:items-center">
        <ShellLink href={studioContentRulesPath(slug, { view: 'sets', set: id })} aria-current={isOpen ? 'true' : undefined} className="inline-flex min-w-0 items-center font-semibold wrap-anywhere hover:text-accent max-md:min-h-11" {...{ 'data-law-open': id }}>{name}</ShellLink>
        <Switch name={id} isOn={isOn} label={name} isLocked={!edit} describedBy={about} onChange={() => setTurning(true)} />
      </div>
      <p id={about} className="text-label-sm text-secondary">{t('studio.contentRules.sets.laws.kept', { kept: formatNumber(kept), all: formatNumber(all) })}</p>
      <div aria-hidden="true" className="h-1.5 w-full overflow-hidden rounded-full bg-fill-selected"><div className={`h-full rounded-full ${BARS[share]}`} style={{ width: `${all === 0 ? 100 : (kept / all) * 100}%` }} /></div>
      {edit && isTurning && <TurnDialog id={id} rules={rules} edit={edit} number={numberOfDraft(page)} onClose={() => setTurning(false)} />}
    </li>
  )
}

// ── the table ────────────────────────────────────────────────────────────────

const TABS = ['missing', 'rules', 'points'] as const
type Tab = (typeof TABS)[number]

const HEAD = 'px-2.5 py-2 text-start font-normal'
const CELL = 'px-2.5 py-2.5 wrap-anywhere'
/** Words that a person made up may break anywhere, so a browser gives a column that has them hardly any room beside long texts: a word such as "Everybody" stood in two lines in Safari. */
const WORDS = `${CELL} min-w-32`
/** A table that rolls sideways inside of its card on a small screen. */
const Table = ({ name, heads, children }: { name: string; heads: string[]; children: ReactNode }) => (
  <div className="min-w-0 overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-accent" role="group" aria-label={name} tabIndex={0}>
    <table className="w-full min-w-[36rem] border-collapse text-start text-label-sm" aria-label={name}>
      <thead><tr className="text-secondary">{heads.map((head) => <th key={head} scope="col" className={HEAD}>{head}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>
)

function Missing({ id, rules, edit, page, slug, sets }: Omit<LawsProps, 'set'> & { id: LawSetId }) {
  const { t } = useTranslation()
  const [tab, setTab] = useChoiceInAddress<Tab>('tab', TABS, 'missing')
  const [typed, setTyped] = useFindInAddress('find')
  const [list, setList] = useChoiceInAddress<PointList | 'all'>('list', POINT_LISTS, 'all')
  const [opened, setOpened] = useState<{ rule: string; what: Opened } | null>(null)
  const heading = useId()
  const card = useRef<HTMLElement>(null)
  // the button that led to the points has gone with what stood before
  useEffect(() => { if (tab === 'points' && isFocusLost()) card.current?.querySelector<HTMLElement>('[data-rules-choice="laws-list"]')?.focus() }, [tab])
  const law = findLawSet(id)
  const name = setTitle(t, id)
  const isOn = rules.sets?.[id] !== undefined
  const lines = rulesNow(id, rules, sets.outside)
  const missing = missingOf(id, rules, lines)
  const points = pointsNow(t, id, rules, lines, answerOfPoint)
  const left = isOn ? points.filter(isLeftToYou).length : 0
  const about = opened && lines.find(({ rule }) => rule.id === opened.rule)
  const words = (key: string, count: number) => t(`studio.contentRules.sets.laws.tab.${key}`, { number: formatNumber(count) })
  const isIn = ({ rule }: RuleNow) => isFound(typed, [rule.place, t(wordsOfRule(id, rule, 'title')), t(wordsOfRule(id, rule, 'here')), ...(rule.points ?? []).map((point) => t(wordsOfPoint(id, point)))])
  const shownRules = (tab === 'missing' ? missing : lines).filter(isIn)
  const shownPoints = points.filter((point) => (list === 'all' || point.list === list) && isFound(typed, [point.id, point.title, ...point.rules.map(({ title }) => title)]))
  const count = tab === 'points' ? shownPoints.length : shownRules.length
  const title = t('studio.contentRules.sets.laws.missing', { name })
  const heads = [t('studio.contentRules.sets.laws.point'), t('studio.contentRules.sets.laws.words')]
  return (
    <section ref={card} aria-labelledby={heading} className={CARD} data-laws-set={id} data-tab={tab}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 id={heading} className={`${SECTION_TITLE} min-w-0`}>{title}</h2>
        <span className={`${BADGE} bg-fill-selected text-secondary`} data-laws-as-of="">{t('studio.contentRules.sets.laws.readAsOf', { date: formatDate(`${law.asOf}T12:00:00`) })}</span>
      </div>
      <Draft page={page} slug={slug} />
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
        <Segments<Tab>
          name="laws-tab" label={t('studio.contentRules.sets.laws.show')} value={tab} onChange={setTab}
          options={[['missing', words('missing', missing.length)], ['rules', words('rules', lines.length)], ...(points.length > 0 ? [['points', words('points', points.length)] as const] : [])]}
        />
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          {tab === 'points' && (
            <Choice<PointList | 'all'>
              name="laws-list" label={t('studio.contentRules.sets.laws.list')} value={list} onChange={setList}
              options={[['all', t('studio.contentRules.sets.laws.allLists')], ...POINT_LISTS.map((one) => [one, t('studio.contentRules.sets.laws.count', { what: t(`studio.contentRules.sets.period.list.${one}`), number: formatNumber(points.filter((point) => point.list === one).length) })] as const)]}
            />
          )}
          <TextField id={`${heading}-find`} type="search" label={t('studio.contentRules.sets.laws.search')} value={typed} maxLength={100} onChange={(event) => setTyped(event.target.value)} className="w-full" data-laws-search="" />
        </div>
      </div>
      <p role="status" className="sr-only">{t('studio.contentRules.sets.laws.found', { count, number: formatNumber(count) })}</p>
      {count === 0 ? <p className="text-label-sm" data-laws-nothing="">{t(tab !== 'missing' || typed.trim() !== '' ? 'studio.contentRules.sets.laws.foundNone' : left > 0 ? 'studio.contentRules.sets.laws.everyRule' : 'studio.contentRules.sets.laws.nothing')}</p>
        : tab === 'points' ? (
          <Table name={title} heads={[...heads, t('studio.contentRules.sets.laws.whose'), t('studio.contentRules.sets.report.state')]}>
            {shownPoints.map((point) => <PointRow key={point.id} id={id} point={point} rules={rules} edit={edit} page={page} sets={sets} />)}
          </Table>
        ) : (
          <Table name={title} heads={[...heads, t('studio.contentRules.sets.report.state'), t('studio.contentRules.sets.laws.proof')]}>
            {shownRules.map((line) => <RuleRow key={line.rule.id} id={id} line={line} brings={missing.find(({ rule }) => rule === line.rule)?.brings ?? null} rules={rules} edit={edit} sets={sets} onOpen={(what) => setOpened({ rule: line.rule.id, what })} />)}
          </Table>
        )}
      {tab === 'missing' && left > 0 && (
        <p className="text-label-sm" data-laws-left={left}>
          {t('studio.contentRules.sets.laws.left', { count: left, number: formatNumber(left) })}{' '}
          <button type="button" className={`${LINK} max-md:min-h-11`} onClick={() => { setList('yours'); setTyped(''); setTab('points') }} data-laws-left-show="">{t('studio.contentRules.sets.laws.leftShow')}</button>
        </p>
      )}
      {about && (
        <RuleDialog
          id={id} line={about} rules={rules} seen={sets.seen} edit={edit} slug={slug} open={opened.what} onOpen={(what) => setOpened({ rule: about.rule.id, what })} onClose={() => setOpened(null)}
          turn={(onClose) => edit && <TurnDialog id={id} rules={rules} edit={edit} number={numberOfDraft(page)} onClose={onClose} />}
        />
      )}
      <ShellLink href={studioContentRulesPath(slug, { set: id })} className={`${LINK} inline-flex min-h-6 items-center self-start text-label-sm max-md:min-h-11`} {...{ 'data-laws-whole': id }}>{t('studio.contentRules.sets.laws.whole')}</ShellLink>
    </section>
  )
}

/** A switch and an answer go into a draft, and somebody else has to approve it: without a word about it nobody would know. */
function Draft({ page: { draft }, slug }: { page: StudioContentRulesPage; slug: string }) {
  const { t } = useTranslation()
  if (draft?.version.state !== 'draft') return null
  return <p className="text-label-sm text-secondary" data-laws-draft={draft.version.number}>{t('studio.contentRules.sets.laws.draft', { number: draft.version.number })} <ShellLink href={studioContentRulesPath(slug)} className={LINK}>{t('studio.contentRules.sets.laws.toDraft')}</ShellLink></p>
}

/** The points that a rule meets. More than a few make a row that nobody reads. */
const POINTS_SHOWN = 3
function Points({ rule }: { rule: LawRule }) {
  const { t } = useTranslation()
  const points = rule.points ?? [rule.place]
  const more = points.length - POINTS_SHOWN
  return (
    <a href={rule.url} target="_blank" rel="noreferrer noopener" className={LINK} title={rule.place} data-set-law="">
      {points.slice(0, POINTS_SHOWN).join(', ')}{more > 0 && <span className="block">{t('studio.contentRules.sets.period.more', { count: more, number: formatNumber(more) })}</span>}
    </a>
  )
}

function RuleRow({ id, line, brings, rules, edit, sets, onOpen }: Pick<LawsProps, 'rules' | 'edit' | 'sets'> & { id: LawSetId; line: RuleNow; brings: number | null; onOpen(what: Opened): void }) {
  const { t } = useTranslation()
  const { rule, state } = line
  const lines = proofLines(t, id, rules, line, sets.seen).filter(Boolean)
  return (
    <tr className="border-t border-border align-top" data-laws-rule={rule.id} data-state={state} data-brings={brings ?? undefined}>
      <th scope="row" className={`${CELL} w-28 text-start font-normal`}><Points rule={rule} /></th>
      <td className={WORDS}>
        {t(wordsOfRule(id, rule, 'title'))}
        {brings !== null && findLawSet(id).points && <span className="block text-secondary">{t('studio.contentRules.sets.laws.brings', { count: brings, number: formatNumber(brings) })}</span>}
      </td>
      <td className={`${CELL} w-36`}><State state={state} /></td>
      <td className={WORDS} data-laws-proof="">
        {lines.map((words, at) => <span key={at} dir="auto" className={`block ${at > 0 ? 'text-secondary' : ''}`}>{words}</span>)}
        <RuleButtons id={id} line={line} rules={rules} edit={edit} onOpen={onOpen} />
      </td>
    </tr>
  )
}

function PointRow({ id, point: { id: point, list, title, rules: held, answer, state }, rules, edit, page, sets }: Omit<LawsProps, 'set' | 'slug'> & { id: LawSetId; point: PointNow }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  // a point that a rule meets is answered there
  const mayAnswer = edit !== null && rules.sets?.[id] !== undefined && list === 'yours' && held.length === 0
  return (
    <tr className="border-t border-border align-top" data-laws-point={point} data-list={list} data-state={state ?? undefined}>
      <th scope="row" className={`${CELL} w-28 text-start font-normal`}>{point}</th>
      <td className={WORDS}>
        {title}
        {held.length > 0 && <span className="block text-secondary">{t('studio.contentRules.sets.laws.byRules', { rules: formatList(held.map(({ title: words }) => words), { style: 'narrow' }) })}</span>}
        {answer && <Answered answer={answer} by={nameOr(t, personIn(sets, page, answer.by))} />}
      </td>
      <td className={WORDS}>{t(`studio.contentRules.sets.period.list.${list}`)}</td>
      <td className={`${CELL} w-44`}>
        {state === null ? <span className="text-secondary">{t('studio.contentRules.sets.laws.nothingToDo')}</span> : <State state={state} />}
        {state === 'outside' && <span className="block text-secondary">{t('studio.contentRules.sets.laws.outsideDo')}</span>}
        {mayAnswer && <button type="button" onClick={() => setOpen(true)} aria-label={t(answer ? 'studio.contentRules.sets.changeAnswerOf' : 'studio.contentRules.sets.giveAnswerOf', { question: `${point}, ${title}` })} className={`${LINK} block font-semibold max-md:min-h-11`} data-laws-answer="">{t(answer ? 'studio.contentRules.sets.changeAnswer' : 'studio.contentRules.sets.giveAnswer')}</button>}
        {mayAnswer && isOpen && <AnswerDialog id={id} rule={answerOfPoint(point)} question={`${point}: ${title}`} was={answer} needsReason edit={edit} onClose={() => setOpen(false)} />}
      </td>
    </tr>
  )
}

// ── beside the table ─────────────────────────────────────────────────────────

/** Two sets want another number of the same: the strictest holds, and here stands who asked for it. */
function Together({ rules }: { rules: LawsProps['rules'] }) {
  const { t } = useTranslation()
  const heading = useId()
  const same = askedTogether(rules as WrittenRules)
  const names = new Set(same.flatMap(({ asks }) => asks.map(({ set }) => set)))
  return (
    <section aria-labelledby={heading} className={CARD} data-laws-together={same.length}>
      <h2 id={heading} className={SECTION_TITLE}>{t(names.size > 2 ? 'studio.contentRules.sets.laws.same.more' : 'studio.contentRules.sets.laws.same.two')}</h2>
      {same.length === 0 ? <p className="text-label-sm text-secondary">{t('studio.contentRules.sets.laws.same.none')}</p> : (
        <ul role="list" className="flex min-w-0 flex-col gap-3 text-label-sm">
          {same.map(({ fact, holds, asks }) => (
            <li key={`${fact} ${'least' in holds}`} className="wrap-anywhere" data-laws-same={fact}>
              {t('studio.contentRules.sets.laws.same.line', {
                about: t(wordsOfFact(fact).key),
                // those that ask for the same number stand together
                asks: formatList([...Map.groupBy(asks, ({ bound, isOwn }) => `${factWords(t, wordsOfBound(fact, bound))} ${isOwn}`).values()].map((some) => t(some[0]!.isOwn ? 'studio.contentRules.sets.laws.same.askOwn' : 'studio.contentRules.sets.laws.same.ask', {
                  what: factWords(t, wordsOfBound(fact, some[0]!.bound)), name: formatList(some.map(({ set }) => setTitle(t, set))),
                }))),
              })}{' '}
              <strong className="font-semibold">{t('studio.contentRules.sets.laws.same.holds', { what: factWords(t, wordsOfBound(fact, holds)) })}</strong>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** When a set was read and by whom, and that nobody of that profession has checked it, until a name stands there. */
export const readWords = (t: ReturnType<typeof useTranslation>['t'], id: LawSetId, lawyer: { name: string; on: string } | undefined): [read: string, checked: string] => [
  t('studio.contentRules.sets.lawyer.asOf', { date: formatDate(`${findLawSet(id).asOf}T12:00:00`), name: t('studio.contentRules.sets.readBy') }),
  lawyer ? t('studio.contentRules.sets.lawyer.yes', { name: lawyer.name, date: formatDate(`${lawyer.on}T12:00:00`) }) : t('studio.contentRules.sets.lawyer.no'),
]
/** Whoever sees FedRAMP in the list must not take it for an approval of the product. */
function NotApproved() {
  const { t } = useTranslation()
  const heading = useId()
  return (
    <section aria-labelledby={heading} className={CARD} data-laws-note="fedramp">
      <h2 id={heading} className={SECTION_TITLE}>{setTitle(t, 'fedramp')}</h2>
      <p className="text-label-sm wrap-anywhere">{t('studio.contentRules.sets.of.fedramp.note')}</p>
    </section>
  )
}
function ReadBy({ id, rules }: { id: LawSetId; rules: LawsProps['rules']; slug: string }) {
  const { t } = useTranslation()
  const heading = useId()
  const [read, checked] = readWords(t, id, rules.sets?.[id]?.lawyer)
  return (
    <section aria-labelledby={heading} className={CARD} data-laws-about={id}>
      <h2 id={heading} className={SECTION_TITLE}>{setTitle(t, id)}</h2>
      <p className="text-label-sm wrap-anywhere">{t(`studio.contentRules.sets.of.${id}.law`)}.</p>
      <p className="text-label-sm text-secondary wrap-anywhere">{t(`studio.contentRules.sets.of.${id}.about`)}</p>
      {findLawSet(id).hasNote && <p className="text-label-sm wrap-anywhere" data-laws-note={id}>{t(`studio.contentRules.sets.of.${id}.note`)}</p>}
      <p dir="auto" className="text-label-sm wrap-anywhere" data-laws-read="">{read} {checked}</p>
    </section>
  )
}
