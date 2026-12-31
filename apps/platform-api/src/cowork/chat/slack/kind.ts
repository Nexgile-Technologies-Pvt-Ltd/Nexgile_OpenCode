/**
 * Slack as a chat program of Cowork (DOR-5, docs/cloud/slack.md). Each company makes its own app from our file. There are two ways to connect it:
 *
 * - `address`: Slack sends what happens to our address, and signs it. The app is installed with OAuth.
 * - `line`: for a company whose rules allow no address from outside. The platform opens a line to Slack (socket mode) with two tokens of the app.
 *
 * Read on 31 December 2026: https://docs.slack.dev/authentication/installing-with-oauth and https://docs.slack.dev/apis/events-api/using-socket-mode
 */
import { type Channel, ChannelProblem } from '@nexgile/agent-runtime/chat'
import { greets, SlackChannel } from '@nexgile/agent-runtime/chat/slack'
import { type ChatProgramField, COWORK_THREAD_LIMITS } from '@nexgile/platform-client'
import type { ChatProgramKind, ChatWay, KindDeps, NewProgram, OpenProgram, PreparesFor } from '../kinds.ts'
import { SLACK_RIGHTS, slackApp } from './app.ts'

/** What a program of Slack needs to know of itself, beside its secrets. */
interface SlackSettings {
  way: 'address' | 'line'
  user: string
  app: string
  team: string
  company: string
}

const hostAt = (host: string, at: string | undefined): string => (at === undefined ? `https://${host}` : `${at}/${host}`)
const refused = (word: string): ChannelProblem => new ChannelProblem('refused', word)
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const part = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {})

function botOf(credential: Record<string, string>, deps: KindDeps, settings: SlackSettings | null): SlackChannel {
  const one = (name: string) => async () => credential[name] || null
  return new SlackChannel(
    {
      botToken: one('botToken'), appToken: one('appToken'), signingSecret: one('signingSecret'), isOverSocket: settings?.way === 'line', shared: [], mostOfAFile: COWORK_THREAD_LIMITS.fileBytes,
      ...(settings && { works: { user: settings.user, app: settings.app, team: settings.team, rights: SLACK_RIGHTS.map(({ name }) => name) } }),
    },
    deps,
  )
}

/** Whose the token is, asked of Slack itself. */
async function programOf(way: SlackSettings['way'], credential: Record<string, string>, deps: KindDeps): Promise<{ program: NewProgram; bot: SlackChannel }> {
  const bot = botOf(credential, deps, null)
  const { team, teamName, company, user, name, app } = await bot.whose()
  if (team === '' || user === '' || app === '') throw refused('no_bot_token')
  return { bot, program: { outsideId: team, name: teamName || team, botName: name || null, settings: { way, user, app, team, company } satisfies SlackSettings, credential } }
}

const fileOf = (app: object, at: string | undefined) => ({
  file: { name: 'nexgile-slack-app.json', type: 'application/json', text: `${JSON.stringify(app, null, 2)}\n`, isBase64: false },
  link: `${hostAt('api.slack.com', at)}/apps?${new URLSearchParams({ new_app: '1', manifest_json: JSON.stringify(app) })}`,
})

const BASIC = 'In the app at Slack: Basic Information, App Credentials.'
const field = (name: string, label: string, hint: string, isSecret = true): ChatProgramField => ({ name, label, hint, isSecret })

const ADDRESS: ChatWay = {
  way: 'address',
  fields: [field('clientId', 'Client ID', BASIC, false), field('clientSecret', 'Client Secret', BASIC), field('signingSecret', 'Signing Secret', 'The same place. With it we know that a message comes from Slack.')],
  prepares: ({ address, redirect, at }: PreparesFor) => fileOf(slackApp({ address, redirect }), at),
  install: {
    page: ({ clientId }, { state, redirect, at }) =>
      `${hostAt('slack.com', at)}/oauth/v2/authorize?${new URLSearchParams({ client_id: clientId!, scope: SLACK_RIGHTS.map(({ name }) => name).join(','), redirect_uri: redirect, state })}`,
    async finish({ clientId, clientSecret, signingSecret }, { code, redirect }, deps) {
      const answer = await deps.fetch(`${hostAt('slack.com', deps.at)}/api/oauth.v2.access`, {
        method: 'POST',
        headers: { accept: 'application/json' },
        body: new URLSearchParams({ client_id: clientId!, client_secret: clientSecret!, code, redirect_uri: redirect }),
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      })
      const said = part(await answer.json().catch(() => null))
      if (said.ok !== true) throw new ChannelProblem(answer.status === 429 ? 'busy' : answer.status >= 500 ? 'away' : 'login', text(said.error) || `http_${answer.status}`)
      // an installation for all workspaces of a company has no workspace of its own, and its token would work in places that nobody chose here
      if (said.is_enterprise_install === true || said.team === null) throw refused('whole_company')
      // a token that ends each night asks for another one each night: our file has this off
      if (said.refresh_token !== undefined || said.expires_in !== undefined) throw refused('token_rotation')
      return (await programOf('address', { clientId: clientId!, clientSecret: clientSecret!, signingSecret: signingSecret!, botToken: text(said.access_token) }, deps)).program
    },
  },
}

const LINE: ChatWay = {
  way: 'line',
  fields: [
    field('botToken', 'Bot User OAuth Token', 'It begins with xoxb-. In the app at Slack: OAuth & Permissions, after you installed it to your workspace.'),
    field('appToken', 'App-Level Token', 'It begins with xapp-. In the app at Slack: Basic Information, App-Level Tokens. Give it the right connections:write.'),
  ],
  prepares: ({ at }) => fileOf(slackApp(null), at),
  async connect({ botToken, appToken }, deps) {
    // mixed up, or the token of a person
    if (!botToken!.startsWith('xoxb-')) throw refused('no_bot_token')
    if (!appToken!.startsWith('xapp-')) throw refused('no_app_token')
    const { program, bot } = await programOf('line', { botToken: botToken!, appToken: appToken! }, deps)
    await bot.tryLine()
    return program
  },
}

export const SLACK: ChatProgramKind = {
  kind: 'slack',
  title: 'Slack',
  door: 'slack',
  guide: 'cowork-slack',
  ways: [ADDRESS, LINE],
  rights: SLACK_RIGHTS,
  placeOf: ({ outsideId }) => outsideId,
  placeUnder: (place, message) => (place.includes('/') ? null : `${place}/${message}`),
  listens: { hasMarks: true, hasOpenRooms: true, rights: ({ isPrivate }, what) => [isPrivate ? 'groups:history' : 'channels:history', ...(what === 'marks' ? ['reactions:read'] : [])] },
  appPage: ({ settings }, at) => (typeof settings.app === 'string' && /^A[0-9A-Z]{4,30}$/.test(settings.app) ? `${hostAt('api.slack.com', at)}/apps/${settings.app}/oauth` : null),
  greets,
  open: ({ settings, credential }: OpenProgram, deps: KindDeps): Channel => botOf(credential, deps, settings as unknown as SlackSettings),
}
