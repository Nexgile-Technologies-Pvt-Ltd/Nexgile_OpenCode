/**
 * TIM-4: the first message of a chat in Cowork while its workspace waits in line, in the place of "Sending your message". The message is in this tab only, so the
 * card says to keep it open.
 */
import { useTranslation } from 'react-i18next'
import { platform } from '../../shell/platform'
import { stopWork } from '../line/stop-work'
import { WorkInLine } from '../line/WorkInLine'
import type { ChatInLine } from './chat-start'
import type { AgentsClient } from './workspaces-store'

/** Takes the workspace of a message out of the line, when nobody waits for its answer any more. The message ends with or without an answer to this. */
export function leaveLineQuietly(orgId: string, line: ChatInLine, client: AgentsClient = platform): void {
  void stopWork(client, orgId, { type: 'workspace', workspaceId: line.workspaceId }).catch(() => undefined)
}

export function MessageInLine({ orgId, line, onOut, client = platform }: { orgId: string; line: ChatInLine; onOut(): void; client?: AgentsClient }) {
  const { t } = useTranslation()
  const work = { type: 'workspace', workspaceId: line.workspaceId } as const
  return (
    <div className="font-sans" data-message-in-line="">
      <WorkInLine
        place={{ client, orgId, projectId: null }}
        of="request"
        work={work}
        at={line.place}
        onOut={async () => {
          await stopWork(client, orgId, work)
          onOut()
        }}
        note={t('cloud.line.keepOpen')}
      />
    </div>
  )
}
