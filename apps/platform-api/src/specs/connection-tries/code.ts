/**
 * SWI-2 (#2272): which code speaks with each system, and whether a try with a real account still counts for it.
 *
 * `version` goes up when the code changed in a way that a real system could answer differently to: another address, another right, another
 * reading of what comes back. A proof of an earlier version then says **tried with an older version**, and the system cannot be switched on for
 * more organisations until it was tried again. `read` is what the files were when somebody last decided that: `code.test.ts` is red as soon as
 * one of them is another, and says what to write here. Whoever changes a file decides; a comment or a new name changes `read` alone.
 */
import type { TryPlace } from '@nexgile/platform-client'

export interface TryCode {
  version: number
  /** In `apps/platform-api/src/knowledge`, or with `packages/` in the repository. The files that hold the code, not those that pass it on. */
  files: readonly string[]
  /** The beginning of the SHA-256 of these files. */
  read: string
}

export const TRY_CODE: Readonly<Record<TryPlace, TryCode>> = {
  teams_meetings: { version: 1, files: ['meetings/teams.ts', 'meetings/systems.ts', 'meetings/look.ts', 'systems/oauth.ts'], read: 'de3b7b1f8f74ea77' },
  zoom_meetings: { version: 1, files: ['meetings/zoom.ts', 'meetings/systems.ts', 'meetings/look.ts', 'systems/oauth.ts'], read: 'ce0a85fe7873ab29' },
  google_meet: { version: 1, files: ['meetings/meet.ts', 'meetings/systems.ts', 'meetings/look.ts', 'systems/oauth.ts'], read: 'fd7e63eb0f92a826' },
  recordings: { version: 1, files: ['recordings/audio.ts', 'recordings/engine.ts', 'recordings/model.ts', 'recordings/voices.ts', 'recordings/write-down.ts'], read: '62b02388b0fd4db2' },
  mail: { version: 1, files: ['mail/receive.ts', 'mail/sender.ts'], read: '910c72890798d96f' },
  slack: { version: 1, files: ['threads/slack/calls.ts', 'threads/slack/connector.ts', 'threads/slack/dialog.ts', 'threads/slack/readers.ts', 'threads/slack/signature.ts', 'threads/slack/webhook.ts'], read: 'afa9b123665f905a' },
  teams: { version: 1, files: ['threads/teams/calls.ts', 'threads/teams/connector.ts', 'threads/teams/dialog.ts', 'threads/teams/readers.ts', 'threads/teams/token.ts', 'threads/teams/webhook.ts'], read: 'b9be818b1140ea96' },
  sharepoint: { version: 1, files: ['connectors/sharepoint.ts', 'packages/document-systems/src/graph-calls.ts', 'packages/document-systems/src/sharepoint.ts', 'packages/document-systems/src/sharepoint-lists.ts', 'packages/document-systems/src/sharepoint-list-text.ts', 'packages/document-systems/src/sharepoint-pages.ts', 'packages/document-systems/src/sharepoint-readers.ts'], read: '73be30b5f3f1e0bb' },
  google_drive: { version: 1, files: ['connectors/google-drive.ts', 'packages/document-systems/src/google-drive.ts', 'packages/document-systems/src/google-drive-readers.ts', 'packages/document-systems/src/google-drives.ts'], read: '6c2b5b6ecf838c19' },
  notion: { version: 1, files: ['connectors/notion.ts', 'packages/document-systems/src/notion.ts', 'packages/document-systems/src/notion-markdown.ts', 'packages/document-systems/src/notion-pages.ts', 'packages/document-systems/src/notion-values.ts'], read: '1550ad15674b9085' },
  confluence_cloud: { version: 1, files: ['connectors/confluence.ts', 'packages/document-systems/src/confluence-pages.ts', 'packages/document-systems/src/confluence-places.ts', 'packages/document-systems/src/confluence-reader.ts', 'packages/document-systems/src/confluence-readers.ts', 'packages/document-systems/src/confluence-settings.ts', 'packages/document-systems/src/confluence-storage.ts'], read: '785092a23e153112' },
  confluence_datacenter: { version: 1, files: ['connectors/confluence.ts', 'packages/document-systems/src/confluence-pages.ts', 'packages/document-systems/src/confluence-places.ts', 'packages/document-systems/src/confluence-reader.ts', 'packages/document-systems/src/confluence-readers.ts', 'packages/document-systems/src/confluence-settings.ts', 'packages/document-systems/src/confluence-storage.ts'], read: '785092a23e153112' },
}
