import type { Message } from '@nexgile/core/types'

/**
 * Refuses to go back to before a message that the app wrote. A thread's first message is its brief (its task, where it
 * works and how it reports), whatever words the chat shows for it: without it the thread would go on knowing nothing of
 * its task, and Restore would put the brief into the person's message box.
 */
export function assertPersonsPrompt(message: Pick<Message, 'hidden'> | undefined): void {
  if (message?.hidden) throw new Error('This message started the thread: there is nothing before it to go back to. Write to the thread what you want changed instead.')
}
