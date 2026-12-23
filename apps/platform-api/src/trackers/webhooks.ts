/** JSY-2.1 (#1090), JSY-4 (#1093): what making and looking after a project's webhook (`sync/hooks.ts`) knows of a tracker. */
import type { ConnectionSession } from '../knowledge/connections/session.ts'

/** The tracker does not let the account make webhooks. */
export class NotAllowed extends Error {}

export interface TrackerWebhooks {
  /** Makes the webhook for the tickets of one project and answers its id there. */
  make(session: ConnectionSession, hook: { url: string; secret: string; project: string }): Promise<string>
  /** `off`: a person turned it off; `gone`: a new one is needed. */
  look(session: ConnectionSession, id: string, url: string): Promise<'there' | 'off' | 'gone'>
  remove(session: ConnectionSession, id: string): Promise<void>
}
