/**
 * Emoji reactions in a chat (a session): the person toggles theirs through the session's
 * `toggleReaction` command; the server answers with `message_reactions_updated` for every window.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { MessageReaction } from '@nexgile/core/types'
import type { ResponseReactionsSlot } from '@nexgile/ui'
import { ReactButton, ReactionBar } from './Reactions'

/** Whether the person already gave `emoji` (a pick from the picker then changes nothing). */
export function personGave(reactions: readonly MessageReaction[] | undefined, emoji: string): boolean {
  return !!reactions?.some(r => r.by === 'person' && r.emoji === emoji)
}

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

/** TurnCard's `renderReactions` for a chat: React in the reply's footer, the chips under it. */
export function useResponseReactions(sessionId: string | undefined): ((messageId: string, reactions: MessageReaction[] | undefined) => ResponseReactionsSlot) | undefined {
  const { t } = useTranslation()
  const toggle = useToggleSessionReaction(sessionId)
  const render = React.useCallback((messageId: string, reactions: MessageReaction[] | undefined): ResponseReactionsSlot => {
    const add = (emoji: string) => (personGave(reactions, emoji) ? undefined : toggle(messageId, emoji))
    return {
      button: <ReactButton onPick={add} />,
      bar: <ReactionBar reactions={reactions} onToggle={emoji => toggle(messageId, emoji)} otherName={t('reactions.agent')} />,
    }
  }, [toggle, t])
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
