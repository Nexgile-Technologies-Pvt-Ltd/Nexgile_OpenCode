/**
 * OLD-3: the rules of a run beside their code (docs/specs/rule-verdicts.md): how many agree, how many of these an agent wrote
 * again, and how many wait for a person; below them the rules, first those that wait. A rule shows every text it had with what a
 * reader said of it and the lines of code. A person says which text it keeps; nobody is asked about it again until it changes.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { openPointKey, type RecoveryRun, type RuleVerdictView } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useKeptOpen } from '../../shell/kept-place'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FILTER_SELECT, SPECS_LINK } from '../components/specs-styles'
import { SPECS_PANEL } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useSendOf } from '../hooks/use-send'
import { featurePath, openPointPath, placeHref } from '../paths'
import { ProgressBar } from '../rule-checks/ProgressBar'
import type { RunParams } from './dialogs'
import { isOver, RULE_SHOWN, type RuleShown } from './model'
import { usePersonName } from './parts'
import { chosenKey, countOf, firstShown, isWrittenAgain, mayChoose, rulesChecked, rulesProblem, ruleReasonKey, ruleStateKey, shownKey, verdictKey } from './rules-model'
import { RuleLines, type ReadLines } from './RuleLines'
import { useRuleList } from './useRuleList'

/** Where the pages of the project are. */
export interface RulePlace {
  orgSlug: string
  projectKey: string
}

const BADGE = 'inline-flex w-fit shrink-0 items-center rounded border px-1.5 py-0.5 text-label-sm'
const LOOK = { open: 'border-border text-foreground/80', agrees: 'border-border bg-accent-tint', to_accept: 'border-info/50 bg-info-tint', person: 'border-info/50 bg-info-tint', decided: 'border-border', skipped: 'border-border text-foreground/80' } as const satisfies Record<RuleVerdictView['state'], string>

/** Each text that the rule had, with what was said of it; `choose`: a person takes one of them. */
function Versions({ rule, busy, choose }: { rule: RuleVerdictView; busy: boolean; choose: ((version: number) => void) | null }) {
  const { t } = useTranslation()
  return (
    <ol className="flex min-w-0 flex-col gap-2" data-rule-versions={rule.versions.length}>
      {rule.versions.map((v, i) => {
        const title = i === 0 ? t('specs.recovery.rules.text.first') : t('specs.recovery.rules.text.again', { number: formatNumber(i) })
        const label = t(i === 0 ? 'specs.recovery.rules.choose.first' : 'specs.recovery.rules.choose.again')
        return (
          <li key={i} className="flex min-w-0 flex-col gap-1 rounded-md border border-border px-3 py-2 text-label-sm wrap-anywhere" data-rule-version={i} data-rule-verdict={v.verdict ?? 'none'}>
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-foreground/70">
              <span>{title}</span>
              <span className="font-medium text-foreground">{t(verdictKey(v))}</span>
            </p>
            <p dir="auto" data-rule-version-text="">{v.text}</p>
            {v.says && <p className="text-foreground/80">{t('specs.recovery.rules.text.says')} <bdi>{v.says}</bdi></p>}
            {v.why && <p className="text-foreground/80">{t('specs.recovery.rules.text.why')} <bdi>{v.why}</bdi></p>}
            {v.needs && <p className="text-foreground/80">{t('specs.recovery.rules.text.needs')} <bdi>{v.needs}</bdi></p>}
            {choose && (
              <SecondaryButton className="self-start" aria-disabled={busy} aria-label={t('specs.recovery.rules.choose.label', { action: label, text: v.text.slice(0, 80) })} onClick={() => !busy && choose(i)} data-rule-choose={i}>{label}</SecondaryButton>
            )}
          </li>
        )
      })}
    </ol>
  )
}

/** What else is known of a rule: who decided, when it was read, its open point, its document. */
function Facts({ rule, place, mayDecide }: { rule: RuleVerdictView; place: RulePlace; mayDecide: boolean }) {
  const { t } = useTranslation()
  const person = usePersonName()
  const facts: ReactNode[] = []
  if (rule.turnedDown) facts.push(<span key="by" data-rule-turned-down="">{rule.decidedAt ? t('specs.recovery.rules.turnedDownBy', { name: person(rule.decidedBy), date: formatDate(rule.decidedAt) }) : t('specs.recovery.rules.turnedDown')}</span>)
  else if (rule.changedSince) facts.push(<span key="by" data-rule-changed-since="">{t('specs.recovery.rules.changedSince')}</span>)
  else if ((rule.state === 'decided' || rule.state === 'to_accept') && rule.decidedAt) facts.push(<span key="by" data-rule-decided="">{t('specs.recovery.rules.decidedBy', { name: person(rule.decidedBy), date: formatDate(rule.decidedAt) })}</span>)
  if (rule.checkedAt) facts.push(<span key="at" data-rule-checked="">{rule.commit ? t('specs.recovery.rules.checkedAt', { date: formatDate(rule.checkedAt), commit: rule.commit.slice(0, 7) }) : t('specs.recovery.rules.checkedOn', { date: formatDate(rule.checkedAt) })}</span>)
  if (rule.suggested) facts.push(<span key="suggested" data-rule-suggested="">{t('specs.recovery.rules.suggested')}</span>)
  if (rule.state === 'agrees' && rule.documentId === null && isWrittenAgain(rule)) facts.push(<span key="proposal">{t('specs.recovery.rules.inProposal')}</span>)
  if (rule.point !== null) facts.push(<ShellLink key="point" href={openPointPath(place.orgSlug, place.projectKey, rule.point)} className={SPECS_LINK} data-rule-point={rule.point}>{t(rule.state === 'person' ? 'specs.recovery.rules.pointAsks' : 'specs.recovery.rules.pointAsked', { point: openPointKey(rule.point) })}</ShellLink>)
  if (rule.feature) {
    const document = featurePath(place.orgSlug, place.projectKey, rule.feature)
    facts.push(<ShellLink key="document" href={rule.ref ? placeHref(document, rule.ref) : document} className={SPECS_LINK} data-rule-document={rule.feature}>{t(rule.suggested && mayDecide ? 'specs.recovery.rules.acceptInDocument' : 'specs.recovery.rules.openDocument')}</ShellLink>)
  }
  return facts.length === 0 ? null : <p className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-label-sm text-foreground/80 wrap-anywhere">{facts}</p>
}

export const ruleRowId = (id: string) => `recovery-rule-${id}`

export function RuleRow({ rule, place, mayDecide, busy, hasEnded = false, onChoose, readLines }: { rule: RuleVerdictView; place: RulePlace; mayDecide: boolean; readLines: ReadLines; busy: boolean; hasEnded?: boolean; onChoose(rule: RuleVerdictView, version: number): void }) {
  const { t } = useTranslation()
  const id = useId()
  // whoever has to decide sees all of it at once
  const waits = rule.state === 'person'
  const [open, setOpen] = useKeptOpen(`rule.${rule.id}`, waits)
  const reason = ruleReasonKey(rule)
  return (
    <li id={ruleRowId(rule.id)} tabIndex={-1} className="flex min-w-0 flex-col gap-2 px-4 py-3 text-label-sm outline-none" data-recovery-rule={rule.ref ?? rule.id} data-recovery-rule-state={rule.state} data-recovery-rule-reason={rule.reason ?? undefined}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
          <p className="min-w-0 text-label wrap-anywhere">{rule.ref && <span className="font-medium">{rule.ref} </span>}<bdi data-rule-text="">{rule.text}</bdi></p>
          <p className="text-foreground/70 wrap-anywhere"><bdi>{rule.under}</bdi></p>
        </div>
        <span className={`${BADGE} ${LOOK[rule.state]}`}>{t(ruleStateKey(rule, hasEnded))}</span>
      </div>
      {reason && <p className="wrap-anywhere" data-rule-reason="">{t(reason)}</p>}
      <Facts rule={rule} place={place} mayDecide={mayDecide} />
      <button type="button" className="inline-flex min-h-11 w-fit items-center gap-1 rounded-lg px-1 text-foreground/80 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-expanded={open} aria-controls={`${id}-more`} aria-label={t('specs.recovery.rules.saidOf', { rule: rule.ref ?? rule.text.slice(0, 80) })} onClick={() => setOpen(!open)} data-rule-more="">
        <ChevronRight aria-hidden="true" className={`size-4 shrink-0 ${open ? 'rotate-90' : 'rtl:rotate-180'}`} />
        {t('specs.recovery.rules.said')}
      </button>
      <div id={`${id}-more`} hidden={!open} className="min-w-0">
        {open && (
          <div className="flex min-w-0 flex-col gap-2">
            <RuleLines rule={rule} read={readLines} />
            <Versions rule={rule} busy={busy} choose={mayDecide && mayChoose(rule) ? (version) => onChoose(rule, version) : null} />
          </div>
        )}
      </div>
    </li>
  )
}

/** "8,102 rules agree with the code. 318 of them were written again before. 4 rules have new words that wait to be accepted. 12 wait for a person." */
export function RuleNumbers({ run }: { run: Pick<RecoveryRun, 'state'> & { rules: NonNullable<RecoveryRun['rules']> } }) {
  const { t } = useTranslation()
  const { rules } = run
  const n = (count: number) => ({ count, number: formatNumber(count) })
  const checked = rulesChecked(rules)
  const text = t('specs.recovery.rules.progress', { ...n(rules.all), done: formatNumber(checked) })
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="text-label" data-recovery-rule-numbers={`${rules.agree}/${rules.writtenAgain}/${rules.person}`}>
        {[t('specs.recovery.rules.agree', n(rules.agree)), ...(rules.writtenAgain > 0 ? [t('specs.recovery.rules.again', n(rules.writtenAgain))] : []), ...(rules.toAccept > 0 ? [t('specs.recovery.rules.toAccept', n(rules.toAccept))] : []), ...(rules.person > 0 ? [t('specs.recovery.rules.person', n(rules.person))] : [])].join(' ')}
      </p>
      {rules.open > 0 && (
        <>
          <p className="text-label-sm text-foreground/80" data-recovery-rule-progress={`${checked}/${rules.all}`}>{isOver(run) ? t('specs.recovery.rules.leftOver', n(rules.open)) : text}</p>
          {!isOver(run) && <ProgressBar done={checked} of={rules.all} label={t('specs.recovery.rules.progressLabel')} text={text} />}
        </>
      )}
    </div>
  )
}

const NOTHING_SAID = { text: '', waitsAmong: null }

export function RulesChecked({ client, params, run, place, seq, shown, onShow, onDecided }: {
  client: SpecsClient
  params: RunParams
  run: Pick<RecoveryRun, 'state'> & { rules: NonNullable<RecoveryRun['rules']> }
  place: RulePlace
  /** Counts what happened in the project. */
  seq: number
  /** Null: those that need somebody (`firstShown`). */
  shown: RuleShown | null
  onShow(shown: RuleShown): void
  onDecided(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  // what the list opened with stays while it holds a rule: it does not change under somebody who reads it
  const [opened, setOpened] = useState(() => firstShown(run.rules))
  const first = countOf(run.rules, opened) > 0 ? opened : firstShown(run.rules)
  if (first !== opened) setOpened(first)
  const show = shown ?? first
  const { list, problem, isReading, load, replace } = useRuleList(client, params, show, `${seq} ${JSON.stringify(run.rules)}`)
  const { busy, problem: refused, send } = useSendOf(rulesProblem, () => void load(null))
  /** `waitsAmong`: the text that somebody took waits to be accepted, as one of so many. */
  const [said, setSaid] = useState<{ text: string; waitsAmong: number | null }>(NOTHING_SAID)
  const { toAccept } = run.rules
  useEffect(() => {
    setSaid((now) => {
      if (now.waitsAmong === null || toAccept === now.waitsAmong) return now
      // one of them waits no longer: what was said of it may be over
      return toAccept < now.waitsAmong ? NOTHING_SAID : { ...now, waitsAmong: toAccept }
    })
  }, [toAccept])
  const heading = useRef<HTMLHeadingElement>(null)
  /** The rule that somebody decided here: its buttons go at once, and its row when the list is read again. */
  const pressed = useRef<{ id: string; at: number } | null>(null)
  const counted = countOf(run.rules, show)
  useEffect(() => {
    if (!list || !pressed.current) return
    const { id: decided, at } = pressed.current
    const stays = list.items.find((r) => r.id === decided)
    const next = stays ?? list.items[Math.min(at, list.items.length - 1)]
    // the heading has the focus only while there was no row: the page goes on with it
    if (isFocusLost() || (next && document.activeElement === heading.current)) ((next && document.getElementById(ruleRowId(next.id))) ?? heading.current)?.focus({ preventScroll: next !== undefined })
    // an empty list that is not empty by the numbers: these are read again too, and the page may go on with another list
    const goesOn = !next && counted > 0
    if (!goesOn && (!stays || show === 'all')) pressed.current = null
  }, [list, show, counted])
  const readLines: ReadLines = (verdictId) => client.call('specs.ruleVerdicts.code', { params: { ...params, verdictId } })
  const choose = (rule: RuleVerdictView, version: number) =>
    void send(async () => {
      setSaid(NOTHING_SAID)
      const now = await client.call('specs.ruleVerdicts.decide', { params: { ...params, verdictId: rule.id }, body: { version } })
      pressed.current = { id: rule.id, at: Math.max(0, list?.items.findIndex((r) => r.id === rule.id) ?? 0) }
      replace(now)
      setSaid({ text: t(chosenKey(now, version), { rule: rule.ref ?? rule.text.slice(0, 80) }), waitsAmong: now.suggested ? toAccept : null })
      onDecided()
    })
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} min-w-0`} data-recovery-rules={run.rules.all}>
      <div className="flex min-w-0 flex-col gap-2 px-4 py-3">
        <h2 ref={heading} id={id} tabIndex={-1} className="text-xl font-semibold tracking-tight outline-none">{t('specs.recovery.rules.title')}</h2>
        <RuleNumbers run={run} />
        <p className="max-w-3xl text-label-sm text-foreground/80">{t('specs.recovery.rules.about')}</p>
        <label className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
          {t('specs.recovery.areas.show')}
          <select className={`${SPECS_FILTER_SELECT} max-w-full min-w-0`} value={show} onChange={(event) => onShow(event.target.value as RuleShown)} data-recovery-rules-show="">
            {RULE_SHOWN.map((s) => <option key={s} value={s}>{t('specs.recovery.areas.option', { label: t(shownKey(s, isOver(run))), number: formatNumber(countOf(run.rules, s)) })}</option>)}
          </select>
        </label>
        <p role="status" data-press-result="" className="text-label-sm wrap-anywhere empty:hidden" data-recovery-rules-said="">{said.text}</p>
        <SpecsProblemNotice problem={refused ?? problem} onRetry={refused ? undefined : () => void load(null)} />
        {!list && !problem && <SkeletonRows rows={3} label={t('specs.recovery.rules.loading')} />}
      </div>
      {list?.items.length === 0 && <p className="border-t border-border px-4 py-3 text-label-sm text-foreground/70" data-recovery-rules-none="">{t(show === 'person' ? 'specs.recovery.rules.none.person' : 'specs.recovery.rules.none.shown')}</p>}
      {list && list.items.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border border-t border-border">
          {list.items.map((rule) => <RuleRow key={`${rule.id}:${rule.state}`} rule={rule} place={place} mayDecide={list.mayDecide} hasEnded={isOver(run)} busy={busy} onChoose={choose} readLines={readLines} />)}
        </ul>
      )}
      {list?.next && (
        <div className="border-t border-border px-4 py-3">
          <SecondaryButton aria-disabled={isReading} onClick={() => !isReading && void load(list.next)} data-recovery-rules-more="">{t(isReading ? 'specs.codeSort.list.loadingMore' : 'specs.codeSort.list.more')}</SecondaryButton>
        </div>
      )}
    </section>
  )
}
