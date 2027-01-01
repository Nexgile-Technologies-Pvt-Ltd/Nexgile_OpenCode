/**
 * NXT-1: the door to the list from where something was decided or done: beside a meeting, on the page of a finished run and on a decided open
 * point. The first press has an agent look what follows in the other systems; from then on it leads to that list.
 */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { ListChecks } from 'lucide-react'
import type { OutsideListSummary, OutsideLookBody } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { useFlagOffByDefault } from '../../shell/flags'
import { wayFromHere } from '../../shell/router'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import { useProjectEventsOf } from '../design-docs/links-store'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { useSendOf } from '../hooks/use-send'
import { outsideListPath } from '../paths'
import { OUTSIDE_ACTIONS_FLAG } from './flag'
import { countWords } from './model'
import { isOfLists, outsideProblem, type OutsideClient } from './use-outside-list'

type Of = Exclude<OutsideLookBody, { from: 'question' }>
const isOf = (list: OutsideListSummary, of: Of): boolean =>
  of.from === 'meeting' ? list.from === 'meeting' && list.fileId === of.fileId : of.from === 'run' ? list.from === 'run' && list.run?.id === of.runId : list.from === 'decision' && list.point?.id === of.pointId

export interface WhatFollowsProps {
  client: OutsideClient
  at: { orgId: string; projectId: string; orgSlug: string; projectKey: string }
  of: Of
}
export function WhatFollows(props: WhatFollowsProps) {
  const isOn = useFlagOffByDefault(OUTSIDE_ACTIONS_FLAG, props.at.orgId) === 'on'
  return isOn ? <Door {...props} /> : null
}

function Door({ client, at, of }: WhatFollowsProps) {
  const { t, i18n } = useTranslation()
  const { orgId, projectId } = at
  const read = useCallback(() => client.call('specs.outsideActions.lists', { params: { orgId, projectId }, query: {} }), [client, orgId, projectId])
  const { state, reload } = useQuietRead(read, orgId, null)
  useProjectEventsOf(orgId, projectId, isOfLists, () => void reload(true))
  const { busy, problem, send } = useSendOf(outsideProblem, () => void reload(true))
  // it says nothing while it is read: what comes together with it stands below it already
  if (state.status === 'loading') return <div data-answer-waits="" />
  // nothing depends on it: when it cannot be read, the page is as it always was
  if (state.status !== 'ready') return null
  const { lists, kinds, canLook } = state.value
  const list = lists.find((l) => isOf(l, of))
  if (list) return (
    <p className="min-w-0 text-label-sm wrap-anywhere" data-what-follows={list.id}>
      <ShellLink href={outsideListPath(at.orgSlug, at.projectKey, list.id)} className={`${SPECS_LINK} text-accent`}>{t('specs.outsideActions.door.open')}</ShellLink>{' '}
      <span className="text-secondary">{list.state === 'looking' ? t('specs.outsideActions.chip.lookingFor') : countWords(list.counts, t, i18n.language || 'en')}</span>
    </p>
  )
  if (!canLook || kinds.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5" data-what-follows="">
      <SecondaryButton
        disabled={busy} className="gap-1.5" data-what-follows-look=""
        onClick={() => void send(async () => {
          const leadOn = wayFromHere()
          const made = await client.call('specs.outsideActions.look', { params: { orgId, projectId }, body: of })
          leadOn(outsideListPath(at.orgSlug, at.projectKey, made.id))
        })}
      >
        <ListChecks aria-hidden="true" className="size-4 shrink-0" />
        {t(busy ? 'specs.outsideActions.door.starting' : 'specs.outsideActions.door.look')}
      </SecondaryButton>
      <p className="text-caption text-secondary">{t('specs.outsideActions.door.about')}</p>
      <SpecsProblemNotice problem={problem} />
    </div>
  )
}
