/** The chats of this computer as a person looks for them: those of this folder first, the newest on top. */
import type { Session } from '@nexgile/shared/protocol'
import { clean } from '../screen/text'

export interface ChatRow {
  id: string
  label: string
  detail: string
  isHere: boolean
  isCurrent: boolean
}

export function ago(from: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - from) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  return days < 60 ? `${days} ${days === 1 ? 'day' : 'days'} ago` : new Date(from).toISOString().slice(0, 10)
}

export function chatName(session: Pick<Session, 'name' | 'preview' | 'id'>): string {
  return clean(session.name ?? session.preview ?? '').split('\n')[0]!.trim().slice(0, 200) || `Chat ${session.id}`
}

/** Those that a person started and did not put away: no parts of a larger task and no hidden ones. */
export function chatOptions(sessions: Session[], { folder, now, current }: { folder: string; now: number; current?: string }): ChatRow[] {
  const isHere = (session: Session) => session.workingDirectory === folder
  return sessions
    .filter((session) => !session.hidden && !session.isArchived && !session.parentSessionId && !session.taskDraft)
    .toSorted((a, b) => Number(isHere(b)) - Number(isHere(a)) || b.lastMessageAt - a.lastMessageAt)
    .map((session) => ({
      id: session.id,
      label: chatName(session),
      detail: [session.isProcessing ? 'works now' : ago(session.lastMessageAt, now), isHere(session) ? '' : session.workingDirectory ?? ''].filter(Boolean).join(' · '),
      isHere: isHere(session),
      isCurrent: session.id === current,
    }))
}

export type FoundChat = { id: string } | { near: ChatRow[] }

/** The chat that somebody means: by its id, its name, or a part of the name that fits only one. */
export function findChat(rows: ChatRow[], wanted: string): FoundChat {
  const looked = wanted.trim().toLowerCase()
  const exact = rows.find((row) => row.id.toLowerCase() === looked) ?? rows.find((row) => row.label.toLowerCase() === looked)
  if (exact) return exact
  const near = rows.filter((row) => row.id.toLowerCase().startsWith(looked) || row.label.toLowerCase().includes(looked))
  return near.length === 1 ? near[0]! : { near }
}
