/**
 * SOU-5 at one rule, in the list of a feature's rules: who asked for it, how well that fits, and the way to what is known of it. Read for all
 * rules of a feature at once and beside the list: a rule whose reason cannot be read says nothing of it, and the rest of the list is as it was.
 */
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { RuleReasonRow } from '@nexgile/platform-client'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { ShellLink } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ruleReasonsPath } from '../paths'
import { shortRule, toneOf } from './model'
import { WishName } from './parts'

/** Pages of a hundred rules: a feature has at most as many as these hold. */
const PAGES = 20
const NONE: ReadonlyMap<string, RuleReasonRow> = new Map()

export interface ReasonsSource {
  client: Pick<SpecsClient, 'call'>
  orgId: string
  projectId: string
  documentId: string
}

/** The rules of a feature that have a reason, by their ids. `isOn` false asks nothing. */
export function useReasonsOfFeature({ client, orgId, projectId, documentId }: ReasonsSource, isOn: boolean, eventsProject: string | null): ReadonlyMap<string, RuleReasonRow> {
  const read = useCallback(async () => {
    if (!isOn) return NONE
    const found = new Map<string, RuleReasonRow>()
    let cursor: string | null = null
    for (let page = 0; page < PAGES; page++) {
      const answer: { rules: RuleReasonRow[]; nextCursor: string | null } = await client.call('specs.ruleReasons.rules', { params: { orgId, projectId }, query: { documentId, ...(cursor ? { cursor } : {}) } })
      for (const row of answer.rules) if (row.best) found.set(row.ruleId, row)
      cursor = answer.nextCursor
      if (cursor === null) break
    }
    return found
  }, [client, documentId, isOn, orgId, projectId])
  const { state } = useQuietRead(read, orgId, isOn ? eventsProject : null)
  return useMemo(() => (state.status === 'ready' ? state.value : NONE), [state])
}

export function RuleReason({ row, orgSlug, projectKey }: { row: RuleReasonRow | undefined; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  if (!row?.best) return null
  const { wish, fit } = row.best
  const isKept = row.state === 'kept'
  return (
    <p className="min-w-0 break-words" data-rule-reason={row.state}>
      <span className="text-foreground/70">{t(row.state === 'maybe' ? 'specs.ruleReasons.atRule.maybe' : 'specs.ruleReasons.atRule.reason')}</span> <WishName wish={wish} orgSlug={orgSlug} projectKey={projectKey} linked />{' '}
      {isKept ? <span className="reasons-chip">{t('specs.ruleReasons.atRule.kept')}</span> : fit !== null && <span className="reasons-chip" data-tone={toneOf(fit)} data-reason-number={fit}>{t('specs.ruleReasons.fit.of', { fit })}</span>}{' '}
      <ShellLink href={ruleReasonsPath(orgSlug, projectKey, row.ruleId)} className={SPECS_LINK} aria-label={t('specs.ruleReasons.atRule.whyLabel', { wish: wish.name, rule: shortRule(row) })} data-rule-reason-link="">{t('specs.ruleReasons.atRule.why')}</ShellLink>
    </p>
  )
}
