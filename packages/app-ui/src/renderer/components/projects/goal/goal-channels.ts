/** What the page Goal shows of a channel in which the workstream lives (AUT-8), from the chat that the workspace keeps. No React, no window. docs/cloud/workstreams-in-chat.md. */
import type { ProjectChatEntry } from '@nexgile/shared/threads/types'

/** So many of what people wrote there last; the chat has all of it. */
const SAID = 3

export interface GoalChannel {
  id: string
  /** "# build in Slack" */
  room: string
  /** Its last summary there: the first paragraph says how it stands. */
  report?: { entryId: string; at: string; text: string }
  /** What people wrote there since, the oldest first. `isKept`: the coordinator wrote it into the memory of the workstream. */
  said: Array<{ entryId: string; name: string; text: string; isKept: boolean }>
}

/** The first paragraph of a summary, as people read it: the summary is Markdown in which names and titles are escaped. */
export const firstWords = (summary: string): string => summary.trim().split(/\n\s*\n/, 1)[0]!.replace(/\\([\\`*_{}[\]()<>#+\-.!|~@])/g, '$1')

export function goalChannels(channels: ReadonlyArray<{ id: string; room: string }>, chat: readonly ProjectChatEntry[]): GoalChannel[] {
  return channels.map(({ id, room }) => {
    const at = chat.findLastIndex(entry => entry.kind === 'event' && entry.event === 'channel_report' && entry.channel?.home === id)
    const last = chat[at]
    const said = chat.slice(at + 1).flatMap(entry => (entry.kind === 'user_message' && entry.channel?.home === id && !entry.deletedAt && entry.text.trim()
      ? [{ entryId: entry.id, name: entry.author?.name ?? '', text: entry.text.trim(), isKept: entry.remembered === true }]
      : []))
    return {
      id, room: room.replace(/^#(?=[^#\s])/, '# '), said: said.slice(-SAID),
      ...(last?.kind === 'event' && last.channel ? { report: { entryId: last.id, at: last.channel.at, text: firstWords(last.detail ?? '') } } : {}),
    }
  })
}
