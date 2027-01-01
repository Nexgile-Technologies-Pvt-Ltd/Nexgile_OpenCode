/** "Look back" beside the transcript of a chat (WIS-6). */
import { lazy, Suspense, useRef } from 'react'
import { useSetAtom } from 'jotai'
import { useTranslation } from 'react-i18next'
import type { Place } from '@nexgile/shared/look-back/types'
import { lookBackPaneAtom } from '@/atoms/look-back'
import { ChatSidePane } from '@/components/app-shell/ChatSidePane'
import { useShowStep } from '@/hooks/useLookBackPane'

const LookBackPanel = lazy(async () => ({ default: (await import('./LookBackPanel')).LookBackPanel }))

export function LookBackPane({ workspaceId, sessionId, isWorking, onClose }: { workspaceId: string; sessionId: string; isWorking: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const show = useShowStep()
  const setPane = useSetAtom(lookBackPaneAtom)
  const inside = useRef<HTMLDivElement>(null)
  const onStep = (place: Place) => {
    show(sessionId, place)
    // Over the transcript of a narrow page it would hide the step
    const pane = inside.current?.closest('aside')
    if (pane && getComputedStyle(pane).position === 'absolute') setPane(null)
  }
  return (
    <ChatSidePane sessionId={sessionId} title={t('lookBack.title')} resizeLabel={t('lookBack.resize')} widthKey="nexgile.lookBack.width" testId="look-back-pane" onClose={onClose}>
      <div ref={inside}><Suspense fallback={null}><LookBackPanel workspaceId={workspaceId} sessionId={sessionId} isWorking={isWorking} onStep={onStep} /></Suspense></div>
    </ChatSidePane>
  )
}
