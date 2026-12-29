/**
 * LIV-5: Accept all and Reject all for every document of an agent's answers. They stand in a menu, of the review bar and of the
 * agent's box, and ask once, with the numbers (`DecideDialog`). What was decided can be undone as one (`undo-stack.ts`).
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCheck, X } from 'lucide-react'
import type { DecideAgentChatChangesResult } from '@nexgile/platform-client'
import { DecideDialog, type Confirming } from '../agent/chat/AgentChangesBox'
import type { ChatPlace } from '../agent/chat/answer'
import { askedUntil, changedDocumentHref, counted, decidedParts, decisionScope, withOpenDocument, type ChangesDecision, type ChangesState, type ChangesStore } from '../agent/chat/changes'
import type { PageBarGroup } from '../components/PageBar'
import { changedDocumentName } from './dock-model'
import { useOpenReview } from './open-review'
import type { UndoStack } from './undo-stack'

export interface EverywhereProps {
  orgId: string
  projectId: string
  /** The chat and its changes; null while there is none. */
  chatId: string | null
  store: ChangesStore | null
  state: ChangesState
  place: ChatPlace | null
  stack: UndoStack
  /** What came of it stands in `state.outcome`. */
  onDone(result: DecideAgentChatChangesResult | null): void
}

export function useEverywhere({ orgId, projectId, chatId, store, state, place, stack, onDone }: EverywhereProps): { menu: PageBarGroup; dialog: ReactNode } {
  const { t, i18n } = useTranslation()
  const open = useOpenReview()
  const [confirming, setConfirming] = useState<Confirming | null>(null)
  const changes = state.changes ? withOpenDocument(state.changes, open) : null
  const scope = changes ? decisionScope(changes, null) : { documents: 0, suggestions: 0 }
  const values = counted(t, i18n.language, scope)
  const entry = (decision: ChangesDecision) => ({
    id: `${decision}-everywhere`,
    label: t(decision === 'accept' ? 'specs.suggestions.dock.acceptEverywhere' : 'specs.suggestions.dock.rejectEverywhere', values),
    icon: decision === 'accept' ? CheckCheck : X,
    onSelect: () => changes && setConfirming({ decision, documentId: null, ...scope, title: null, until: askedUntil(changes) }),
  })
  const isOffered = changes !== null && scope.suggestions > 0 && state.deciding === null
  return {
    menu: { id: 'everywhere', label: t('specs.suggestions.dock.everywhere'), entries: isOffered ? [entry('accept'), entry('reject')] : [] },
    dialog: confirming && store && (
      <DecideDialog
        confirming={confirming}
        locale={i18n.language}
        onClose={() => setConfirming(null)}
        onConfirm={async () => {
          const documents = store.snapshot().changes?.documents ?? []
          const result = await store.decide(confirming.decision, null, confirming.until)
          if (result) {
            const parts = decidedParts(result, documents, { name: (d) => changedDocumentName(d, t), href: (d) => (chatId ? changedDocumentHref(d, place, chatId) : null) })
            stack.add({ orgId, projectId, chatId, decision: result.decision, parts })
          }
          setConfirming(null)
          onDone(result)
        }}
      />
    ),
  }
}
