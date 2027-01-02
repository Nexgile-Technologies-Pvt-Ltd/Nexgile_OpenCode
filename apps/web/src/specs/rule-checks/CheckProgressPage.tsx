/**
 * RUL-3.2: `/o/:orgSlug/specs/:projectKey/checks/progress`, for who sent rules: how many are answered and confirmed, by
 * person and by feature, what needs them (nobody knows, not right without what is, answers that contradict each other),
 * and each rule with everybody's answers. It follows the answers as they are given.
 *
 * What waits for somebody is passed on or taken back here, and more is sent. Who may edit the project's documents sees it.
 * What is shown is in the address, so that it can be sent to a colleague.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ClipboardCheck } from 'lucide-react'
import { RULE_CHECK_LISTS, type CheckedRule, type RuleCheckProgress, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useLoaded } from '../../settings/components/use-loaded'
import { usePagedList } from '../../settings/components/use-paged-list'
import type { PageAnswer, PagedListSnapshot } from '../../settings/components/paged-list'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { documentsApart } from '../by-name'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { EditorsOnlyPage } from '../components/ClosedToRole'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import { InterviewsSection } from '../expert-interviews/InterviewsSection'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useInAddress } from '../hooks/useInAddress'
import { WithProject } from '../pages/WithProject'
import { featurePath, openPointPath, ruleChecksPath } from '../paths'
import { projectAllows, readsRecords } from '../permissions'
import { answeredOf, checkProblem, STATE_WORDS } from './model'
import { PassOnChecksDialog } from './PassOnChecksDialog'
import { ProgressBar } from './ProgressBar'
import { SendChecksDialog } from './SendChecksDialog'
import { useAreas } from './useAreas'

export type RuleListName = (typeof RULE_CHECK_LISTS)[number]

export interface ProgressFilters {
  by: 'me' | 'everyone'
  show: RuleListName
  /** A person's id or `deleted`; a feature's id. */
  person: string | null
  feature: string | null
}

export const NO_PROGRESS_FILTERS: ProgressFilters = { by: 'everyone', show: 'all', person: null, feature: null }

export function progressFiltersOf(search: string): ProgressFilters {
  const params = new URLSearchParams(search)
  const uuid = (value: string | null) => (value && /^[0-9a-f-]{36}$/.test(value) ? value : null)
  const show = params.get('show')
  return {
    by: params.get('by') === 'me' ? 'me' : 'everyone',
    show: (RULE_CHECK_LISTS as readonly string[]).includes(show ?? '') ? (show as RuleListName) : 'all',
    person: params.get('person') === 'deleted' ? 'deleted' : uuid(params.get('person')),
    feature: uuid(params.get('feature')),
  }
}

export function progressSearch(f: ProgressFilters): string {
  const params = new URLSearchParams()
  if (f.by === 'me') params.set('by', 'me')
  if (f.show !== 'all') params.set('show', f.show)
  if (f.person) params.set('person', f.person)
  if (f.feature) params.set('feature', f.feature)
  const query = params.toString()
  return query ? `?${query}` : ''
}

interface ProgressPlace {
  orgSlug: string
  projectKey: string
}

export interface ProgressViewProps {
  progress: RuleCheckProgress
  place: ProgressPlace
  filters: ProgressFilters
  onFilters(filters: ProgressFilters): void
  /** Null while the project can only be read: then nothing waits for anybody. */
  onPassOn: ((from: { id: string | null; name: string; waiting: number }) => void) | null
}

type ProgressPerson = RuleCheckProgress['people'][number]
/** Somebody without an account answered in a table (EAS-6): they have a name, and no id. */
const personName = (p: ProgressPerson, t: (key: string) => string): string => (p.isOutside && p.name !== null ? p.name : p.id === null ? t('specs.ruleChecks.overview.deleted') : (p.name ?? t('specs.members.unnamed')))
const keyOfPerson = (p: ProgressPerson): string => (p.isOutside ? `outside:${p.name}` : (p.id ?? 'deleted'))

const NUMBER_WORDS = {
  rules: 'specs.ruleChecks.overview.rules',
  confirmed: 'specs.ruleChecks.overview.confirmed',
  answers: 'specs.ruleChecks.overview.answers',
  waiting: 'specs.ruleChecks.overview.waiting',
} as const

const LINKISH = 'min-w-0 rounded-sm text-start underline underline-offset-2 wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const CELL = 'px-3 py-2 align-top max-md:block max-md:px-0 max-md:py-0.5'
const HEAD = 'px-3 py-2 text-start font-medium text-foreground/70'

/** The numbers, what needs the sender, and the two tables (component tests render it without requests). */
export function ProgressView({ progress, place, filters, onFilters, onPassOn }: ProgressViewProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const n = (value: number) => formatNumber(value, { locale: i18n.language || 'en' })
  const { counts, attention } = progress
  const answered = answeredOf(counts)
  const needs = [
    { show: 'nobody' as const, count: onPassOn ? attention.nobody : 0, words: 'specs.ruleChecks.overview.nobody' },
    { show: 'wrong' as const, count: attention.wrong, words: 'specs.ruleChecks.overview.wrong' },
    { show: 'disagree' as const, count: attention.disagree, words: 'specs.ruleChecks.overview.disagree' },
  ].filter((a) => a.count > 0)
  const gone = onPassOn ? progress.people.filter((p) => !p.active && p.counts.waiting > 0) : []
  const nameOf = (p: RuleCheckProgress['people'][number]) => personName(p, t)
  const passOn = (p: RuleCheckProgress['people'][number]) => onPassOn && (
    <SecondaryButton className="px-3" onClick={() => onPassOn({ id: p.id, name: nameOf(p), waiting: p.counts.waiting })} aria-label={t('specs.ruleChecks.overview.passOnOf', { name: nameOf(p) })} data-progress-pass-on={p.id ?? 'deleted'}>{t('specs.ruleChecks.overview.passOn')}</SecondaryButton>
  )
  const columns = (
    <>
      <th scope="col" className={HEAD}>{t('specs.ruleChecks.overview.answeredColumn')}</th>
      <th scope="col" className={HEAD}>{t('specs.ruleChecks.overview.waitingColumn')}</th>
    </>
  )
  const small = (label: string) => <span className="text-foreground/70 md:hidden">{label}: </span>
  return (
    <div className="flex min-w-0 flex-col gap-6" data-check-progress={progress.rules} data-check-progress-confirmed={progress.confirmed} data-check-progress-waiting={counts.waiting}>
      <section aria-label={t('specs.ruleChecks.overview.numbers')} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`}>
        <ProgressBar done={progress.confirmed} of={progress.rules} label={t('specs.ruleChecks.overview.confirmedOf')} text={t('specs.ruleChecks.overview.of', { part: n(progress.confirmed), whole: n(progress.rules) })} />
        <dl className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-1 text-label-sm min-[420px]:grid-cols-2 md:grid-cols-4">
          {([['rules', progress.rules], ['confirmed', progress.confirmed], ['answers', answered], ['waiting', counts.waiting]] as const).map(([key, value]) => (
            <div key={key} className="flex min-w-0 flex-row-reverse items-baseline justify-end gap-2 md:flex-col-reverse md:justify-start md:gap-0">
              <dt className="min-w-0 text-foreground/70 wrap-anywhere">{t(NUMBER_WORDS[key], { count: value })}</dt>
              <dd className="text-label font-semibold md:text-xl" data-progress-number={key}>{n(value)}</dd>
            </div>
          ))}
        </dl>
      </section>
      {(needs.length > 0 || gone.length > 0) && (
        <section aria-labelledby={`${id}-needs`} className="flex min-w-0 flex-col gap-2">
          <h2 id={`${id}-needs`} className="text-label-lg font-semibold">{t(onPassOn ? 'specs.ruleChecks.overview.needsYou' : 'specs.ruleChecks.overview.leftOpen')}</h2>
          <ul role="list" className={`${SPECS_PANEL} divide-y divide-border text-label-sm`}>
            {needs.map((a) => (
              <li key={a.show} className="min-w-0 p-3">
                <button type="button" className={LINKISH} aria-pressed={filters.show === a.show} onClick={() => onFilters({ ...filters, show: a.show, person: null, feature: null })} data-progress-attention={a.show}>{t(a.words, { count: a.count })}</button>
              </li>
            ))}
            {gone.map((p) => (
              <li key={p.id ?? 'deleted'} className="flex min-w-0 flex-wrap items-center justify-between gap-2 p-3" data-progress-gone={p.id ?? 'deleted'}>
                <span className="min-w-0 wrap-anywhere">{t('specs.ruleChecks.overview.gone', { name: nameOf(p), count: p.counts.waiting })}</span>
                {passOn(p)}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby={`${id}-people`} className="flex min-w-0 flex-col gap-2">
        <h2 id={`${id}-people`} className="text-label-lg font-semibold">{t('specs.ruleChecks.overview.people')}</h2>
        <table className="spec-list-table w-full border-collapse text-label-sm max-md:block" data-progress-people={progress.people.length}>
          <thead className="max-md:sr-only">
            <tr><th scope="col" className={HEAD}>{t('specs.ruleChecks.overview.person')}</th>{columns}<th scope="col" className={HEAD}><span className="sr-only">{t('specs.ruleChecks.overview.passOn')}</span></th></tr>
          </thead>
          <tbody className="max-md:block">
            {progress.people.map((p) => (
              <tr key={keyOfPerson(p)} className="border-t border-border max-md:block max-md:py-3" data-progress-person={p.id ?? (p.isOutside ? 'outside' : 'deleted')}>
                <th scope="row" className={`${CELL} text-start font-medium`}>
                  {p.isOutside ? (
                    // EAS-6: nobody here has their rules, so there is nothing to choose them by
                    <><bdi>{nameOf(p)}</bdi><span className="block font-normal text-foreground/70">{t('specs.verdictFiles.by.noAccount')}</span></>
                  ) : (
                    <button type="button" className={LINKISH} onClick={() => onFilters({ ...filters, show: 'all', person: p.id ?? 'deleted', feature: null })}>{nameOf(p)}</button>
                  )}
                  {onPassOn && !p.active && p.id !== null && <span className="block font-normal text-foreground/70">{t('specs.ruleChecks.overview.inactive')}</span>}
                </th>
                <td className={CELL} data-progress-answered={answeredOf(p.counts)}>{small(t('specs.ruleChecks.overview.answeredColumn'))}<Answers counts={p.counts} n={n} /></td>
                <td className={CELL} data-progress-waiting={p.counts.waiting}>{small(t('specs.ruleChecks.overview.waitingColumn'))}{n(p.counts.waiting)}</td>
                <td className={`${CELL} md:text-end`}>{p.active && p.counts.waiting > 0 && passOn(p)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section aria-labelledby={`${id}-features`} className="flex min-w-0 flex-col gap-2">
        <h2 id={`${id}-features`} className="text-label-lg font-semibold">{t('specs.ruleChecks.overview.features')}</h2>
        <table className="spec-list-table w-full border-collapse text-label-sm max-md:block" data-progress-features={progress.areas.length}>
          <thead className="max-md:sr-only">
            <tr><th scope="col" className={HEAD}>{t('specs.ruleChecks.overview.feature')}</th><th scope="col" className={HEAD}>{t('specs.ruleChecks.overview.confirmedColumn')}</th>{columns}</tr>
          </thead>
          <tbody className="max-md:block">
            {progress.areas.map((a) => (
              <tr key={a.feature.id} className="border-t border-border max-md:block max-md:py-3" data-progress-feature={a.feature.name}>
                <th scope="row" className={`${CELL} text-start font-medium`}>
                  <button type="button" className={LINKISH} onClick={() => onFilters({ ...filters, show: 'all', person: null, feature: a.feature.id })}><span {...nameProps(a.feature.title, 120)} dir="auto" /></button>
                </th>
                <td className={CELL} data-progress-confirmed={a.confirmed}>{small(t('specs.ruleChecks.overview.confirmedColumn'))}{t('specs.ruleChecks.overview.of', { part: n(a.confirmed), whole: n(a.rules) })}</td>
                <td className={CELL}>{small(t('specs.ruleChecks.overview.answeredColumn'))}<Answers counts={a.counts} n={n} /></td>
                <td className={CELL} data-progress-waiting={a.counts.waiting}>{small(t('specs.ruleChecks.overview.waitingColumn'))}{n(a.counts.waiting)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {onPassOn && <p className="text-label-sm text-foreground/70">{t('specs.ruleChecks.overview.openFeature')} <ShellLink href={ruleChecksPath(place.orgSlug, place.projectKey)} className="underline underline-offset-2" data-progress-own="">{t('specs.ruleChecks.overview.own')}</ShellLink></p>}
      </section>
    </div>
  )
}

/** "12: 8 right, 3 corrected, 1 does not know" */
function Answers({ counts, n }: { counts: RuleCheckProgress['counts']; n(value: number): string }) {
  const { t } = useTranslation()
  const parts = (['confirmed', 'corrected', 'rejected', 'unknown', 'not_mine'] as const).filter((s) => counts[s] > 0).map((s) => t('specs.ruleChecks.overview.part', { count: counts[s], number: n(counts[s]), state: t(STATE_WORDS[s]) }))
  return <span className="wrap-anywhere">{n(answeredOf(counts))}{parts.length > 0 && <span className="text-foreground/70"> ({parts.join(', ')})</span>}</span>
}

/** RUL-4: somebody said that the software does it wrong too, so the point asks for that. */
const codeDoubted = (item: CheckedRule): boolean => item.checks.some((c) => c.state === 'corrected' && c.suggestionId === null && c.answers[0]?.codeWrong === true)

/** A rule with everybody's answers. */
export function CheckedRuleRow({ item, place, readOnly = false }: { item: CheckedRule; place: ProgressPlace; readOnly?: boolean }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const date = (iso: string) => formatDate(iso, { locale: i18n.language || 'en' })
  return (
    <li className="flex min-w-0 flex-col gap-2 p-4 text-label-sm" data-checked-rule={item.rule.ref ?? item.rule.id} data-checked-rule-confirmed={item.confirmed}>
      <p id={id} className="min-w-0 text-label wrap-anywhere" dir="auto">{item.rule.ref && <span className="font-medium">{item.rule.ref} </span>}{item.rule.text}</p>
      <p className="flex min-w-0 flex-wrap gap-x-3 gap-y-2 text-foreground/70">
        <span className={item.confirmed ? 'font-medium text-foreground' : ''}>{t(item.confirmed ? 'specs.ruleChecks.rules.confirmed' : item.needed > 1 ? 'specs.ruleChecks.rules.needsTwo' : 'specs.ruleChecks.rules.notConfirmed')}</span>
        <ShellLink href={featurePath(place.orgSlug, place.projectKey, item.feature.name)} className="min-w-0 underline underline-offset-2 wrap-anywhere"><span dir="auto">{item.feature.title}</span></ShellLink>
        {item.openPoint !== null && <ShellLink href={openPointPath(place.orgSlug, place.projectKey, item.openPoint)} aria-describedby={id} className="underline underline-offset-2" data-checked-rule-point={item.openPoint}>{t(item.pointDecided ? 'specs.ruleChecks.rules.decided' : codeDoubted(item) ? 'specs.ruleChecks.rules.codePoint' : 'specs.ruleChecks.rules.disagree')}</ShellLink>}
      </p>
      <ul role="list" className="flex min-w-0 flex-col gap-1.5">
        {item.checks.map((check) => {
          const [newest, ...earlier] = check.answers
          const spared = check.state === 'waiting' && check.waits === false
          return (
            <li key={check.id} className="min-w-0 border-s-2 border-border ps-2" data-checked-by={check.person?.id ?? (check.outside ? 'outside' : 'deleted')} data-checked-state={check.state}>
              <p className="min-w-0 wrap-anywhere">
                <span className="font-medium">{check.outside ? <bdi>{check.outside.name}</bdi> : check.person ? (check.person.name ?? t('specs.members.unnamed')) : t('specs.ruleChecks.overview.deleted')}</span>
                {check.outside && <span className="text-foreground/70" data-checked-outside=""> ({t('specs.verdictFiles.by.noAccount')})</span>}
                {': '}
                {t(spared ? 'specs.ruleChecks.states.notNeeded' : STATE_WORDS[check.state])}
                {check.state !== 'waiting' && newest && <span className="text-foreground/70"> · {date(newest.at)}</span>}
                {check.state === 'waiting' && !spared && <span className="text-foreground/70"> · {check.active || readOnly ? t('specs.ruleChecks.rules.since', { date: date(check.sentAt) }) : t('specs.ruleChecks.overview.inactive')}</span>}
              </p>
              {check.state !== 'waiting' && newest?.right && <p className="min-w-0 wrap-anywhere" dir="auto" data-checked-right="">{newest.right}</p>}
              {check.state !== 'waiting' && newest?.codeWrong && <p className="min-w-0 text-foreground/70" data-checked-code-wrong="">{t('specs.ruleChecks.rules.codeWrong')}</p>}
              {check.earlierWording && newest && <p className="min-w-0 text-foreground/70 wrap-anywhere">{t('specs.ruleChecks.rules.about')} <span dir="auto">{newest.wording}</span></p>}
              {(check.state === 'waiting' ? check.answers : earlier).length > 0 && (
                <details className="min-w-0 text-foreground/70">
                  <summary className="w-fit cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.ruleChecks.rules.earlier', { count: (check.state === 'waiting' ? check.answers : earlier).length })}</summary>
                  <ul role="list" className="ps-3">
                    {(check.state === 'waiting' ? check.answers : earlier).map((a, i) => <li key={i} className="wrap-anywhere">{t(STATE_WORDS[a.state])} · {date(a.at)}{a.right && <span dir="auto"> · {a.right}</span>}</li>)}
                  </ul>
                </details>
              )}
            </li>
          )
        })}
      </ul>
    </li>
  )
}

const LIST_WORDS: Readonly<Record<RuleListName, string>> = {
  all: 'specs.ruleChecks.rules.all',
  waiting: 'specs.ruleChecks.rules.waiting',
  nobody: 'specs.ruleChecks.rules.nobody',
  wrong: 'specs.ruleChecks.rules.wrong',
  disagree: 'specs.ruleChecks.rules.disagreeing',
}

function RulesSection({ readOnly, list, total, progress, place, filters, onFilters, onMore, onRetry }: { readOnly: boolean; list: PagedListSnapshot<CheckedRule>; total: number | null; progress: RuleCheckProgress; place: ProgressPlace; filters: ProgressFilters; onFilters(filters: ProgressFilters): void; onMore(): void; onRetry(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const field = (name: string, label: string, control: ReactNode) => (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`${id}-${name}`} className="text-label-sm font-medium">{label}</label>
      {control}
    </div>
  )
  const SELECT = 'h-9 w-full min-w-0 rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'
  return (
    <section aria-labelledby={`${id}-rules`} className="flex min-w-0 flex-col gap-3" data-checked-rules={total ?? ''}>
      <h2 id={`${id}-rules`} tabIndex={-1} className="text-label-lg font-semibold outline-none" data-checked-rules-heading="">{t('specs.ruleChecks.rules.title')}</h2>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
        {field('show', t('specs.ruleChecks.rules.show'), (
          <select id={`${id}-show`} className={SELECT} value={filters.show} onChange={(e) => onFilters({ ...filters, show: e.target.value as RuleListName })} data-checked-show="">
            {RULE_CHECK_LISTS.map((l) => <option key={l} value={l}>{t(LIST_WORDS[l])}</option>)}
          </select>
        ))}
        {field('person', t('specs.ruleChecks.overview.person'), (
          <select id={`${id}-person`} className={SELECT} value={filters.person ?? ''} onChange={(e) => onFilters({ ...filters, person: e.target.value || null })} data-checked-person="">
            <option value="">{t('specs.ruleChecks.rules.everybody')}</option>
            {progress.people.filter((p) => !p.isOutside).map((p) => <option key={keyOfPerson(p)} value={p.id ?? 'deleted'}>{personName(p, t)}</option>)}
          </select>
        ))}
        {field('feature', t('specs.ruleChecks.overview.feature'), (
          <select id={`${id}-feature`} className={SELECT} value={filters.feature ?? ''} onChange={(e) => onFilters({ ...filters, feature: e.target.value || null })} data-checked-feature="">
            <option value="">{t('specs.ruleChecks.rules.everyFeature')}</option>
            {Array.from(documentsApart(progress.areas.map((a) => a.feature)), ([key, title]) => <option key={key} value={key}>{title}</option>)}
          </select>
        ))}
      </div>
      {list.status === 'loading' ? (
        <SkeletonRows rows={4} label={t('specs.ruleChecks.rules.loading')} />
      ) : list.status === 'error' && list.items.length === 0 ? (
        <SpecsProblemNotice problem={checkProblem(list.error)} onRetry={onRetry} />
      ) : list.items.length === 0 ? (
        <p className="text-label-sm text-foreground/70" data-checked-none="">{t('specs.ruleChecks.rules.none')}</p>
      ) : (
        <>
          <ul role="list" className={`${SPECS_PANEL} divide-y divide-border`} aria-labelledby={`${id}-rules`}>
            {list.items.map((item) => <CheckedRuleRow key={item.rule.id} item={item} place={place} readOnly={readOnly} />)}
          </ul>
          {list.error !== null && <SpecsProblemNotice problem={checkProblem(list.error)} />}
          {list.hasMore && <SecondaryButton className="self-center" onClick={onMore} disabled={list.loadingMore} aria-disabled={list.loadingMore} data-checked-more="">{t(list.loadingMore ? 'specs.ruleChecks.rules.loading' : 'specs.ruleChecks.rules.more')}</SecondaryButton>}
        </>
      )}
    </section>
  )
}

/** The answers change it, and so does what makes a rule confirmed or gone. */
const RELEVANT = new Set(['rule_check.changed', 'feature_rule.changed'])

type ProgressDialog = { kind: 'send' } | { kind: 'passOn'; from: { id: string | null; name: string; waiting: number } } | null

function CheckProgress({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const [filters, setFilters] = useInAddress(progressFiltersOf, progressSearch)
  const [dialog, setDialog] = useState<ProgressDialog>(null)
  const [said, setSaid] = useState('')
  const asking = useFlag('specs.expert_interviews', org.orgId)
  const params = { orgId: org.orgId, projectId: project.id }
  const mayWrite = projectAllows(project, 'document.edit')
  const place: ProgressPlace = { orgSlug: org.slug, projectKey: project.key }
  const { state, reload, refresh } = useLoaded(`rule-progress:${project.id}:${filters.by}`, () => client.call('specs.ruleChecks.progress', { params, query: { by: filters.by } }))
  const areas = useAreas(client, org.orgId, project.id, dialog !== null)
  const [list, rules] = usePagedList<CheckedRule, PageAnswer<CheckedRule> & { total: number }>(`checked-rules:${project.id}:${progressSearch(filters)}`, async (cursor) =>
    client.call('specs.ruleChecks.rules', { params, query: { by: filters.by, show: filters.show, ...(filters.person ? { personId: filters.person } : {}), ...(filters.feature ? { documentId: filters.feature } : {}), ...(cursor ? { cursor } : {}) } }),
  )
  const again = () => {
    refresh()
    void rules.refresh()
  }
  useProjectEventsOf(org.orgId, project.id, (event) => RELEVANT.has(event.type), again)

  // a number that was pressed leads to its rules
  const narrow = (next: ProgressFilters) => {
    setFilters(next)
    const heading = document.querySelector<HTMLElement>('[data-checked-rules-heading]')
    heading?.scrollIntoView({ block: 'start' })
    heading?.focus({ preventScroll: true })
  }
  const progress = state.status === 'ready' ? state.data : null
  const send = <PrimaryButton className="min-h-11" onClick={() => setDialog({ kind: 'send' })} data-send-checks="">{t('specs.ruleChecks.send.open')}</PrimaryButton>
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t('specs.ruleChecks.overview.title')}>
      <div className="flex min-w-0 flex-col gap-6" data-check-progress-page={state.status}>
        <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-label-sm font-medium">{t('specs.ruleChecks.overview.by')}</span>
            <select className="h-9 min-w-0 rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" value={filters.by} onChange={(e) => setFilters({ ...NO_PROGRESS_FILTERS, by: e.target.value === 'me' ? 'me' : 'everyone' })} data-progress-by="">
              <option value="everyone">{t('specs.ruleChecks.overview.byEveryone')}</option>
              <option value="me">{t('specs.ruleChecks.overview.byMe')}</option>
            </select>
          </label>
          {progress && progress.rules > 0 && mayWrite && send}
        </div>
        <p role="status" data-press-result="" className="text-label-sm empty:sr-only" data-progress-said="">{said}</p>
        {state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.ruleChecks.overview.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={checkProblem(state.error)} onRetry={reload} />}
        {progress && progress.rules === 0 && (
          <ProjectEmpty icon={ClipboardCheck} data-check-progress-empty={filters.by}>
            <h2 className="text-label-lg font-semibold">{t(filters.by === 'me' ? 'specs.ruleChecks.overview.emptyMine' : 'specs.ruleChecks.overview.empty')}</h2>
            {mayWrite && <p className="max-w-xl text-label-sm text-foreground/70">{t('specs.ruleChecks.overview.emptyHow')}</p>}
            {mayWrite && send}
          </ProjectEmpty>
        )}
        {progress && progress.rules === 0 && asking && <InterviewsSection client={client} org={org} project={project} />}
        {progress && progress.rules > 0 && (
          <>
            <ProgressView progress={progress} place={place} filters={filters} onFilters={narrow} onPassOn={mayWrite ? (from) => setDialog({ kind: 'passOn', from }) : null} />
            {asking && <InterviewsSection client={client} org={org} project={project} />}
            <RulesSection readOnly={!mayWrite} list={list} total={list.page?.total ?? null} progress={progress} place={place} filters={filters} onFilters={setFilters} onMore={() => void rules.loadMore()} onRetry={() => void rules.load()} />
          </>
        )}
      </div>
      {dialog?.kind === 'send' && (
        <SendChecksDialog
          areas={areas.state}
          onRetry={areas.reload}
          onSend={(body) => client.call('specs.ruleChecks.send', { params, body })}
          onClose={() => setDialog(null)}
          onSent={again}
        />
      )}
      {dialog?.kind === 'passOn' && (
        <PassOnChecksDialog
          from={dialog.from}
          people={areas.state}
          onRetry={areas.reload}
          onSend={(to) => client.call('specs.ruleChecks.passOn', { params, body: { from: dialog.from.id, to } })}
          onClose={() => setDialog(null)}
          onDone={(result, to) => {
            setDialog(null)
            setSaid(t(to === null ? 'specs.ruleChecks.passOn.tookBack' : 'specs.ruleChecks.passOn.passed', { count: result.moved }))
            again()
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function CheckProgressPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  const { t } = useTranslation()
  return (
    <WithProject
      projectKey={projectKey}
      client={client}
      render={(org, project) => (readsRecords(project) ? <CheckProgress key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} /> : <EditorsOnlyPage org={org} project={project} client={client} title={t('specs.ruleChecks.overview.title')} current="features" />)}
    />
  )
}
