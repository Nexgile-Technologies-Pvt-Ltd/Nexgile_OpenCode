/**
 * The file from which Slack makes the app of an area in one step (CHN-3): its name, its rights, its command and the addresses of this Runtime. There
 * is no secret in it.
 *
 * Read on 28 December 2026: https://docs.slack.dev/reference/app-manifest and https://docs.slack.dev/app-manifests/configuring-apps-with-app-manifests
 */

/** What the app may do there, and nothing that it does not use. The page says for each of them why, with the text `channels.right.<right>`. */
export const RIGHTS = ['app_mentions:read', 'channels:history', 'chat:write', 'commands', 'files:read', 'files:write', 'groups:history', 'im:history', 'im:write', 'users:read'] as const
export type SlackRight = (typeof RIGHTS)[number]
/** What Slack tells the bot, and which right that needs. */
export const EVENTS = { app_mention: 'app_mentions:read', 'message.im': 'im:history', app_home_opened: null } as const satisfies Record<string, SlackRight | null>

const LONGEST_NAME = 35
const LONGEST_DESCRIPTION = 140
const DESCRIPTION = 'Ask the agents of your company, here or in a channel. They read only what you may read.'

export interface SlackApp {
  name: string
  /** `/agents` */
  command: string
  colour: string
  /** Where Slack sends its events. Null: the Runtime opens the line itself (socket mode). */
  address: string | null
}

const cut = (text: string, most: number): string => [...text].slice(0, most).join('')

export function manifestOf({ name, command, colour, address }: SlackApp): object {
  const at = address === null ? {} : { request_url: address }
  return {
    display_information: { name: cut(name, LONGEST_NAME), description: cut(DESCRIPTION, LONGEST_DESCRIPTION), background_color: colour },
    features: {
      app_home: { home_tab_enabled: true, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
      bot_user: { display_name: cut(name, LONGEST_NAME), always_online: true },
      slash_commands: [{ command, ...(address !== null && { url: address }), description: 'Ask an agent. The answer comes in your own chat with it', usage_hint: 'your question', should_escape: false }],
    },
    oauth_config: { scopes: { bot: RIGHTS } },
    settings: {
      event_subscriptions: { ...at, bot_events: Object.keys(EVENTS) },
      interactivity: { is_enabled: true, ...at },
      org_deploy_enabled: false, socket_mode_enabled: address === null, token_rotation_enabled: false,
    },
  }
}

export const appFile = (app: SlackApp): Uint8Array => new TextEncoder().encode(`${JSON.stringify(manifestOf(app), null, 2)}\n`)
/** Opens Slack with this file filled in. */
export const makeAppAddress = (app: SlackApp): string => `https://api.slack.com/apps?${new URLSearchParams({ new_app: '1', manifest_json: JSON.stringify(manifestOf(app)) })}`
