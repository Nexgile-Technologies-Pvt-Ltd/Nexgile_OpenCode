/**
 * What the bar of one change request says on the new screens (SHL-6): its state, **Decide** for the people whose turn it is, and what
 * else can be done with it in the menu. A draft is sent, saved and deleted under its form, which knows what is written.
 */
import { useTranslation } from 'react-i18next'
import { Copy, Gavel, GitPullRequestArrow, ListChecks, Undo2 } from 'lucide-react'
import type { ChangeRequest, ChangeRequestAction } from '@nexgile/platform-client'
import type { OwnInBar } from '../components/FrameBar'
import type { PageBarState } from '../components/PageBar'
import { useVersionTimes } from '../versions/parts'
import { shownState, STATE_KEYS, type ShownState } from './model'

const TONES: Readonly<Record<ShownState, NonNullable<PageBarState['tone']>>> = { draft: 'neutral', in_review: 'wait', accepted: 'good', refused: 'bad', postponed: 'neutral', done: 'good' }

export interface ChangeInBar {
  /** The page with all of them. */
  listHref: string
  /** "Decide", or "Decide for Maya" for a deputy. */
  decide: string
  may(action: ChangeRequestAction): boolean
  copying: boolean
  onOpen(dialog: 'decide' | 'takeBack' | 'finish'): void
  onCopy(): void
}

export function useChangeInBar(): (r: ChangeRequest, given: ChangeInBar) => OwnInBar {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  return (r, { listHref, decide, may, copying, onOpen, onCopy }): OwnInBar => {
    const state = shownState(r)
    return {
      state: { label: t(STATE_KEYS[state]), tone: TONES[state] },
      fact: `${r.key} · ${t('specs.changes.createdBy', { name: r.createdBy.name ?? t('specs.members.unnamed'), time: dateTime(r.createdAt) })}`,
      action: may('decide') && { id: 'decide', label: decide, icon: Gavel, data: { 'data-change-action': 'decide' }, onSelect: () => onOpen('decide') },
      entries: [
        may('take_back') && { id: 'take-back', label: t('specs.changes.takeBack.open'), icon: Undo2, data: { 'data-change-action': 'take-back' }, onSelect: () => onOpen('takeBack') },
        may('finish') && { id: 'finish', label: t('specs.changes.finish.open'), icon: ListChecks, data: { 'data-change-action': 'finish' }, onSelect: () => onOpen('finish') },
        may('copy') && { id: 'copy', label: t('specs.changes.copy'), icon: Copy, busy: copying, data: { 'data-change-action': 'copy' }, onSelect: onCopy },
        { id: 'requests', label: t('specs.changes.back'), icon: GitPullRequestArrow, href: listHref, data: { 'data-changes-back': '' } },
      ],
    }
  }
}
