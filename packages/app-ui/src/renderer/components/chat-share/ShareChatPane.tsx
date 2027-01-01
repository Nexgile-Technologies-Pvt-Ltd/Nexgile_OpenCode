/** "Share this chat" (SHW-4): with whom, and what leaves the workspace. The panel is the host's, as is the line that says who reads along. */
import { useTranslation } from 'react-i18next'
import { ChatSidePane } from '@/components/app-shell/ChatSidePane'
import { chatSharesOfHost } from '@/host'

export function ShareChatPane({ sessionId, isWorking, onClose }: { sessionId: string; isWorking: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const Panel = chatSharesOfHost()?.Panel
  if (!Panel) return null
  return (
    <ChatSidePane sessionId={sessionId} title={t('chat.share.title')} resizeLabel={t('chat.share.resize')} widthKey="nexgile.chatShare.width" testId="share-chat-pane" onClose={onClose}>
      <Panel chatId={sessionId} isWorking={isWorking} />
    </ChatSidePane>
  )
}

/** Under the last message: who has the shared chat open now. */
export function ReadingAlong({ sessionId }: { sessionId: string }) {
  const Reading = chatSharesOfHost()?.Reading
  return Reading ? <Reading chatId={sessionId} /> : null
}
