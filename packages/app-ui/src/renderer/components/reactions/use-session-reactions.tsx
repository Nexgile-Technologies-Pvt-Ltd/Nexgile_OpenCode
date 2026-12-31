/**
 * Emoji reactions in a chat (a session): the person toggles theirs through the session's
 * `toggleReaction` command; the server answers with `message_reactions_updated` for every window.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { MessageReaction } from '@nexgile/core/types'
import { personGave } from '@nexgile/shared/reactions'
import type { ResponseReactionsSlot } from '@nexgile/ui'
import { useMemberId, useRightsAllow } from '@/host'
import { ReactButton, ReactionBar } from './Reactions'

/** Toggle the person's `emoji` on `messageId` in `sessionId`: true once saved; a failure is a toast and false. */
export function useToggleSessionReaction(sessionId: string | undefined): (messageId: string, emoji: string) => Promise<boolean> {
  const { t } = useTranslation()
  return React.useCallback(async (messageId: string, emoji: string) => {
    if (!sessionId) return false
    try {
      await window.electronAPI.sessionCommand(sessionId, { type: 'toggleReaction', messageId, emoji })
      return true
    } catch (error) {
      toast.error(t('reactions.couldNotReact'), { description: error instanceof Error ? error.message : undefined })
      return false
    }
  }, [sessionId, t])
}

/** Whether the person's own roles let them react to a message, highlight it and comment on it (CTL-3). */
export const useMayReact = (): boolean => useRightsAllow('threads:toggleReaction')

/** TurnCard's `renderReactions` for a chat: React in the reply's footer, the chips under it. */
export function useResponseReactions(sessionId: string | undefined): ((messageId: string, reactions: MessageReaction[] | undefined) => ResponseReactionsSlot) | undefined {
  const { t } = useTranslation()
  const memberId = useMemberId()
  const toggle = useToggleSessionReaction(sessionId)
  const mayReact = useMayReact()
  const render = React.useCallback((messageId: string, reactions: MessageReaction[] | undefined): ResponseReactionsSlot => {
    // A pick from the picker changes nothing when the person gave it already
    const add = (emoji: string) => (personGave(reactions, emoji, memberId) ? undefined : toggle(messageId, emoji))
    return {
      button: mayReact ? <ReactButton onPick={add} /> : null,
      bar: <ReactionBar reactions={reactions} onToggle={mayReact ? emoji => toggle(messageId, emoji) : undefined} otherName={t('reactions.agent')} />,
    }
  }, [toggle, memberId, mayReact, t])
  return sessionId ? render : undefined
}

/** Toggle the person's `emoji` on a project chat message: true once saved; a failure is a toast and false. */
export function useToggleChatReaction(workspaceId: string, projectSlug: string): (entryId: string, emoji: string) => Promise<boolean> {
  const { t } = useTranslation()
  return React.useCallback(async (entryId: string, emoji: string) => {
    try {
      await window.electronAPI.threads.toggleReaction(workspaceId, projectSlug, entryId, emoji)
      return true
    } catch (error) {
      toast.error(t('reactions.couldNotReact'), { description: error instanceof Error ? error.message : undefined })
      return false
    }
  }, [workspaceId, projectSlug, t])
}
