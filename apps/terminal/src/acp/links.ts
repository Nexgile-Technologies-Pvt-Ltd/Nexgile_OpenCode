/** What an editor cannot show (a creation, a recording, the work in another chat) is a link that opens it in our app. */
import type { ActivityItem } from '@nexgile/ui/chat/turn-utils'
import { clean } from '../screen/text'
import type { ContentBlock } from './protocol'

const appLink = (workspaceId: string, ...parts: string[]): string => ['nexgilecode://workspace', workspaceId, ...parts].map((part, i) => (i ? encodeURIComponent(part) : part)).join('/')

export const chatLink = (workspaceId: string, chatId: string): string => appLink(workspaceId, 'allSessions', 'session', chatId)

/** Tools whose work goes on in another chat, by the last part of their names */
const ELSEWHERE = /(?:^|__)(?:start_thread|spawn_session)$/
const RECORDING = /(?:^|__)browser_/

export function linksOf(step: ActivityItem, { workspaceId, chatId }: { workspaceId: string; chatId: string }): ContentBlock[] {
  if (step.status !== 'completed') return []
  const { artifact, toolName = '', content = '' } = step
  if (artifact) {
    return artifact.action === 'deleted' ? [] : [{ type: 'resource_link', uri: appLink(workspaceId, 'artifacts', artifact.id), name: clean(artifact.name ?? 'The creation'), description: 'Opens in the Nexgile app' }]
  }
  const inTheApp = (name: string): ContentBlock[] => [{ type: 'resource_link', uri: chatLink(workspaceId, chatId), name, description: 'Opens this chat in the Nexgile app' }]
  if (ELSEWHERE.test(toolName)) return inTheApp('The work in the app')
  if (RECORDING.test(toolName) && /\.(?:gif|webm|mp4)\b/.test(content)) return inTheApp('The recording in the app')
  return []
}
