/**
 * The app of Microsoft Teams for Cowork (DOR-6, docs/cloud/teams.md): the rights that it asks for, what needs each of them, and the file that somebody
 * gives to Teams, so that people find the bot there. There is no secret in the file.
 *
 * Read on 31 December 2026: https://learn.microsoft.com/en-us/microsoft-365/extensibility/schema/ (version 1.31),
 * https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/rsc/resource-specific-consent and
 * https://learn.microsoft.com/en-us/graph/permissions-reference
 */
import { appZip, READS_CHANNEL, READS_FILES, rightsForFiles, SCHEMAS, TEAMS_ACTION, VERSION, versionAt } from '@nexgile/agent-runtime/chat/teams'
import type { ChatProgramRight } from '@nexgile/platform-client'

export const BOT_NAME = 'Nexgile'
const COLOUR = '#1d3d47'
const COMPANY = 'Nexgile'
/** `__tests__/teams-work.integration.ts` holds them against the calls that are made. */
export const TEAMS_RIGHTS = [
  { name: READS_CHANNEL, why: 'Reads the messages above a task in the same thread of a channel, and what is written below it without the name of the bot. It keeps nothing of other threads. An owner of each team agrees to it for their team, when they add the app there.' },
  { name: READS_FILES, why: 'Reads documents that belong to a message of a channel. You need not give it: without it the bot says that it cannot open them, and pictures in the text still work. The app file does not ask for it. An administrator gives it in Microsoft Entra.' },
  { name: 'File.ReadWriteSelected.User', why: 'Reads files that somebody sends to the bot in their own chat. Teams takes this right from 15 January 2027 on, so a file made from that day on asks for it.' },
] as const satisfies readonly ChatProgramRight[]

/** What is offered when somebody types "@" and the name of the bot, or "/". */
const COMMANDS = [
  { title: 'help', description: 'What the bot can do, and how' },
  { title: 'status', description: 'What runs, and what waits for you' },
  { title: 'stop', description: 'Stops the task of this thread' },
  { title: 'new', description: 'Forgets the task of this chat, so that the next message starts another one' },
  { title: 'repo', description: 'In which repository tasks work that start here' },
  { title: 'link', description: 'Connects your account' },
  { title: 'unlink', description: 'Ends that again' },
]
/** Of them, those that make sense where nobody else sees them. */
const ALONE = ['help', 'status', 'link', 'unlink']
const SCOPES = ['team', 'groupChat', 'personal']
const LONG_DESCRIPTION =
  'Name the bot below a message that describes a bug or a wish, or choose "Work on this" in the menu of the message. An agent works on it in a repository of your company, asks here when something is not clear, and brings a pull request that people review and merge. Everybody works with their own rights: each person connects their account once.'

/** `appId`: the app at Microsoft Entra, whose number the bot has too. `address`: where this platform is reached. */
export function teamsManifest({ appId, address, at }: { appId: string; address: string; at: Date }): object {
  const { origin } = new URL(address)
  return {
    $schema: `${SCHEMAS}/MicrosoftTeams.schema.json`,
    manifestVersion: VERSION,
    version: versionAt(at),
    id: appId,
    developer: { name: COMPANY, websiteUrl: origin, privacyUrl: origin, termsOfUseUrl: origin },
    name: { short: BOT_NAME, full: `${BOT_NAME} Cowork` },
    description: { short: 'Give a coding task from a message, and get the pull request here', full: LONG_DESCRIPTION },
    icons: { color: 'color.png', outline: 'outline.png' },
    accentColor: COLOUR,
    defaultInstallScope: 'team',
    defaultGroupCapability: { team: 'bot', groupchat: 'bot' },
    // it can be added to a private and to a shared channel too: https://learn.microsoft.com/en-us/microsoftteams/platform/build-apps-for-shared-private-channels
    supportsChannelFeatures: 'tier1',
    bots: [{
      botId: appId,
      scopes: SCOPES,
      supportsFiles: true,
      isNotificationOnly: false,
      // whoever adds the app chooses the channel in which it says hello
      needsChannelSelector: true,
      // what only the bot sees: https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/targeted-messages
      supportsTargetedMessages: true,
      commandLists: [
        { triggers: ['mention'], scopes: SCOPES, commands: COMMANDS },
        { triggers: ['slash'], scopes: ['team', 'groupChat'], commands: COMMANDS.filter(({ title }) => ALONE.includes(title)) },
      ],
    }],
    composeExtensions: [{
      botId: appId,
      commands: [{ id: TEAMS_ACTION, type: 'action', title: 'Work on this', description: 'Starts a coding task from this message', context: ['message'], fetchTask: true }],
    }],
    webApplicationInfo: { id: appId },
    authorization: { permissions: { resourceSpecific: [{ name: READS_CHANNEL, type: 'Application' }, ...rightsForFiles(at)] } },
  }
}

export const teamsAppFile = (o: { appId: string; address: string; at: Date }): Uint8Array => appZip({ 'manifest.json': teamsManifest(o) }, { colour: COLOUR, at: o.at })
