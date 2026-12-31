/**
 * The page of Slack on which a company makes an app from a file, `api.slack.com/apps?new_app=1&manifest_json=…` (DOR-5, #2310): the file is
 * checked as Slack's document of it says, and nothing is made from one that breaks a rule.
 *
 * Read on 31 December 2026: https://docs.slack.dev/reference/app-manifest and https://docs.slack.dev/app-manifests/configuring-apps-with-app-manifests
 */
import { appAddress, isRecord } from './core.ts'

export interface AppOfFile {
  name: string
  botName: string
  scopes: string[]
  events: string[]
  redirectUrls: string[]
  commands: string[]
  shortcuts: string[]
  requestUrl: string | null
  interactivityUrl: string | null
  commandsUrl: string | null
  socketMode: boolean
  rotates: boolean
}

const PARTS: Readonly<Record<string, readonly string[]>> = {
  '': ['_metadata', 'display_information', 'features', 'oauth_config', 'settings'],
  display_information: ['name', 'description', 'long_description', 'background_color'],
  features: ['app_home', 'bot_user', 'shortcuts', 'slash_commands', 'unfurl_domains'],
  oauth_config: ['redirect_urls', 'scopes', 'pkce_enabled', 'token_management_enabled', 'is_enterprise_managed_auth_supported'],
  settings: ['event_subscriptions', 'interactivity', 'org_deploy_enabled', 'socket_mode_enabled', 'token_rotation_enabled', 'is_hosted', 'function_runtime', 'allowed_ip_address_ranges'],
}

/** What Slack would write below the field, or the app. `events`: which right each of them needs. */
export function appOfFile(file: unknown, events: Readonly<Record<string, string | null>>): AppOfFile | string {
  if (!isRecord(file)) return 'The file is no JSON object.'
  const part = (name: string): Record<string, unknown> => (isRecord(file[name]) ? (file[name] as Record<string, unknown>) : {})
  const [about, features, oauth, settings] = [part('display_information'), part('features'), part('oauth_config'), part('settings')]
  for (const [name, keys] of Object.entries(PARTS)) for (const key of Object.keys(name === '' ? file : part(name))) if (!keys.includes(key)) return `/${name}${name && '/'}${key}: must not have additional properties`
  const problems: string[] = []
  const text = (value: unknown, at: string, most: number, o: { least?: number; needed?: boolean } = {}): string => {
    if (value === undefined && !o.needed) return ''
    if (typeof value !== 'string' || value.length < (o.least ?? 1) || [...value].length > most) problems.push(`${at}: must be a text of ${o.least ?? 1} to ${most} characters`)
    return typeof value === 'string' ? value : ''
  }
  const list = (value: unknown, at: string, most: number): Record<string, unknown>[] => {
    if (value !== undefined && (!Array.isArray(value) || value.length > most || value.some(one => !isRecord(one)))) problems.push(`${at}: must be a list of at most ${most}`)
    return Array.isArray(value) ? value.filter(isRecord) : []
  }
  const names = (value: unknown, at: string, most: number): string[] => {
    if (value !== undefined && (!Array.isArray(value) || value.length > most || value.some(one => typeof one !== 'string') || new Set(value).size !== value.length)) problems.push(`${at}: must be a list of at most ${most} different texts`)
    return Array.isArray(value) ? value.filter(one => typeof one === 'string') : []
  }
  const address = (value: unknown, at: string): string | null => {
    if (value === undefined) return null
    try {
      return appAddress(value, at)
    } catch {
      problems.push(`${at}: must be an address. The made-up Slack calls only this machine`)
      return null
    }
  }
  const name = text(about.name, '/display_information/name', 35, { needed: true })
  text(about.description, '/display_information/description', 140)
  text(about.long_description, '/display_information/long_description', 4000, { least: 175 })
  if (about.background_color !== undefined && !/^#(?:[0-9a-f]{3}){1,2}$/i.test(String(about.background_color))) problems.push('/display_information/background_color: must be a colour such as #00857a')
  const bot = isRecord(features.bot_user) ? features.bot_user : {}
  const botName = text(bot.display_name, '/features/bot_user/display_name', 80, { needed: features.bot_user !== undefined })
  const commands = list(features.slash_commands, '/features/slash_commands', 50)
  for (const one of commands) {
    if (!/^\/[a-z0-9_-]{1,31}$/.test(String(one.command))) problems.push('/features/slash_commands/command: must begin with "/" and have at most 32 small letters')
    text(one.description, '/features/slash_commands/description', 2000, { needed: true })
    text(one.usage_hint, '/features/slash_commands/usage_hint', 1000)
  }
  const shortcuts = list(features.shortcuts, '/features/shortcuts', 10)
  for (const one of shortcuts) {
    text(one.name, '/features/shortcuts/name', 24, { needed: true })
    text(one.callback_id, '/features/shortcuts/callback_id', 255, { needed: true })
    text(one.description, '/features/shortcuts/description', 150, { needed: true })
    if (one.type !== 'message' && one.type !== 'global') problems.push('/features/shortcuts/type: must be message or global')
  }
  const scopes = names(isRecord(oauth.scopes) ? oauth.scopes.bot : undefined, '/oauth_config/scopes/bot', 255)
  for (const scope of scopes) if (!/^[a-z_]+(?:\.[a-z_]+)*(?::[a-z_.]+)?$/.test(scope)) problems.push(`/oauth_config/scopes/bot: ${scope} is no scope`)
  if ((commands.length > 0 || shortcuts.length > 0) && !scopes.includes('commands')) problems.push('/oauth_config/scopes/bot: slash commands and shortcuts need the scope commands')
  const told = isRecord(settings.event_subscriptions) ? settings.event_subscriptions : {}
  const wanted = names(told.bot_events, '/settings/event_subscriptions/bot_events', 100)
  for (const one of wanted) {
    if (!(one in events)) problems.push(`/settings/event_subscriptions/bot_events: ${one} is no event that is played here`)
    else if (events[one] && !scopes.includes(events[one]!)) problems.push(`/settings/event_subscriptions/bot_events: ${one} needs the scope ${events[one]}`)
  }
  const interactivity = isRecord(settings.interactivity) ? settings.interactivity : {}
  const socketMode = settings.socket_mode_enabled === true
  const requestUrl = address(told.request_url, '/settings/event_subscriptions/request_url')
  const interactivityUrl = address(interactivity.request_url, '/settings/interactivity/request_url')
  const commandsUrl = commands.length > 0 ? address(commands[0]!.url, '/features/slash_commands/url') : null
  if (!socketMode && wanted.length > 0 && requestUrl === null) problems.push('/settings/event_subscriptions/request_url: is needed as long as socket mode is off')
  if (!socketMode && shortcuts.length > 0 && (interactivity.is_enabled !== true || interactivityUrl === null)) problems.push('/settings/interactivity: is needed for shortcuts')
  if (problems.length > 0) return problems.join('\n')
  return {
    name, botName, scopes, events: wanted, redirectUrls: names(oauth.redirect_urls, '/oauth_config/redirect_urls', 1000), commands: commands.map(one => String(one.command)), shortcuts: shortcuts.map(one => String(one.callback_id)),
    requestUrl, interactivityUrl, commandsUrl, socketMode, rotates: settings.token_rotation_enabled === true,
  }
}
