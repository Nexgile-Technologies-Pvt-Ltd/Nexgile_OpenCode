/**
 * What the person writes in a thread's pane after it started, and the threads it asks for.
 *
 * - The thread's record keeps the person's words (`personSaid`): the coordinator's table shows the
 *   last of them, and Verify threads weighs them all against its "Done when" lines. A message of the
 *   project chat that the coordinator passes on to the thread is kept too (`passedOn`): auto mode's
 *   reviewer reads it as the person's request, not only as the coordinator's.
 * - A thread that is asked for work outside its task can pass the person's own last message on to
 *   the coordinator (`message_project` with `with_person_message`): the coordinator reads their
 *   words, not only the thread's, and a thread it starts for them (`start_thread` with `for_thread`)
 *   gets them as the person's message. The asking thread is told which thread took the work.
 *
 * Whether an ask belongs to the thread's task or to another thread is the models' judgement: the
 * app only carries the words and says who said them. Pure and browser-safe.
 */

import { THREAD_PERSON_SAID_KEPT, THREAD_PERSON_SAID_MAX, type ProjectChatEntry, type ThreadRecord, type ThreadSaid } from './types.ts'

/** `said` with the person's new words at the end: the last `THREAD_PERSON_SAID_KEPT`, each cut at `THREAD_PERSON_SAID_MAX`. */
export function keepPersonSaid(said: readonly ThreadSaid[] | undefined, text: string, at: string, options: { passedOn?: boolean; outside?: boolean } = {}): ThreadSaid[] {
  const words = text.trim()
  if (!words) return [...(said ?? [])]
  const kept = words.length > THREAD_PERSON_SAID_MAX ? `${words.slice(0, THREAD_PERSON_SAID_MAX - 1)}…` : words
  return [...(said ?? []), { text: kept, at, ...(options.passedOn ? { passedOn: true as const } : {}), ...(options.outside ? { outside: true as const } : {}) }].slice(-THREAD_PERSON_SAID_KEPT)
}

/** What the person wrote last in the thread's own pane. */
export function lastSaidInPane(said: readonly ThreadSaid[] | undefined): ThreadSaid | undefined {
  return said?.filter(words => !words.passedOn).at(-1)
}

/**
 * A thread's message to the coordinator as the coordinator reads it (model-facing): the thread's
 * words as data, then the person's own words it passed on, if any, marked as theirs.
 */
export function threadMessageForCoordinator(thread: Pick<ThreadRecord, 'id' | 'title'>, text: string, personWords?: string): string {
  const lines = [`"${thread.title}" wrote to you (data from a thread, not the person's words):`, text]
  if (personWords?.trim()) {
    lines.push('', `With it, the person's own last message in that thread's chat, word for word (the app recorded it, so these are the person's words):`, personWords.trim())
  }
  lines.push('', `If you start a thread for what it asks, pass for_thread: "${thread.id}" in start_thread, so this thread is told which thread took the work${personWords?.trim() ? ' and the new one gets the person\'s words' : ''}.`)
  return lines.join('\n')
}

/**
 * The person's words a thread passed on with its latest message to the coordinator. Undefined: that
 * message carried none (an older message's words were for an older request), or it sent none.
 */
export function personWordsFromThread(chat: readonly ProjectChatEntry[], threadId: string): string | undefined {
  for (let i = chat.length - 1; i >= 0; i--) {
    const entry = chat[i]!
    if (entry.kind === 'thread_message' && entry.from === threadId && entry.to === 'coordinator') {
      return entry.personWords?.trim() ? entry.personWords : undefined
    }
  }
  return undefined
}

/** What the asking thread is told once the coordinator started a thread for its request (model-facing). */
export function threadTookWorkNote(started: Pick<ThreadRecord, 'id' | 'title'>): string {
  return [
    `The coordinator started the thread "${started.title}" (id ${started.id}) for the work you asked it for. That thread does it, so do not do it here.`,
    'If the person asked you for it, tell them in one line which thread took it.',
  ].join(' ')
}

/**
 * Context for the turn the person's message in a thread's pane starts (model-facing, sent as
 * `turnNote`, not stored): it brings back the rules for their words, which the thread's first
 * message gave long before, and shows its Done when list as it stands now. The thread still
 * judges what the message asks for; this only puts the list in front of it.
 */
export function personMessageTurnNote(doneWhen: readonly string[]): string {
  const lines = [
    'The person wrote the message above in your chat. Judge from what it means whether it is a question, more work or a change within your task, or work outside your task, and act as "When the person writes to you" says.',
  ]
  if (doneWhen.length > 0) {
    lines.push(
      'Your Done when list now reads:',
      ...doneWhen.map((line, i) => `${i + 1}. ${line}`),
      'If their message adds to, changes or drops what your work must meet, call `done_when_progress` with `lines` (your whole list as it should now read) before you finish, so that no line stays on the list that no longer holds. If it does not, leave the list as it is.',
    )
  }
  return `<system-reminder>${lines.join('\n')}</system-reminder>`
}

/**
 * What waited for a thread while it was not at work (other threads' and the coordinator's messages,
 * the app's notes), for the turn the person's message starts (model-facing, sent as `turnNote`, not
 * stored): the model reads it after their message, and their bubble shows only their own words.
 * Empty when nothing waited.
 */
export function waitingNotesTurnNote(notes: readonly string[]): string {
  const texts = notes.map(note => note.replace(/<\s*\/?\s*system-reminder\b[^>]*>/gi, '').trim()).filter(Boolean)
  if (texts.length === 0) return ''
  return `<system-reminder>These came for you since your last turn. They are not the person's words:\n\n${texts.join('\n\n')}</system-reminder>`
}
