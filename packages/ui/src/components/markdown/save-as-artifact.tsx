/**
 * Save as artifact on an inline block's toolbar (ART-31, #264).
 *
 * The chat binds a handler for one settled answer (`MarkdownBlockSaveContext`); `Markdown` tells
 * each block where it sits in the message (`MarkdownBlockPathContext`, its line range), so saving
 * the same block again names the same block. Outside a chat answer (a document, a preview, the
 * artifact viewer) no handler is bound and the action is not shown.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { BookmarkPlus } from 'lucide-react'
import type { SavableBlockKind, TableBlockData } from '@nexgile/shared/artifacts/save-from-chat'
import { PreviewBlockAction } from './PreviewBlockChrome'

export interface SaveBlockRequest {
  kind: SavableBlockKind
  /** The fence's source */
  code: string
  /** Where the block sits in the message (its line range) */
  path: string
  /** What the block resolved from a file (a table's rows, a preview's page) */
  resolved?: { table?: TableBlockData; html?: string }
}

/** Bound by a settled chat answer: saves one of its blocks. */
export const MarkdownBlockSaveContext = React.createContext<((request: SaveBlockRequest) => void) | null>(null)

/** The settled answer of a chat that a text is, so that a block of it can say where it stands. */
export const MarkdownAnswerContext = React.createContext<{ sessionId: string; messageId: string } | null>(null)

/** Set by Markdown around each rich block: its path in the message. */
export const MarkdownBlockPathContext = React.createContext<string | null>(null)

export interface SaveBlockAsArtifactActionProps {
  kind: SavableBlockKind
  code: string
  resolved?: SaveBlockRequest['resolved']
}

/** The block toolbar's Save as artifact button; nothing outside a chat answer. */
export function SaveBlockAsArtifactAction({ kind, code, resolved }: SaveBlockAsArtifactActionProps) {
  const { t } = useTranslation()
  const save = React.useContext(MarkdownBlockSaveContext)
  const path = React.useContext(MarkdownBlockPathContext)
  if (!save || !path) return null
  return (
    <PreviewBlockAction
      aria-label={t('artifacts.save.action')}
      icon={<BookmarkPlus />}
      data-testid="block-save-artifact"
      data-block-kind={kind}
      onClick={() => save({ kind, code, path, ...(resolved ? { resolved } : {}) })}
    />
  )
}

/**
 * Save as artifact in a chat (bound by the app around the transcript): the answer's menu saves the
 * whole answer, a block's toolbar saves that block.
 */
export interface ChatSaveAsArtifact {
  saveAnswer: (target: { sessionId: string; messageId: string; text: string }) => void
  saveBlock: (target: { sessionId: string; messageId: string; text: string }, request: SaveBlockRequest) => void
}

export const ChatSaveAsArtifactContext = React.createContext<ChatSaveAsArtifact | null>(null)
