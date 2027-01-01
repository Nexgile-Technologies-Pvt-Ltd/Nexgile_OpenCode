/**
 * The rules of feature documents that a test case checks, on its page (DBR-7, docs/specs/tests.md, "Cases and rules").
 *
 * An accepted one with **Unlink**; one that the agent proposed with its reason, **Accept** and **Decline**; one that the feature
 * does not have any more says so. A person finds a rule by its words, its id or the name of its feature and links it at once.
 * RUL-8: for a rule with a number a person says which side of it the case tests, and a rule that says something else since says
 * so until somebody pressed **It still fits** or chose another limit; both while `specs.rule_tests` is on.
 * People who may not write test cases see the rules alone. The page shows nothing of this while `specs.test_case_rules` is off,
 * and nothing to somebody with a part of the project.
 */
import { unlessGone } from '../specs-errors'
import { LoadingStatus } from '../../shell/LoadingState'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TEST_LIMIT_SIDES, TEST_RULE_LIMITS, type CaseRules as CaseRulesAnswer, type FoundTestRules, type LinkTestRuleBody, type TestLimitSide, type TestRule, type TestRuleLink } from '@nexgile/platform-client'
import { Scale } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { codeOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import { ShellLink } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { featurePath } from '../paths'
import type { TestsProblem } from './errors'
import { FIELD, TestsProblemNotice } from './parts'
import { numbersOf, ruleName, rulesProblem, SIDE_KEYS } from './rules-model'

const L = TEST_RULE_LIMITS
const SMALL = 'h-6 px-1.5 text-label-sm'

interface Place {
  orgSlug: string
  projectKey: string
}

function RuleWords({ rule, at }: { rule: TestRule; at: Place }) {
  const { t } = useTranslation()
  return (
    <div className="min-w-0 flex-1 basis-48 wrap-anywhere">
      {rule.ref && <span className="font-mono text-accent">{rule.ref}</span>} <span {...nameProps(rule.text, 400)} />
      <span className="block text-foreground/70">
        <ShellLink href={featurePath(at.orgSlug, at.projectKey, rule.featureName)} className="underline-offset-2 hover:underline"><span {...nameProps(rule.feature || rule.featureName, 120)} /></ShellLink>
        {rule.gone && <span data-case-rule-gone=""> · {t('specs.tests.rules.gone')}</span>}
      </span>
    </div>
  )
}

/** What a link says besides: which side of a limit of the rule the case tests, and that the rule has other words since. */
function LinkSays({ link, canEdit, isBusy, onSay }: { link: TestRuleLink; canEdit: boolean; isBusy: boolean; onSay(says: LinkTestRuleBody): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { rule, limit, side } = link
  const numbers = numbersOf(rule.text)
  const isStale = limit !== null && !numbers.includes(limit)
  const valueOf = (of: string, on: TestLimitSide) => `${on} ${of}`
  const chosen = limit !== null && side !== null ? valueOf(limit, side) : ''
  const isChangeable = canEdit && !rule.gone
  return (
    <>
      {!isChangeable && chosen !== '' && <p className="text-foreground/70" data-case-rule-limit={chosen}>{t('specs.tests.rules.testsSide', { side: t(SIDE_KEYS[side!], { limit }) })}</p>}
      {isChangeable && (numbers.length > 0 || chosen !== '') && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <label htmlFor={`${id}-limit`} className="text-foreground/70">{t('specs.tests.rules.tests')}</label>
          <select
            id={`${id}-limit`}
            className="h-8 min-w-0 max-w-full rounded-md border border-border bg-background px-2 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
            value={chosen}
            disabled={isBusy}
            aria-label={t('specs.tests.rules.testsOf', { rule: ruleName(rule) })}
            onChange={(event) => {
              const on = TEST_LIMIT_SIDES.find((s) => event.target.value.startsWith(`${s} `))
              onSay(on ? { limit: event.target.value.slice(on.length + 1), side: on } : { limit: null })
            }}
            data-case-rule-limit={chosen}
          >
            <option value="">{t('specs.tests.rules.whole')}</option>
            {isStale && side !== null && <option value={chosen}>{t(SIDE_KEYS[side], { limit })}</option>}
            {numbers.flatMap((number) => TEST_LIMIT_SIDES.map((s) => <option key={valueOf(number, s)} value={valueOf(number, s)}>{t(SIDE_KEYS[s], { limit: number })}</option>))}
          </select>
        </div>
      )}
      {link.changed && !rule.gone && (
        <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-md bg-sunken px-3 py-2" data-case-rule-changed="">
          <p className="min-w-0 flex-1 basis-48 wrap-anywhere">{t(isStale ? 'specs.tests.rules.changedLimit' : 'specs.tests.rules.changed')}</p>
          {canEdit && !isStale && <SecondaryButton className={SMALL} disabled={isBusy} aria-label={t('specs.tests.rules.fitsOf', { rule: ruleName(rule) })} onClick={() => onSay({ fits: true })} data-case-rule-fits="">{t('specs.tests.rules.fits')}</SecondaryButton>}
        </div>
      )}
    </>
  )
}

export interface CaseRulesViewProps {
  at: Place
  items: readonly TestRuleLink[] | null
  canEdit: boolean
  isBusy: boolean
  problem: TestsProblem | null
  /** What a search came to; null before the first one. */
  found: FoundTestRules | null
  isSearching: boolean
  onRetry?: (() => void) | undefined
  onSearch(words: string): void
  onLink(rule: TestRule): void
  /** Takes an accepted link away, or declines a proposed one. */
  onUnlink(rule: TestRule): void
  /** RUL-8: changes what an accepted link says; null while `specs.rule_tests` is off, and nothing of it shows. */
  onSay: ((rule: TestRule, says: LinkTestRuleBody) => void) | null
}

/** The section, apart from the requests (unit tests render it with `react-dom/server`). */
export function CaseRulesView({ at, items, canEdit, isBusy, problem, found, isSearching, onRetry, onSearch, onLink, onUnlink, onSay }: CaseRulesViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useState('')
  const linked = new Set(items?.filter((l) => l.status === 'accepted').map((l) => l.rule.id))
  return (
    <section aria-labelledby={`${id}-h`} className={`${SPECS_PANEL} case-panel flex min-w-0 flex-col gap-3`} data-case-rules={items?.length ?? ''} aria-busy={isBusy}>
      <h2 id={`${id}-h`} className="flex min-w-0 items-center gap-2 text-label-lg font-semibold"><Scale aria-hidden="true" className="size-4 shrink-0 text-accent" />{t('specs.tests.rules.ofCase')}</h2>
      {!items && !problem && <LoadingStatus>{t('specs.tests.rules.loading')}</LoadingStatus>}
      {items?.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.tests.rules.noneOfCase')}</p>}
      {items && items.length > 0 && (
        <ul className="flex flex-col gap-3">
          {items.map((link) => (
            <li key={link.id} className="flex min-w-0 flex-col gap-1.5 text-label-sm" data-case-rule={link.rule.ref ?? link.rule.id} data-case-rule-status={link.status}>
              <div className="flex flex-wrap items-start gap-2">
                <RuleWords rule={link.rule} at={at} />
                {canEdit && link.status === 'accepted' && <SecondaryButton className={SMALL} disabled={isBusy} aria-label={t('specs.tests.rules.unlink', { rule: ruleName(link.rule) })} onClick={() => onUnlink(link.rule)} data-case-rule-unlink="">{t('specs.tests.page.unlink')}</SecondaryButton>}
              </div>
              {link.status === 'accepted' && onSay && <LinkSays link={link} canEdit={canEdit} isBusy={isBusy} onSay={(says) => onSay(link.rule, says)} />}
              {link.status === 'proposed' && (
                <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-md bg-sunken px-3 py-2">
                  <p className="min-w-0 flex-1 basis-48 wrap-anywhere">
                    <span className="font-medium">{t('specs.tests.rules.proposed')}</span>{link.reason && <> <bdi data-case-rule-reason="">{link.reason}</bdi></>}
                  </p>
                  {canEdit && (
                    <span className="flex gap-2">
                      <SecondaryButton className={SMALL} disabled={isBusy} aria-label={t('specs.tests.rules.acceptOne', { rule: ruleName(link.rule) })} onClick={() => onLink(link.rule)} data-case-rule-accept="">{t('specs.tests.rules.accept')}</SecondaryButton>
                      <SecondaryButton className={SMALL} disabled={isBusy} aria-label={t('specs.tests.rules.declineOne', { rule: ruleName(link.rule) })} onClick={() => onUnlink(link.rule)} data-case-rule-decline="">{t('specs.tests.rules.decline')}</SecondaryButton>
                    </span>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <TestsProblemNotice problem={problem} onRetry={onRetry} />
      {canEdit && items && (
        <>
          <form
            className="flex flex-wrap items-end gap-2"
            role="search"
            aria-label={t('specs.tests.rules.find')}
            onSubmit={(event) => {
              event.preventDefault()
              if (words.trim()) onSearch(words.trim())
            }}
          >
            <div className="flex min-w-0 flex-1 basis-36 flex-col gap-1.5">
              <label htmlFor={`${id}-q`} className="text-label-sm font-medium">{t('specs.tests.rules.find')}</label>
              <input id={`${id}-q`} type="search" className={FIELD} value={words} autoComplete="off" maxLength={L.queryChars} aria-describedby={`${id}-hint`} onChange={(event) => setWords(event.target.value)} data-case-rule-search="" />
            </div>
            <SecondaryButton type="submit" disabled={words.trim() === ''} data-case-rule-find="">{t(isSearching ? 'specs.tests.rules.searching' : 'specs.tests.rules.search')}</SecondaryButton>
            <p id={`${id}-hint`} className="basis-full text-label-sm text-foreground/70">{t('specs.tests.rules.findHint')}</p>
          </form>
          <div role="status" className="text-label-sm text-foreground/70 empty:hidden" data-case-rule-found={found?.items.length ?? ''}>
            {found && (found.items.length === 0 ? t('specs.tests.rules.noneFound') : t(found.isMore ? 'specs.tests.rules.foundMore' : 'specs.tests.rules.found', { count: found.items.length }))}
          </div>
          {found && found.items.length > 0 && (
            <ul className="flex max-h-80 flex-col gap-3 overflow-y-auto" tabIndex={0} aria-label={t('specs.tests.rules.results')} data-case-rule-results="">
              {found.items.map((rule) => (
                <li key={rule.id} className="flex flex-wrap items-start gap-2 text-label-sm" data-case-rule-result={rule.ref ?? rule.id}>
                  <RuleWords rule={rule} at={at} />
                  {linked.has(rule.id) ? (
                    <span className="text-foreground/70">{t('specs.tests.rules.linked')}</span>
                  ) : (
                    <SecondaryButton className={SMALL} disabled={isBusy} aria-label={t('specs.tests.rules.link', { rule: ruleName(rule) })} onClick={() => onLink(rule)} data-case-rule-link="">{t('specs.tests.page.link')}</SecondaryButton>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}

export function CaseRules({ orgId, projectId, caseId, at, canEdit, client, onChanged }: { orgId: string; projectId: string; caseId: string; at: Place; canEdit: boolean; client: SpecsClient; onChanged(): void }) {
  const [items, setItems] = useState<readonly TestRuleLink[] | null>(null)
  const [problem, setProblem] = useState<{ words: TestsProblem; isOfList: boolean } | null>(null)
  const [found, setFound] = useState<FoundTestRules | null>(null)
  const [isSearching, setIsSearching] = useState(false)
  const [isBusy, setIsBusy] = useState(false)
  const reads = useRef(0)
  const searches = useRef(0)
  const sending = useRef(false)
  const isSaying = useFlag('specs.rule_tests', orgId)
  const failed = (error: unknown, isOfList: boolean) => setProblem({ words: rulesProblem(error), isOfList })

  const read = useCallback(async () => {
    const mine = ++reads.current
    try {
      const answer = await client.call('specs.testCaseRules.ofCase', { params: { orgId, caseId } })
      if (mine !== reads.current) return
      setItems(answer.items)
      setProblem((now) => (now?.isOfList ? null : now))
    } catch (error) {
      if (mine === reads.current) failed(error, true)
    }
  }, [caseId, client, orgId])
  useEffect(() => {
    void read()
    return () => {
      reads.current += 1
    }
  }, [read])
  useProjectEvents(orgId, projectId, () => {
    if (!sending.current) void read()
  })

  /** Null: what was to be taken away is gone already, so the list is read as it is now. */
  async function change(send: () => Promise<CaseRulesAnswer | null>) {
    if (sending.current) return
    sending.current = true
    setIsBusy(true)
    setProblem(null)
    // an answer that is older than the change must not come after it
    reads.current += 1
    try {
      const now = await send()
      if (now) setItems(now.items)
      else void read()
      onChanged()
    } catch (error) {
      // somebody took the link away, or declined it, in the meantime
      if (codeOf(error) === 'not_found') setProblem({ words: { key: 'specs.tests.rules.changedMeanwhile' }, isOfList: false })
      else failed(error, false)
      void read()
    } finally {
      sending.current = false
      setIsBusy(false)
    }
  }

  /** The words that were sent last count: an answer to others that comes after them is not shown under them. */
  async function search(words: string) {
    const mine = ++searches.current
    const isLast = () => mine === searches.current
    setIsSearching(true)
    setProblem(null)
    try {
      const answer = await client.call('specs.testCaseRules.find', { params: { orgId, projectId }, query: { q: words } })
      if (isLast()) setFound(answer)
    } catch (error) {
      if (isLast()) failed(error, false)
    } finally {
      if (isLast()) setIsSearching(false)
    }
  }

  return (
    <CaseRulesView
      at={at}
      items={items}
      canEdit={canEdit}
      isBusy={isBusy}
      problem={problem?.words ?? null}
      found={found}
      isSearching={isSearching}
      onRetry={problem?.isOfList ? () => void read() : undefined}
      onSearch={(words) => void search(words)}
      onLink={(rule) => void change(() => client.call('specs.testCaseRules.link', { params: { orgId, caseId, ruleId: rule.id } }))}
      onUnlink={(rule) => void change(() => unlessGone(client.call('specs.testCaseRules.unlink', { params: { orgId, caseId, ruleId: rule.id } })))}
      onSay={isSaying ? (rule, says) => void change(() => client.call('specs.testCaseRules.link', { params: { orgId, caseId, ruleId: rule.id }, body: says })) : null}
    />
  )
}
