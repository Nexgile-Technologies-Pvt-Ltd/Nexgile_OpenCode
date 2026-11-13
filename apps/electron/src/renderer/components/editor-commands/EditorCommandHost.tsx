/**
 * Runs the editor commands typed in a session's composer (MSH-09): `/btw` opens the side pane
 * (and asks the question), the others open a command card. Rendered once per chat page.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtomValue, useSetAtom } from 'jotai'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { NewSpecDialog } from '@/components/specs/NewSpecDialog'
import type { SpecNewVariant } from '@nexgile/shared/slash-commands'
import { editorCommandRequestAtom, toggleBtwPaneAtom } from '@/atoms/editor-commands'
import { useAskSideQuestion } from './BtwPane'
import {
  BatchCard,
  ContextCard,
  GoalCard,
  ImportCard,
  MemoryCard,
  MigrateCard,
  SpecCard,
  type EditorCard,
  type EditorCardContext,
} from './EditorCommandCards'

export interface EditorCommandHostProps {
  sessionId: string
  workspaceId: string | null
  workingDirectory?: string
  onSendMessage: (text: string) => void
}

const CARD_TITLE_KEYS: Record<EditorCard['kind'], string> = {
  context: 'editorCommands.context.title',
  memory: 'editorCommands.memory.title',
  goal: 'editorCommands.goal.title',
  batch: 'editorCommands.batch.title',
  import: 'editorCommands.import.title',
  migrate: 'editorCommands.migrate.title',
  spec: 'editorCommands.spec.title',
}

export function EditorCommandHost({ sessionId, workspaceId, workingDirectory, onSendMessage }: EditorCommandHostProps) {
  const { t } = useTranslation()
  const request = useAtomValue(editorCommandRequestAtom)
  const toggleBtw = useSetAtom(toggleBtwPaneAtom)
  const ask = useAskSideQuestion(sessionId)
  const [card, setCard] = React.useState<EditorCard | null>(null)
  const [cardKey, setCardKey] = React.useState(0)
  const [newSpec, setNewSpec] = React.useState<{ name: string; variant?: SpecNewVariant; description?: string } | null>(null)
  // A command typed before this page mounted is not run again
  const handledSeq = React.useRef(request?.seq ?? 0)

  React.useEffect(() => {
    if (!request || request.sessionId !== sessionId || request.seq <= handledSeq.current) return
    handledSeq.current = request.seq
    const { command } = request
    const open = (next: EditorCard) => {
      setCard(next)
      setCardKey(k => k + 1)
    }
    switch (command.id) {
      case 'btw':
        toggleBtw({ sessionId, open: true })
        if (command.question) void ask(command.question)
        break
      case 'context': open({ kind: 'context' }); break
      case 'memory': open({ kind: 'memory', command }); break
      case 'goal': open({ kind: 'goal', command }); break
      case 'batch': open({ kind: 'batch', command }); break
      case 'import': open({ kind: 'import', command }); break
      case 'migrate-to-skills': open({ kind: 'migrate', command }); break
      case 'spec': open({ kind: 'spec', command }); break
    }
  }, [request, sessionId, toggleBtw, ask])

  const close = React.useCallback(() => setCard(null), [])
  const ctx: EditorCardContext = React.useMemo(() => ({
    sessionId,
    workspaceId,
    workingDirectory,
    sendMessage: onSendMessage,
    close,
  }), [sessionId, workspaceId, workingDirectory, onSendMessage, close])

  return (
    <>
      <Dialog open={!!card} onOpenChange={value => { if (!value) close() }}>
        {card && (
          <DialogContent className="max-w-lg" data-editor-card={card.kind}>
            <DialogHeader>
              <DialogTitle>{t(CARD_TITLE_KEYS[card.kind])}</DialogTitle>
              <DialogDescription>{t(`slash.editor.${card.kind === 'migrate' ? 'migrate-to-skills' : card.kind}.description`)}</DialogDescription>
            </DialogHeader>
            <div key={cardKey}>
              {card.kind === 'context' && <ContextCard ctx={ctx} />}
              {card.kind === 'memory' && <MemoryCard ctx={ctx} command={card.command} />}
              {card.kind === 'goal' && <GoalCard ctx={ctx} command={card.command} />}
              {card.kind === 'batch' && <BatchCard ctx={ctx} command={card.command} />}
              {card.kind === 'import' && <ImportCard ctx={ctx} command={card.command} />}
              {card.kind === 'migrate' && <MigrateCard ctx={ctx} command={card.command} />}
              {card.kind === 'spec' && <SpecCard ctx={ctx} command={card.command} onNewSpec={(name, options) => setNewSpec({ name, ...options })} />}
            </div>
          </DialogContent>
        )}
      </Dialog>
      {workspaceId && (
        <NewSpecDialog
          open={newSpec !== null}
          onOpenChange={value => { if (!value) setNewSpec(null) }}
          workspaceId={workspaceId}
          workingDirectory={workingDirectory}
          initialName={newSpec?.name}
          initialVariant={newSpec?.variant}
          initialDescription={newSpec?.description}
        />
      )}
    </>
  )
}
