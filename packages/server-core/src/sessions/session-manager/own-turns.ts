/**
 * Turns that the agent's program begins by itself: the Claude program does when a command or an agent in the background ended, and when a
 * Monitor saw something. Such a turn belongs in the chat like any other, so a turn of the app shows it (`ChatOptions.goesOnWithOwnTurn`).
 *
 * Nobody knew of them before. The app asked the program about the ended command a second time, what the first answer did stayed unseen,
 * and a question that was sent meanwhile got the answer to the message before it.
 *
 * Part of SessionManager: functions that take `this: SessionManager` are called with it.
 */
import { sessionLog } from './runtime'
import { labelSystemNotice } from './turn-helpers'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

const NOTICE = 'Something that you have in the background has news. Look at it and go on.'

/**
 * Shows the turn that the program of an idle chat began by itself, once however many notices there are of it: one that begins
 * while the chat works is shown when that turn ends. `text` is sent where the program began none after all.
 */
export function goOnWithOwnTurn(this: SessionManager, managed: ManagedSession, text = NOTICE): void {
  const generation = managed.processingGeneration
  if (managed.isProcessing || managed.goesOnAfter === generation) return
  managed.goesOnAfter = generation
  void this.sendMessage(managed.id, labelSystemNotice(text), [], [], { hidden: true, goesOnWithOwnTurn: true })
    .catch(error => sessionLog.error(`Session ${managed.id}: could not show what its agent does by itself:`, error))
    .finally(() => { if (managed.goesOnAfter === generation) managed.goesOnAfter = undefined })
}
