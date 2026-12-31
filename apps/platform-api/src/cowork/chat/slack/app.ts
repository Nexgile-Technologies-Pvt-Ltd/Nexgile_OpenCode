/**
 * The app of Slack for Cowork (DOR-5, docs/cloud/slack.md): the rights that it asks for, what needs each of them, and the file from which a company makes
 * an app of its own in one step. There is no secret in the file.
 *
 * Read on 31 December 2026: https://docs.slack.dev/reference/app-manifest and https://docs.slack.dev/reference/scopes
 */
import { SHORTCUT } from '@nexgile/agent-runtime/chat/slack'
import type { ChatProgramRight } from '@nexgile/platform-client'

/** `__tests__/slack-work.integration.ts` holds them against the calls that are made, and `slack-installs.integration.ts` against the events that are read. */
export const SLACK_RIGHTS = [
  { name: 'app_mentions:read', why: 'Hears a message that names the bot.' },
  { name: 'channels:history', why: 'Reads the messages above a task in the same thread of a public channel, and what is written below it. In a channel that a task listens to also new messages, for the words of that task. It keeps nothing of others.' },
  { name: 'groups:history', why: 'The same in private channels to which somebody invited the bot.' },
  { name: 'im:history', why: 'Hears what people write to the bot in its own chat with them.' },
  { name: 'channels:read', why: 'Knows the names of the public channels in which the bot is, for the settings, and whether another company reads them.' },
  { name: 'groups:read', why: 'The same for private channels to which somebody invited the bot. Only administrators see these names here.' },
  { name: 'chat:write', why: 'Writes the answers, and changes them while the work goes on.' },
  { name: 'commands', why: 'The command /nexgile, and "Work on this" in the menu of a message.' },
  { name: 'files:read', why: 'Reads pictures and files that belong to a task.' },
  { name: 'im:write', why: 'Writes to somebody alone, such as the link with which they connect their account.' },
  { name: 'reactions:read', why: 'Sees the emoji with which somebody marks a message, in a channel that a task listens to.' },
  { name: 'users:read', why: 'Knows the names of people, and who is a guest or belongs to another company.' },
] as const satisfies readonly ChatProgramRight[]

/** What Slack tells the bot, and the right for it: https://docs.slack.dev/reference/events */
export const SLACK_EVENTS = {
  app_mention: 'app_mentions:read',
  'message.channels': 'channels:history',
  'message.groups': 'groups:history',
  'message.im': 'im:history',
  app_home_opened: null,
  member_joined_channel: 'channels:read',
  channel_left: 'channels:read',
  channel_rename: 'channels:read',
  channel_archive: 'channels:read',
  channel_unarchive: 'channels:read',
  channel_deleted: 'channels:read',
  channel_shared: 'channels:read',
  channel_unshared: 'channels:read',
  group_left: 'groups:read',
  group_rename: 'groups:read',
  group_archive: 'groups:read',
  group_unarchive: 'groups:read',
  group_deleted: 'groups:read',
  reaction_added: 'reactions:read',
  app_uninstalled: null,
  tokens_revoked: null,
} as const satisfies Record<string, (typeof SLACK_RIGHTS)[number]['name'] | null>

export const COMMAND = '/nexgile'
const NAME = 'Nexgile'
const DESCRIPTION = 'Give a coding task from a message, answer its questions, and get the pull request here.'
const LONG_DESCRIPTION =
  'Name the bot below a message that describes a bug or a wish, or choose "Work on this" in the menu of the message. An agent works on it in a repository of your company, asks here when something is not clear, and brings a pull request that people review and merge. Everybody works with their own rights: each person connects their account once.'

/** Where Slack sends what happens, and people after the installation. Null: the platform opens a line to Slack itself (socket mode). */
export function slackApp(at: { address: string; redirect: string } | null): object {
  const url = at === null ? {} : { request_url: at.address }
  return {
    display_information: { name: NAME, description: DESCRIPTION, long_description: LONG_DESCRIPTION, background_color: '#1d3d47' },
    features: {
      app_home: { home_tab_enabled: true, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
      bot_user: { display_name: NAME.toLowerCase(), always_online: true },
      shortcuts: [{ name: 'Work on this', type: 'message', callback_id: SHORTCUT, description: 'Starts a coding task from this message' }],
      slash_commands: [{ command: COMMAND, ...(at !== null && { url: at.address }), description: 'Give a task, or ask how one stands. The answer comes in your own chat with the bot', usage_hint: 'what to do, or: help', should_escape: false }],
    },
    oauth_config: { ...(at !== null && { redirect_urls: [at.redirect] }), scopes: { bot: SLACK_RIGHTS.map(({ name }) => name) } },
    settings: {
      event_subscriptions: { ...url, bot_events: Object.keys(SLACK_EVENTS) },
      interactivity: { is_enabled: true, ...url },
      org_deploy_enabled: false,
      socket_mode_enabled: at === null,
      token_rotation_enabled: false,
    },
  }
}
