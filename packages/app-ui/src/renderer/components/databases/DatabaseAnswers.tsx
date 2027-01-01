/**
 * What the host can do with the answers to questions about data (WIS-5, docs/cloud/data-questions.md), for every place of the app that shows a text: the buttons of a
 * card in a chat, and the pages that somebody kept. On desktop there is little of it: the card has its statement and its file, a kept page says where it is, and an answer of the company map is asked again (USE-2).
 */
import * as React from 'react'
import { type AnswerPlace, DataAnswerActionsContext, type DataAnswerActionsProps, DataAnswerEntryContext, DataAnswerWorkedOutContext, DataAskedContext, DataPageContext } from '@nexgile/ui'
import { pageBlock } from '@nexgile/shared/databases/answer'
import { useAppShellContext } from '@/context/AppShellContext'
import { databasesOfHost, peekAppHost, useDatabasesOffered } from '@/host'
import { useArtifactRights } from '@/hooks/useArtifactRights'
import { useShowWorkedOut } from './WorkedOutPlace'

/** The page as a creation. One that is there already for this answer stays as it is: nobody gets a second version of the same. */
async function keepAsCreation(workspaceId: string, at: AnswerPlace, { id, title }: { id: string; title: string }): Promise<void> {
  const api = window.electronAPI
  const content = pageBlock(id, title)
  const before = (await api.listArtifacts(workspaceId)).find(({ savedFrom }) => savedFrom?.sessionId === at.sessionId && savedFrom.messageId === at.messageId && savedFrom.block === at.block)
  const now = before && await api.getArtifactVersion(workspaceId, before.id).catch(() => null)
  if (now && 'content' in now && now.content.trim() === content.trim()) return
  await api.saveArtifactFromChat(workspaceId, { ...at, type: 'doc', content, name: title.slice(0, 80).replace(/[\uD800-\uDBFF]$/, '') })
}

function AnswerActions({ card, first, onCard, at }: DataAnswerActionsProps) {
  const { activeWorkspaceId } = useAppShellContext()
  const { mayWrite } = useArtifactRights()
  const { AnswerActions: Actions } = databasesOfHost()!
  const mayMake = mayWrite('doc')
  const onKept = React.useMemo(() => (activeWorkspaceId && at && mayMake
    ? (page: { id: string; title: string }) => keepAsCreation(activeWorkspaceId, at, page)
    : null), [activeWorkspaceId, at, mayMake])
  return <Actions card={card} first={first} onCard={onCard} chat={at?.sessionId ?? null} onKept={onKept} />
}

export function DatabaseAnswers({ children }: { children: React.ReactNode }) {
  const isOffered = useDatabasesOffered()
  const databases = databasesOfHost()
  const show = useShowWorkedOut()
  const workedOut = React.useMemo(() => (isOffered && databases && show ? { show } : null), [isOffered, databases, show])
  return (
    <DataAnswerActionsContext.Provider value={isOffered && databases ? AnswerActions : null}>
      <DataAnswerEntryContext.Provider value={databases?.useMapEntry() ?? null}>
        <DataAnswerWorkedOutContext.Provider value={workedOut}>
          <DataAskedContext.Provider value={peekAppHost()?.companyMap?.Asked ?? null}>
            <DataPageContext.Provider value={databases?.KeptPage ?? null}>{children}</DataPageContext.Provider>
          </DataAskedContext.Provider>
        </DataAnswerWorkedOutContext.Provider>
      </DataAnswerEntryContext.Provider>
    </DataAnswerActionsContext.Provider>
  )
}
