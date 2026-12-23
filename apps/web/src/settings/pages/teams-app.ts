/**
 * The app that a company adds to its teams (SRC-13, #916): the package that its IT uploads in the Teams admin center. It is a zip
 * with the app's manifest and two pictures. The manifest names the customer's own bot, the action **Save to Specs** on a message,
 * and the rights of `KNOWLEDGE_CONNECTION_RIGHTS`, which each team gives when the app is added to it.
 *
 * It is read only when somebody presses **Download the app**. `docs/specs/connect-teams.md` shows the same manifest (`__tests__/teams-app.test.ts` compares the two).
 */
import { KNOWLEDGE_CONNECTION_RIGHTS, legalDocumentPath, TEAMS_COMMAND } from '@nexgile/platform-client'
import { strToU8, zipSync } from 'fflate'
import { TEAMS_ICON_COLOR, TEAMS_ICON_OUTLINE } from './teams-icons'

/** What the app and its action are called in Teams. Everybody in the company sees them, so they stay in one language. */
export const TEAMS_APP_NAME = 'Nexgile Specs'
export const TEAMS_ACTION_NAME = 'Save to Specs'
/** Teams takes a changed manifest only with a higher number. */
export const TEAMS_APP_VERSION = '1.0.0'
export const TEAMS_APP_FILE = 'nexgile-specs-teams.zip'

/** `clientId`: the app registration of the customer's bot. `origin`: the address of this Nexgile. */
export const teamsManifest = (origin: string, clientId: string): string => {
  const id = clientId.trim().toLowerCase()
  return JSON.stringify(
    {
      $schema: 'https://developer.microsoft.com/json-schemas/teams/v1.25/MicrosoftTeams.schema.json',
      manifestVersion: '1.25',
      version: TEAMS_APP_VERSION,
      id,
      developer: { name: 'Nexgile', websiteUrl: origin, privacyUrl: `${origin}${legalDocumentPath('privacy')}`, termsOfUseUrl: `${origin}${legalDocumentPath('terms')}` },
      name: { short: TEAMS_APP_NAME, full: TEAMS_APP_NAME },
      description: {
        short: 'Saves a thread as a file in a Specs project, when somebody asks for it.',
        full: 'Choose Save to Specs on a message in a channel and pick a project. The whole thread becomes a file there, with a link back. Nothing is read before somebody asks for it, and nothing is written in Teams.',
      },
      icons: { color: 'color.png', outline: 'outline.png' },
      accentColor: '#FFFFFF',
      bots: [{ botId: id, scopes: ['team'] }],
      composeExtensions: [{ botId: id, commands: [{ id: TEAMS_COMMAND, type: 'action', title: TEAMS_ACTION_NAME, description: 'Save this thread in a Specs project', context: ['message'], fetchTask: true }] }],
      supportsChannelFeatures: 'tier1',
      webApplicationInfo: { id },
      authorization: { permissions: { resourceSpecific: KNOWLEDGE_CONNECTION_RIGHTS.teams.map((name) => ({ name, type: 'Application' })) } },
    },
    null,
    2,
  )
}

/** Fixed, so that two downloads are the same bytes (the times in a zip are local ones). */
const ZIP_TIME = new Date(2026, 11, 23, 12, 0, 0)
const png = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))

/** The package, as its IT uploads it. */
export const teamsApp = (origin: string, clientId: string): Uint8Array =>
  zipSync({ 'manifest.json': strToU8(teamsManifest(origin, clientId)), 'color.png': png(TEAMS_ICON_COLOR), 'outline.png': png(TEAMS_ICON_OUTLINE) }, { level: 6, mtime: ZIP_TIME })
