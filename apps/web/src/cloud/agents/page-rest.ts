/**
 * Whether the page of a workspace that nobody has touched for a while may let its connection rest (`restWhenLeft`), after which the workspace can fall asleep. Not while
 * somebody may watch an agent, a file is on its way, or an answer is.
 */
import { isWorkUnderWay } from '@/lib/work-under-way'
import type { WebHost } from '../../host/create-web-host'

export function mayRest({ client, uploads }: { client: Pick<WebHost['client'], 'isConnected' | 'waitsForAnswer'>; uploads?: Pick<NonNullable<WebHost['uploads']>, 'state'> }): boolean {
  const isSending = uploads?.state().uploads.some(({ step, isPaused, needsFile, problem }) => step !== 'done' && !isPaused && !needsFile && problem === null) ?? false
  return client.isConnected && !client.waitsForAnswer && !isSending && !isWorkUnderWay()
}
