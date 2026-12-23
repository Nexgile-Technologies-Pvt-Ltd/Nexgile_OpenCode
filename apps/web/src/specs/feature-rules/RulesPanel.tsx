/**
 * The Rules tab of a feature document's page (IMP-3): each line of its Requirements and Behaviour and rules with where
 * it stands. **What is live today** is the text as it holds now: a rule an open spec changes keeps today's words until
 * that spec is finished and a person accepted the feature's update. **Changing** shows the new wording beside today's,
 * with the spec it comes from; **Retired rules** left the text, with the date, the reason and the spec.
 *
 * A mark in the text ("Will change with …") opens its rule here (`selected-rule.ts`), and **Show in the text** goes back
 * to the mark: in a long feature the two are screens apart. The list is read again when the
 * project changes. Everyone who may read the feature sees the tab; it changes nothing (a spec's **Rule changes** tab
 * says which criterion changes which rule), except that **Number the rules** suggests ids for rules without one
 * (NumberRules.tsx).
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FeatureRuleChange, FeatureRuleList, FeatureRuleView, RuleSpec } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { nameProps } from '../../shell/display'
import { codeOf } from '../../shell/errors'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { eventsProjectOf, type SpecDocumentContext } from '../editor/registries'
import { projectKeyOfPage } from '../features/ChangesPanel'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specPath } from '../paths'
import { specsProblem } from '../specs-errors'
import { changeStateKey, FILTER_KEYS, filterCounts, filterRules, ruleLabel, RULE_FILTERS, type RuleFilter } from './model'
import { NumberRules } from './NumberRules'
import { useSelectedRule } from './selected-rule'
import { useQuietRead, type ReadState } from './useQuietRead'

export const RULE_FIELD_CLASS = 'w-full min-w-0 rounded-md border border-border bg-background px-2 py-1.5 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-70'

/** The sentence of a failed read or change; the kill switch has its own. */
export function rulesProblemKey(error: unknown): string {
  return codeOf(error) === 'feature_disabled' ? 'specs.rules.turnedOff' : specsProblem(error).key
}

export function RulesError({ error, onRetry }: { error: unknown; onRetry(): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-start gap-2 text-label-sm" role="alert" data-rules-error="">
      <p>{t(rulesProblemKey(error))}</p>
      {codeOf(error) !== 'feature_disabled' && <SecondaryButton onClick={onRetry}>{t('specs.rules.retry')}</SecondaryButton>}
    </div>
  )
}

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
    <div className="flex flex-col gap-1 border-l-2 border-accent-solid pl-2" data-rule-change={change.spec.slug} data-change-state={change.state} data-change-action={change.action}>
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

function RuleItem({ rule, filter, selected, hrefOf, date, onShow }: { rule: FeatureRuleView; filter: RuleFilter; selected: boolean; hrefOf: HrefOf; date(iso: string): string; onShow(ruleId: string): void }) {
  const { t } = useTranslation()
  // "What is live today" is the text as it holds: what is planned is left out
  const plans = filter !== 'today' && rule.changes.length > 0
  return (
    <li
      tabIndex={-1}
      className={`flex min-w-0 flex-col gap-1.5 rounded-sm border-t border-border pt-2 outline-none first:border-t-0 first:pt-0 focus-visible:ring-2 focus-visible:ring-accent ${selected ? 'bg-foreground/5' : ''}`}
      data-rule={rule.id}
      data-rule-ref={rule.ref ?? ''}
      data-rule-state={rule.state}
      aria-current={selected || undefined}
    >
      <p className="min-w-0 break-words">
        {rule.ref && <span className="font-medium">{rule.ref} </span>}
        <span data-rule-text="">{rule.text}</span>
      </p>
      {plans && (
        <>
          <p className="text-foreground/70">{t(rule.inText ? 'specs.rules.rule.today' : 'specs.rules.rule.goneChanging')}</p>
          {rule.changes.map((change) => (
            <RuleChange key={change.id} change={change} hrefOf={hrefOf} />
          ))}
          {rule.inText && (
            <div>
              <button type="button" className="rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => onShow(rule.id)} aria-label={t('specs.rules.rule.showLabel', { rule: ruleLabel(rule, 60) })} data-rule-show="">
                {t('specs.rules.rule.show')}
              </button>
            </div>
          )}
        </>
      )}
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
  /** Go to the rule's line in the text. */
  onShow(ruleId: string): void
  onRetry(): void
}

/** The tab's body, apart from the request (unit tests render it with `react-dom/server`). */
export function RulesList({ state, filter, selectedRule, locale, hrefOf, onFilter, onShow, onRetry }: RulesListProps) {
  const { t } = useTranslation()
  const id = useId()
  if (state.status === 'loading') return <p className="text-label-sm text-foreground/70" aria-busy="true">{t('specs.rules.loading')}</p>
  if (state.status === 'error') return <RulesError error={state.error} onRetry={onRetry} />
  const all = state.value.items
  const date = (iso: string) => formatDate(iso, { locale })
  if (all.length === 0) return <p className="text-label-sm text-foreground/70" data-rules-empty="">{t('specs.rules.none')}</p>
  const counts = filterCounts(all)
  const shown = filterRules(all, filter)
  const groups = [
    { id: 'requirements', title: 'specs.rules.group.requirements', rules: shown.filter((r) => r.state !== 'retired' && r.section === 'requirements') },
    { id: 'behaviour', title: 'specs.rules.group.behaviour', rules: shown.filter((r) => r.state !== 'retired' && r.section === 'behaviour') },
    { id: 'retired', title: 'specs.rules.group.retired', rules: shown.filter((r) => r.state === 'retired') },
  ].filter((g) => g.rules.length > 0)
  return (
    <section className="flex min-w-0 flex-col gap-3 text-label-sm" data-rules={shown.length} data-rules-filter={filter}>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-filter`} className="font-medium">{t('specs.rules.filter.label')}</label>
        <select id={`${id}-filter`} className={RULE_FIELD_CLASS} value={filter} onChange={(event) => onFilter(event.target.value as RuleFilter)} data-rules-filter-field="">
          {RULE_FILTERS.map((f) => (
            <option key={f} value={f}>{t(FILTER_KEYS[f].name, { count: counts[f] })}</option>
          ))}
        </select>
      </div>
      {filter === 'today' && <p className="text-foreground/70">{t('specs.rules.filter.todayHint')}</p>}
      {groups.length === 0 ? (
        <p className="text-foreground/70" data-rules-none="">{t(FILTER_KEYS[filter].none)}</p>
      ) : (
        groups.map((g) => (
          <div key={g.id} className="flex min-w-0 flex-col gap-2" data-rules-group={g.id}>
            <h3 id={`${id}-${g.id}`} className="font-semibold">{t(g.title)}</h3>
            <ul className="flex min-w-0 flex-col gap-2" aria-labelledby={`${id}-${g.id}`}>
              {g.rules.map((rule) => (
                <RuleItem key={rule.id} rule={rule} filter={filter} selected={rule.id === selectedRule} hrefOf={hrefOf} date={date} onShow={onShow} />
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  )
}

/** The mark at the end of the rule's line, in the middle of the page and focused. */
function showInText(ruleId: string): void {
  const mark = document.querySelector<HTMLElement>(`[data-rule-mark="${CSS.escape(ruleId)}"]`)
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

  // a mark was pressed: show its rule with what is planned, and put the focus there
  const opened = useRef(0)
  const ready = state.status === 'ready'
  useEffect(() => {
    if (!selected || !ready || selected.seq === opened.current) return
    if (filter === 'today' || filter === 'retired') {
      setFilter('all')
      return
    }
    opened.current = selected.seq
    const item = box.current?.querySelector<HTMLElement>(`[data-rule="${CSS.escape(selected.ruleId)}"]`)
    item?.scrollIntoView({ block: 'nearest' })
    item?.focus({ preventScroll: true })
  }, [selected, ready, filter])

  const key = projectKeyOfPage()
  return (
    <div ref={box} className="flex min-w-0 flex-col gap-3">
      {state.status === 'ready' && <NumberRules ctx={ctx} client={client} rules={state.value.items} />}
      <RulesList
        state={state}
        filter={filter}
        selectedRule={selected?.ruleId ?? null}
        locale={i18n.language || 'en'}
        hrefOf={(spec) => (org && key ? specPath(org.slug, key, spec.slug) : null)}
        onFilter={setFilter}
        onShow={showInText}
        onRetry={() => void reload(false)}
      />
    </div>
  )
}
