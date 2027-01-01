/**
 * The Rules tab of a feature document's page (IMP-3): each line of its Requirements and Behaviour and rules with where
 * it stands. **What is live today** is the text as it holds now: a rule an open spec changes keeps today's words until
 * that spec is finished and a person accepted the feature's update. **Changing** shows the new wording beside today's,
 * with the spec it comes from; **Retired rules** left the text, with the date, the reason and the spec.
 *
 * A mark in the text ("Will change with …") opens its rule here (`selected-rule.ts`), and **Show in the text** goes back
 * to the mark: in a long feature the two are screens apart. The list is read again when the
 * project changes. Everyone who may read the feature sees the tab. It changes no text (a spec's **Rule changes** tab
 * says which criterion changes which rule): **Number the rules** suggests ids for rules without one (NumberRules.tsx),
 * and **Confirm** says that a rule is right (RuleCertainty.tsx).
 *
 * RUL-2: each rule says how far it can be relied on, the numbers stand above the list, and **Show what is not confirmed**
 * leaves the rules of the text that no person has confirmed. **Send for checking** (RUL-3) asks the people who know, and
 * **Why?** beside a rule that rests on lines of code (DBR-3.2) why these are as they are (RuleWhy.tsx).
 * RUL-4: a rule that looks wrong becomes an open point, and says what was decided about it (RuleDecision.tsx).
 * QAL-2: a rule whose code is said to be wrong names the work item that changes it (RuleCodeWrong.tsx), and one that a check found to differ
 * from its code, which nobody has decided yet, says what the code does, with the way to the question (CodeTodayNote.tsx).
 * RUL-6: **Second look** has an agent read the code once more and compares (second-look/).
 * RUL-8: the test cases of each rule, and what the runs on the old system showed (RuleTests.tsx).
 * OLD-3: what an agent said that read the rule beside its code (RuleCode.tsx).
 * OLD-4: what an old handbook says otherwise (old-specs/RuleHandbook.tsx).
 */
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { LoadingStatus } from '../../shell/LoadingState'
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CodeToday, FeatureRuleChange, FeatureRuleList, FeatureRuleView, RuleReasonRow, RuleSpec } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { nameProps } from '../../shell/display'
import { useFlag, useSetFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { CodeTodayNote } from '../components/CodeTodayNote'
import { ShellLink } from '../components/parts'
import { uncoverText } from '../editor/document-frame'
import { eventsProjectOf, type SpecDocumentContext } from '../editor/registries'
import { projectKeyOfPage } from '../features/ChangesPanel'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { RuleHandbook, type RuleHandbookSource } from '../old-specs/RuleHandbook'
import { specPath } from '../paths'
import { SendRules } from '../rule-checks/SendRules'
import { RuleReason, useReasonsOfFeature } from '../rule-reasons/RuleReason'
import { SecondLookLink } from '../second-look/SecondLookLink'
import { isOtherRule, countsWords, markedCounts, notConfirmed, wordsOfTheCode } from './certainty'
import { changeStateKey, FILTER_KEYS, filterCounts, filterRules, holding, ruleBlocks, ruleLabel, RULE_FILTERS, type RuleFilter } from './model'
import { NumberRules } from './NumberRules'
import { ConfirmProblem, ConfirmRuleButton, mayConfirmRules, RuleCertaintyState, useConfirmRule, type ConfirmState } from './RuleCertainty'
import { hasDecisionAction, RuleDecisionAction, RuleDecisionState, useRuleDecisions, type DecisionPlace, type RuleDecisions } from './RuleDecision'
import { codeCounts, RuleCodeState } from './RuleCode'
import { RuleCodeWrong } from './RuleCodeWrong'
import { codeWrongOf } from './decision-mark'
import { RulesError } from './RulesError'
import { RuleTestsState, testedCounts } from './RuleTests'
import { hasWhy, useRuleWhy, useWhyPanelId, WhyAnswer, WhyButton, type WhyProps } from './RuleWhy'
import { rulesChanged } from './rule-list'
import { useSelectedRule } from './selected-rule'
import { useQuietRead, type ReadState } from './useQuietRead'

export const RULE_FIELD_CLASS = 'w-full min-w-0 rounded-md border border-border bg-background px-2 py-1.5 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-70'

type HrefOf = (spec: Pick<RuleSpec, 'slug'>) => string | null

function SpecLink({ spec, hrefOf }: { spec: RuleSpec; hrefOf: HrefOf }) {
  const href = hrefOf(spec)
  if (!href) return <span className="min-w-0 break-words font-medium" {...nameProps(spec.title, 120)} />
  return (
    <ShellLink href={href} className="min-w-0 break-words font-medium underline underline-offset-2" data-rule-spec={spec.slug}>
      <span {...nameProps(spec.title, 120)} />
    </ShellLink>
  )
}

/** One change of a rule: the spec and where it stands, then the new words. */
function RuleChange({ change, hrefOf }: { change: FeatureRuleChange; hrefOf: HrefOf }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-1 border-l-2 border-accent pl-2" data-rule-change={change.spec.slug} data-change-state={change.state} data-change-action={change.action}>
      <p className="flex flex-wrap items-baseline gap-x-1.5">
        <SpecLink spec={change.spec} hrefOf={hrefOf} />
        <span>{t(changeStateKey(change.state))}</span>
      </p>
      {change.action === 'remove' ? (
        <p>{t('specs.rules.rule.willGo')}</p>
      ) : (
        <>
          <p className="text-foreground/70">{t(change.action === 'replace' ? 'specs.rules.rule.replacedBy' : 'specs.rules.rule.newWording', { id: change.criterionId })}</p>
          <p className="break-words" data-rule-wording="">{change.wording ?? <span className="text-foreground/70">{t('specs.rules.rule.noWording')}</span>}</p>
        </>
      )}
      {change.reason && <p className="break-words text-foreground/70">{t('specs.rules.rule.reason', { reason: change.reason })}</p>}
    </div>
  )
}

/** What the presses of **Confirm** need; null for people who may not confirm. */
export interface ConfirmProps {
  state: ConfirmState
  onPress(rule: FeatureRuleView): void
}

/** What nothing else in the tab says: the other reasons have lines of their own (what was decided, the check beside the code, the changed lines). */
const isAsked = (c: CodeToday): boolean => c.why === 'undecided'

interface RuleItemProps {
  rule: FeatureRuleView
  filter: RuleFilter
  selected: boolean
  marked: boolean
  /** The project has no code. */
  withoutCode?: boolean
  tested: boolean
  confirm: ConfirmProps | null
  decisions: RuleDecisions | null
  place: DecisionPlace | null
  why: WhyProps | null
  handbook: RuleHandbookSource | null
  reason: RuleReasonRow | undefined
  hrefOf: HrefOf
  date(iso: string): string
  onShow(rule: FeatureRuleView): void
  /** Of a requirement: its criteria that are listed. */
  children?: ReactNode
}

/** DPH-1: the criteria of a requirement, below its title. */
const CriteriaList = ({ rule, children }: { rule: FeatureRuleView; children: ReactNode }) => (
  <ul className="ml-1 flex min-w-0 flex-col border-l border-border pl-3 pt-1" aria-label={ruleLabel(rule, 80)} data-rule-criteria={rule.id}>
    {children}
  </ul>
)

function RuleItem({ rule, filter, selected, marked, withoutCode, tested, confirm, decisions, place, why, handbook, reason, hrefOf, date, onShow, children }: RuleItemProps) {
  const { t } = useTranslation()
  // "What is live today" is the text as it holds: what is planned is left out
  const plans = filter !== 'today' && rule.changes.length > 0
  const ofTheCode = filter === 'today' ? wordsOfTheCode(rule) : null
  const mayAsk = why !== null && hasWhy(rule)
  const asked = useRuleWhy(mayAsk ? why : null, rule.id)
  const whyId = useWhyPanelId()
  const wrong = codeWrongOf(rule)
  return (
    <li
      tabIndex={-1}
      className={`-mx-2 flex min-w-0 flex-col gap-1.5 rounded-sm border-t border-border px-2 py-2 outline-none first:border-t-0 first:pt-1 focus-visible:ring-2 focus-visible:ring-accent ${selected ? 'chosen-row bg-foreground/5' : ''}`}
      data-rule={rule.id}
      data-rule-ref={rule.ref ?? ''}
      data-rule-state={rule.state}
      aria-current={selected || undefined}
    >
      <p className="min-w-0 break-words">
        {rule.ref && <span className="font-medium">{rule.ref} </span>}
        <span className={rule.kind === 'requirement' ? 'font-medium' : undefined} data-rule-text="">{ofTheCode ?? rule.text}</span>
      </p>
      {ofTheCode !== null && (
        <div className="flex min-w-0 flex-col gap-1 border-l-2 border-border pl-2" data-rule-says-now="">
          <p className="text-foreground/70">{t('specs.rules.rule.changedSince')}</p>
          <p className="min-w-0 break-words">{rule.text}</p>
        </div>
      )}
      {plans && (
        <>
          <p className="text-foreground/70">{t(rule.inText ? 'specs.rules.rule.today' : 'specs.rules.rule.goneChanging')}</p>
          {rule.changes.map((change) => (
            <RuleChange key={change.id} change={change} hrefOf={hrefOf} />
          ))}
        </>
      )}
      {rule.certainty && ofTheCode === null && <RuleCertaintyState certainty={rule.certainty} marked={marked} isOther={isOtherRule(rule)} withoutCode={withoutCode} date={date} />}
      {rule.inText && rule.codeCheck && <RuleCodeState check={rule.codeCheck} place={place} date={date} />}
      {rule.inText && place && handbook && <RuleHandbook rule={rule} name={ruleLabel(rule, 60)} source={handbook} at={place} />}
      {rule.inText && place && <RuleReason row={reason} orgSlug={place.orgSlug} projectKey={place.projectKey} />}
      {rule.decision && <RuleDecisionState decision={rule.decision} text={rule.text} place={place} date={date} />}
      {wrong && <RuleCodeWrong wrong={wrong} place={place} date={date} />}
      {rule.codeToday && <CodeTodayNote today={rule.codeToday.filter(isAsked)} at={place} />}
      {rule.inText && rule.tests && <RuleTestsState ruleId={rule.id} tests={rule.tests} marked={tested} place={place} date={date} />}
      {rule.inText && ((rule.certainty && (marked || confirm)) || plans || rule.decision || wrong || hasDecisionAction(rule, decisions) || mayAsk) && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          {confirm && <ConfirmRuleButton rule={rule} state={confirm.state} onPress={confirm.onPress} />}
          {mayAsk && <WhyButton rule={rule} controls={asked} panelId={whyId} price={why?.price} />}
          {decisions && <RuleDecisionAction rule={rule} decisions={decisions} />}
          {/* only a rule with a mark in the text has a place to go to */}
          {(plans || rule.decision || wrong || (marked && rule.certainty)) && (
            <button type="button" className="rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => onShow(rule)} aria-label={t('specs.rules.rule.showLabel', { rule: ruleLabel(rule, 60) })} data-rule-show="">
              {t('specs.rules.rule.show')}
            </button>
          )}
        </div>
      )}
      {confirm && <ConfirmProblem rule={rule} state={confirm.state} />}
      {mayAsk && <WhyAnswer rule={rule} controls={asked} projectId={why?.ctx.projectId} date={date} panelId={whyId} />}
      {rule.state !== 'retired' && rule.liveSince && (
        <p className="flex flex-wrap items-baseline gap-x-1.5 text-foreground/70" data-rule-live-since="">
          <span>{t('specs.rules.rule.liveSince', { date: date(rule.liveSince) })}</span>
          {rule.liveSpec && <SpecLink spec={rule.liveSpec} hrefOf={hrefOf} />}
        </p>
      )}
      {rule.retired && (
        <div className="flex flex-col gap-1 text-foreground/70" data-rule-retired="">
          <p className="flex flex-wrap items-baseline gap-x-1.5">
            <span>{t('specs.rules.rule.retiredOn', { date: date(rule.retired.at) })}</span>
            {rule.retired.spec && <SpecLink spec={rule.retired.spec} hrefOf={hrefOf} />}
          </p>
          {rule.retired.reason && <p className="break-words">{t('specs.rules.rule.reason', { reason: rule.retired.reason })}</p>}
          {rule.retired.replacedBy && <p className="break-words">{t('specs.rules.rule.inItsPlace', { rule: rule.retired.replacedBy.ref ?? rule.retired.replacedBy.text })}</p>}
        </div>
      )}
      {children}
    </li>
  )
}

export interface RulesListProps {
  state: ReadState<FeatureRuleList>
  filter: RuleFilter
  /** The rule a mark in the text opened. */
  selectedRule: string | null
  locale: string
  hrefOf: HrefOf
  onFilter(filter: RuleFilter): void
  /** RUL-2: only the rules no person has confirmed. */
  onlyNotConfirmed?: boolean
  onOnlyNotConfirmed?(only: boolean): void
  confirm?: ConfirmProps | null
  /** RUL-4: asking whether a rule is wrong, and the new words of one that was. */
  decisions?: RuleDecisions | null
  /** The project's pages, for the ways to open points and bugs. */
  place?: DecisionPlace | null
  /** DBR-3.2: what the presses of **Why?** need; null for people the document is only shared with, and while it is off. */
  why?: WhyProps | null
  /** OLD-4: from where what an old handbook says of a rule is read; null for people the document is only shared with. */
  handbook?: RuleHandbookSource | null
  /** SOU-5: who asked for a rule, by its id; empty while `specs.full_depth` is off, and where nothing was compared. */
  reasons?: ReadonlyMap<string, RuleReasonRow>
  /** Go to the rule's line in the text. */
  onShow(rule: FeatureRuleView): void
  onRetry(): void
}

/** The tab's body, apart from the request (unit tests render it with `react-dom/server`). */
export function RulesList({ state, filter, selectedRule, locale, hrefOf, onFilter, onlyNotConfirmed = false, onOnlyNotConfirmed, confirm = null, decisions = null, place = null, why = null, handbook = null, reasons, onShow, onRetry }: RulesListProps) {
  const { t } = useTranslation()
  const id = useId()
  if (state.status === 'loading') return <LoadingStatus aria-busy="true">{t('specs.rules.loading')}</LoadingStatus>
  if (state.status === 'error') return <RulesError error={state.error} onRetry={onRetry} />
  const all = state.value.items
  const date = (iso: string) => formatDate(iso, { locale })
  if (all.length === 0) return <p className="text-label-sm text-foreground/70" data-rules-empty="">{t('specs.rules.none')}</p>
  const counts = filterCounts(all)
  const numbers = markedCounts(state.value)
  const tested = testedCounts(all)
  const read = codeCounts(all)
  // without marks there is no such filter, also not one that was set before a confirmation was taken back
  const only = onlyNotConfirmed && numbers !== null
  const shown = only ? notConfirmed(filterRules(all, filter)) : filterRules(all, filter)
  const inGroup = (rules: FeatureRuleView[]) => ruleBlocks(rules, all)
  const groups = [
    { id: 'requirements', title: 'specs.rules.group.requirements', blocks: inGroup(shown.filter((r) => r.state !== 'retired' && r.section === 'requirements')) },
    { id: 'behaviour', title: 'specs.rules.group.behaviour', blocks: inGroup(shown.filter((r) => r.state !== 'retired' && r.section === 'behaviour')) },
    { id: 'retired', title: 'specs.rules.group.retired', blocks: inGroup(shown.filter((r) => r.state === 'retired')) },
  ].filter((g) => g.blocks.length > 0)
  const item = (rule: FeatureRuleView, criteria?: ReactNode) => (
    <RuleItem key={rule.id} rule={rule} filter={filter} selected={rule.id === selectedRule} marked={numbers !== null} withoutCode={state.value.withoutCode} tested={tested !== null} confirm={confirm} decisions={decisions} place={place} why={why} handbook={handbook} reason={reasons?.get(rule.id)} hrefOf={hrefOf} date={date} onShow={onShow}>
      {criteria}
    </RuleItem>
  )
  return (
    <section className="flex min-w-0 flex-col gap-3 text-label-sm" data-rules={holding(shown).length} data-rules-filter={filter}>
      {numbers && <p className="font-medium" data-rules-counts="">{t(countsWords(numbers, state.value.withoutCode).key, countsWords(numbers, state.value.withoutCode).values)}</p>}
      {read && <p data-rules-code={`${read.agree}/${read.checked}`}>{t('specs.rules.code.counts', { count: read.checked, agree: read.agree })}</p>}
      {tested && (
        <p data-rules-tested={tested.tested} data-rules-seen={tested.seen}>
          {t('specs.rules.tests.counts', { count: tested.rules, tested: tested.tested })}
          {tested.seen > 0 && <> {t('specs.rules.tests.seenCount', { count: tested.seen })}</>}
        </p>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-filter`} className="font-medium">{t('specs.rules.filter.label')}</label>
        <select id={`${id}-filter`} className={RULE_FIELD_CLASS} value={filter} onChange={(event) => onFilter(event.target.value as RuleFilter)} data-rules-filter-field="">
          {RULE_FILTERS.map((f) => (
            <option key={f} value={f}>{t(FILTER_KEYS[f].name, { count: counts[f] })}</option>
          ))}
        </select>
      </div>
      {numbers && onOnlyNotConfirmed && (
        <label className="flex min-w-0 items-start gap-2">
          <input type="checkbox" className="mt-0.5 shrink-0" checked={only} onChange={(event) => onOnlyNotConfirmed(event.target.checked)} data-rules-not-confirmed="" />
          <span className="min-w-0 break-words">{t('specs.rules.filter.notConfirmed')}</span>
        </label>
      )}
      <p role="status" className="sr-only" data-rules-said="">{confirm?.state.said ? t(confirm.state.said.key, confirm.state.said.values) : ''}</p>
      {filter === 'today' && <p className="text-foreground/70">{t('specs.rules.filter.todayHint')}</p>}
      {groups.length === 0 ? (
        <p className="text-foreground/70" data-rules-none="">{t(only ? 'specs.rules.filter.none.notConfirmed' : FILTER_KEYS[filter].none)}</p>
      ) : (
        groups.map((g) => (
          <div key={g.id} className="flex min-w-0 flex-col gap-2" data-rules-group={g.id}>
            <h3 id={`${id}-${g.id}`} className="font-semibold">{t(g.title)}</h3>
            <ul className="flex min-w-0 flex-col" aria-labelledby={`${id}-${g.id}`}>
              {g.blocks.map(({ rule, isListed, criteria }) => {
                const below = criteria.length > 0 && <CriteriaList rule={rule}>{criteria.map((c) => item(c))}</CriteriaList>
                if (isListed) return item(rule, below)
                // only some of its criteria are listed: its title says whose they are
                return (
                  <li key={rule.id} className="flex min-w-0 flex-col gap-1.5 border-t border-border py-2 first:border-t-0 first:pt-1" data-rule-of={rule.id}>
                    <p className="min-w-0 break-words text-foreground/70">
                      {rule.ref && <span className="font-medium">{rule.ref} </span>}
                      {rule.text}
                    </p>
                    {below}
                  </li>
                )
              })}
            </ul>
          </div>
        ))
      )}
    </section>
  )
}

/** The first mark at the end of the rule's line, in the middle of the page and focused. A rule that only a source says has the mark of its sources there, and none of its own. */
function showInText({ id, ref }: Pick<FeatureRuleView, 'id' | 'ref'>): void {
  const find = (name: string, value: string) => document.querySelector<HTMLElement>(`.spec-editor [${name}="${CSS.escape(value)}"]`)
  const mark = find('data-rule-mark', id) ?? (ref ? find('data-source-mark', ref) : null)
  if (mark) uncoverText()
  mark?.scrollIntoView({ block: 'center' })
  mark?.focus({ preventScroll: true })
}

export function RulesPanel({ ctx, client = platform }: { ctx: SpecDocumentContext; client?: Pick<SpecsClient, 'call'> }) {
  const { i18n } = useTranslation()
  const org = useOptionalCurrentOrg()
  const [filter, setFilter] = useState<RuleFilter>('all')
  const selected = useSelectedRule(ctx.documentId)
  const box = useRef<HTMLDivElement>(null)
  const { orgId, documentId } = ctx
  const read = useCallback(() => client.call('specs.featureRules.list', { params: { orgId, documentId } }), [client, documentId, orgId])
  const { state, reload } = useQuietRead(read, orgId, eventsProjectOf(ctx))
  const [onlyNotConfirmed, setOnlyNotConfirmed] = useState(false)
  const mayConfirm = mayConfirmRules(ctx)
  const [ruleWhyOn, evidenceOn] = [useFlag('specs.rule_why', orgId), useFlag('specs.rule_evidence', orgId)]
  const whyOn = ruleWhyOn && evidenceOn
  const changed = useCallback(async () => {
    rulesChanged(documentId)
    await reload(true)
  }, [documentId, reload])
  const confirm = useConfirmRule(client, ctx, changed)
  const inDepth = useSetFlag('specs.full_depth', orgId)
  const reasons = useReasonsOfFeature({ client, orgId, projectId: ctx.projectId, documentId }, inDepth && !ctx.shared && !ctx.part && !ctx.guest, eventsProjectOf(ctx))
  const decisions = useRuleDecisions(client, ctx, changed)

  // a rule that was confirmed leaves "Show what is not confirmed", and the focus goes on to the next one
  const next = useRef<string | null>(null)
  const press = (rule: FeatureRuleView) => {
    const items = [...(box.current?.querySelectorAll<HTMLElement>('[data-rule]') ?? [])].map((el) => el.dataset.rule!)
    const at = items.indexOf(rule.id)
    next.current = onlyNotConfirmed ? (items[at + 1] ?? items[at - 1] ?? '') : null
    void confirm.press(rule)
  }
  const { said } = confirm.state
  useEffect(() => {
    const to = next.current
    if (!said || to === null) return
    next.current = null
    if (!isFocusLost()) return
    const item = to === '' ? null : box.current?.querySelector<HTMLElement>(`[data-rule="${CSS.escape(to)}"]`)
    ;(item ?? box.current?.querySelector<HTMLElement>('[data-rules-not-confirmed]'))?.focus()
  }, [said])

  // a mark was pressed: show its rule with what is planned, and put the focus there
  const opened = useRef(0)
  const ready = state.status === 'ready'
  useEffect(() => {
    if (!selected || !ready || selected.seq === opened.current) return
    const item = box.current?.querySelector<HTMLElement>(`[data-rule="${CSS.escape(selected.ruleId)}"]`)
    // "What is live today" leaves out what a mark says is planned; another filter may leave out the rule
    if (filter === 'today' || (!item && (filter !== 'all' || onlyNotConfirmed))) {
      setFilter('all')
      setOnlyNotConfirmed(false)
      return
    }
    opened.current = selected.seq
    // soon: the tab that the panel stands in may be about to open, and nothing in a closed one takes the focus
    if (item) focusSoon(() => item)
  }, [selected, ready, filter, onlyNotConfirmed])

  const key = projectKeyOfPage()
  return (
    <div ref={box} className="flex min-w-0 flex-col gap-3">
      {state.status === 'ready' && <NumberRules ctx={ctx} client={client} rules={state.value.items} />}
      {state.status === 'ready' && <SendRules ctx={ctx} client={client} rules={state.value.items} />}
      {state.status === 'ready' && <SecondLookLink ctx={ctx} />}
      <RulesList
        state={state}
        filter={filter}
        selectedRule={selected?.ruleId ?? null}
        locale={i18n.language || 'en'}
        hrefOf={(spec) => (org && key ? specPath(org.slug, key, spec.slug) : null)}
        onFilter={setFilter}
        onlyNotConfirmed={onlyNotConfirmed}
        onOnlyNotConfirmed={setOnlyNotConfirmed}
        confirm={mayConfirm ? { state: confirm.state, onPress: press } : null}
        decisions={decisions}
        place={org && key ? { orgSlug: org.slug, projectKey: key } : null}
        why={whyOn && ctx.shared !== true ? { client, ctx, price: state.status === 'ready' ? state.value.whyPrice : undefined } : null}
        handbook={ctx.shared !== true ? { client, orgId, projectId: ctx.projectId } : null}
        reasons={reasons}
        onShow={showInText}
        onRetry={() => void reload(false)}
      />
      {decisions.dialog}
    </div>
  )
}
