/** What a chat says about the attachments that the server did not store, so that the message went without them. */
import { notStoredBecause } from '@nexgile/shared/protocol'

type Translate = (key: string, options?: Record<string, unknown>) => string

/** One line for each file: its name and why. `errors` holds what the server answered for the file of the same position. */
export function attachmentsNotSentText(names: readonly string[], errors: readonly unknown[], t: Translate): string {
  return names.map((name, at) => {
    const error = errors[at]
    const reason = notStoredBecause(error) ?? (error instanceof Error ? error.message : String(error ?? '')).replace(/[.\s]+$/, '')
    return reason ? t('chat.attachmentNotSentBecause', { name, reason }) : t('chat.attachmentNotSent', { name })
  }).join('\n')
}
