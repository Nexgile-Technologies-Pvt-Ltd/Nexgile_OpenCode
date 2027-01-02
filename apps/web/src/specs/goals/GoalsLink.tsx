/**
 * The way from the page Product to the goals (SCP-14), only in a project that has a goal with an ID: how many there are,
 * and how many requirements wait because one of them changed.
 */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecGoals } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import { ShellLink } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { goalsPath } from '../paths'
import { LINK } from './GoalRows'
import { countOf, GOALS_FLAG } from './model'

export function GoalsLinkView({ value, href }: { value: SpecGoals; href: string }) {
  const { t } = useTranslation()
  const goals = countOf(value, 'goals')
  if (value.goals.length === 0) return null
  const facts = [
    t('specs.goals.link.goals', { count: goals }),
    value.withoutGoal > 0 ? t('specs.goals.link.without', { count: value.withoutGoal }) : null,
    value.open > 0 ? t('specs.goals.link.open', { count: value.open }) : null,
  ]
  return (
    <p className={`${SPECS_PANEL} flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-label-sm sm:px-5`} data-goals-link={goals} data-goals-link-open={value.open}>
      <ShellLink href={href} className={LINK}>{t('specs.goals.title')}</ShellLink>
      <span className="min-w-0 text-foreground/70">{facts.filter(Boolean).join(' · ')}</span>
    </p>
  )
}

function Read({ client, orgId, projectId, href }: { client: SpecsClient; orgId: string; projectId: string; href: string }) {
  const read = useCallback(() => client.call('specs.goals.get', { params: { orgId, projectId } }), [client, orgId, projectId])
  const { state, reload } = useQuietRead<SpecGoals>(read, orgId, null)
  useProjectEventsOf(orgId, projectId, (event) => event.type === 'goals.changed' || event.type === 'document.changed', () => void reload(true))
  // the page Product works without it: nothing is said while it is read, or when that is refused
  if (state.status === 'loading') return <div data-answer-waits="" />
  return state.status === 'ready' ? <GoalsLinkView value={state.value} href={href} /> : null
}

export function GoalsLink({ client, orgId, orgSlug, projectId, projectKey }: { client: SpecsClient; orgId: string; orgSlug: string; projectId: string; projectKey: string }) {
  const isOn = useFlag(GOALS_FLAG, orgId)
  return isOn ? <Read client={client} orgId={orgId} projectId={projectId} href={goalsPath(orgSlug, projectKey)} /> : null
}
