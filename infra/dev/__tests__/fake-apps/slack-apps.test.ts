/**
 * What the made-up Slack got for Cowork (DOR-5, #2310): an app that is made from a file and installed over the page of Slack, channels that change, somebody who
 * takes the app out, and a button that somebody presses whose screen is behind. The documents are named in `infra/dev/fake-apps/slack.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { slackApp } from '../../../../apps/platform-api/src/cowork/chat/slack/app.ts'
import { DEV_SLACK_APP, PEOPLE, slackUser, startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { ask, bearer, form, startApp, type Seen, type TestApp } from './help.ts'

let apps: FakeApps
let app: TestApp
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  app = startApp()
})
afterAll(async () => {
  app.stop()
  await apps.stop()
})
beforeEach(() => {
  apps.reset()
  app.answers = (seen: Seen) => (seen.body?.type === 'url_verification' ? new Response(seen.body.challenge) : new Response())
  app.seen.length = 0
})

type File = { settings: any; oauth_config: any; features: any; display_information: any } & Record<string, any>
const file = (change: (it: File) => void = () => {}): File => {
  const it = structuredClone(slackApp({ address: `${app.url}/chat`, redirect: 'http://127.0.0.1:4100/back' })) as File
  change(it)
  return it
}
const page = (path: string, fields?: Record<string, string>) => ask(`${apps.at('api.slack.com')}${path}`, fields ? 'POST' : 'GET', fields && form(fields), fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {})
const call = (method: string, fields: Record<string, string> = {}) => ask(`${apps.at('slack.com')}/api/${method}?${form(fields)}`, 'GET', undefined, bearer(DEV_SLACK_APP.botToken))
const APP = `/apps/${DEV_SLACK_APP.appId}`
const kinds = () => app.seen.filter((s) => s.body?.event).map((s) => s.body.event.type)
const user = (key: string) => slackUser(PEOPLE.find((p) => p.key === key)!)

describe('an app from a file', () => {
  it('is made on the page, shows its three values, and works only once it is installed', async () => {
    const asks = await page(`/apps?${form({ new_app: '1', manifest_json: JSON.stringify(file()) })}`)
    expect([asks.status, asks.text.includes('app_mentions:read')]).toEqual([200, true])
    const made = await page('/apps', { manifest_json: JSON.stringify(file()) })
    expect([made.status, made.headers.get('location')]).toEqual([303, `${apps.at('api.slack.com')}${APP}`])
    // Slack asks the address at once whether it is ours
    expect(app.seen.map((s) => [s.path, s.body.type])).toEqual([['/chat', 'url_verification']])
    const shown = await page(APP)
    for (const value of [DEV_SLACK_APP.clientId, DEV_SLACK_APP.clientSecret, DEV_SLACK_APP.signingSecret]) expect(shown.text).toContain(value)
    expect((await call('auth.test')).body).toMatchObject({ ok: false })
    expect((await page(`${APP}/install`, {})).status).toBe(303)
    expect((await call('auth.test')).body).toMatchObject({ ok: true })
  })

  it('an address that does not answer is told on the page, and no event goes there', async () => {
    app.answers = () => new Response('no')
    const made = await page('/apps', { manifest_json: JSON.stringify(file()) })
    expect(made.headers.get('location')).toEndWith('?not_verified=1')
    expect((await page(`${APP}?not_verified=1`)).text).toContain("didn't answer the challenge")
    await page(`${APP}/install`, {})
    app.seen.length = 0
    await apps.do('slack', 'say', { person: 'mia', text: 'hello' })
    expect(app.seen).toEqual([])
  })

  it('what the real page refuses is refused, by the name of the place', async () => {
    const wrong: Array<[string, (it: File) => void]> = [
      ['a right that has not the form of one', (it) => it.oauth_config.scopes.bot.push('All channels')],
      ['an event without its right', (it) => (it.oauth_config.scopes.bot = it.oauth_config.scopes.bot.filter((one: string) => one !== 'app_mentions:read'))],
      ['an event that does not exist', (it) => it.settings.event_subscriptions.bot_events.push('message.everywhere')],
      ['a name that is too long', (it) => (it.display_information.name = 'N'.repeat(36))],
      ['a short text that is too long', (it) => (it.display_information.description = 'd'.repeat(141))],
      ['a command without its slash', (it) => (it.features.slash_commands[0].command = 'nexgile')],
      ['no address, and no socket mode either', (it) => delete it.settings.event_subscriptions.request_url],
    ]
    for (const [what, change] of wrong) {
      const refused = await page('/apps', { manifest_json: JSON.stringify(file(change)) })
      expect([what, refused.status]).toEqual([what, 400])
    }
    expect((await page('/apps', { manifest_json: 'no file' })).status).toBe(400)
  })

  it('only the entered page is a page to come back to', async () => {
    await page('/apps', { manifest_json: JSON.stringify(file()) })
    const authorize = (redirect_uri: string) => ask(`${apps.at('slack.com')}/oauth/v2/authorize?${form({ client_id: DEV_SLACK_APP.clientId, scope: 'chat:write', redirect_uri, state: 's', as: 'adam' })}`)
    const back = await authorize('http://127.0.0.1:4100/back')
    const to = new URL(back.headers.get('location')!)
    expect([back.status, to.origin + to.pathname, to.searchParams.get('state'), !!to.searchParams.get('code')]).toEqual([302, 'http://127.0.0.1:4100/back', 's', true])
    expect((await authorize('http://127.0.0.1:4100/elsewhere')).headers.get('location')).toBeNull()
  })
})

describe('what people do to channels and to the app', () => {
  const events = Object.keys((slackApp(null) as File).settings.event_subscriptions.bot_events).length
  beforeEach(async () => {
    await apps.do('slack', 'file', { manifest: file() })
    await page(`${APP}/install`, {})
    app.seen.length = 0
  })

  it('a new channel is known to the bot once it is invited, and each change is told', async () => {
    expect(events).toBeGreaterThan(0)
    const { id } = await apps.do('slack', 'channel', { name: 'orders' })
    expect((await call('conversations.info', { channel: id })).body.channel).toMatchObject({ name: 'orders', is_member: false })
    await apps.do('slack', 'invite', { person: 'mia', channel: 'orders' })
    await apps.do('slack', 'rename', { channel: 'orders', name: 'orders-2027' })
    await apps.do('slack', 'archive', { channel: 'orders-2027' })
    await apps.do('slack', 'archive', { channel: 'orders-2027', undo: true })
    await apps.do('slack', 'share', { channel: 'orders-2027' })
    await apps.do('slack', 'share', { channel: 'orders-2027', undo: true })
    await apps.do('slack', 'invite', { person: 'mia', channel: 'orders-2027', remove: true })
    expect(kinds()).toEqual(['member_joined_channel', 'channel_rename', 'channel_archive', 'channel_unarchive', 'channel_shared', 'channel_unshared', 'channel_left'])
  })

  it('a private channel is not found by a bot that is not in it, and tells its changes as a group', async () => {
    const { id } = await apps.do('slack', 'channel', { name: 'salaries', private: true, people: ['mia', 'eddie'] })
    expect((await call('conversations.info', { channel: id })).body).toMatchObject({ ok: false, error: 'channel_not_found' })
    await apps.do('slack', 'invite', { person: 'mia', channel: 'salaries' })
    expect((await call('conversations.info', { channel: id })).body.channel).toMatchObject({ is_private: true })
    await apps.do('slack', 'rename', { channel: 'salaries', name: 'salaries-2027' })
    expect(kinds().at(-1)).toBe('group_rename')
  })

  it('taken out, it is told twice, and nothing works any more', async () => {
    await apps.do('slack', 'uninstall')
    expect(kinds().sort()).toEqual(['app_uninstalled', 'tokens_revoked'])
    expect((await call('auth.test')).body).toMatchObject({ ok: false, error: 'token_revoked' })
    app.seen.length = 0
    await apps.do('slack', 'say', { person: 'mia', text: 'is anybody there?' })
    expect(app.seen).toEqual([])
  })

  it('a guest, another program and somebody of another workspace of the same company are told apart', async () => {
    await apps.do('slack', 'grid', { on: true })
    const ids = Object.fromEntries(await Promise.all([['greta', { guest: true }], ['robot', { bot: true }], ['eli', { elsewhere: true }]].map(async ([key, more]) => [key, (await apps.do('slack', 'person', { key, name: `${key} Made-Up`, ...(more as object) })).id])))
    const info = async (key: string) => (await call('users.info', { user: ids[key] })).body.user
    expect(await info('greta')).toMatchObject({ is_restricted: true })
    expect(await info('robot')).toMatchObject({ is_bot: true })
    const [own, eli] = [(await call('users.info', { user: user('mia') })).body.user, await info('eli')]
    expect(eli.team_id).not.toBe(own.team_id)
    expect((await call('auth.test')).body.enterprise_id).toMatch(/^E/)
    await expect(apps.do('slack', 'person', { key: 'greta', name: 'Once more' })).rejects.toThrow('is there already')
  })

  it('somebody presses a button that the message had until it was changed', async () => {
    const post = (method: string, body: unknown) => ask(`${apps.at('slack.com')}/api/${method}`, 'POST', body, bearer(DEV_SLACK_APP.botToken))
    const { id } = await apps.do('slack', 'channel', { name: 'orders' })
    await apps.do('slack', 'invite', { person: 'mia', channel: 'orders' })
    const blocks = [{ type: 'actions', block_id: 'b', elements: [{ type: 'button', action_id: 'stop', text: { type: 'plain_text', text: 'Stop' }, value: '1' }] }]
    const { ts } = (await post('chat.postMessage', { channel: id, text: 'Works', blocks })).body
    await post('chat.update', { channel: id, ts, text: 'Finished', blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'Finished' } }] })
    const press = (more: object) => apps.do('slack', 'press', { person: 'mia', channel: 'orders', ts, action_id: 'stop', ...more })
    await expect(press({})).rejects.toThrow()
    app.seen.length = 0
    await press({ before: true })
    expect(app.seen.filter((s) => s.text.startsWith('payload='))).toHaveLength(1)
    // what it had before is not told to a program that reads the state
    expect(JSON.stringify(apps.state('slack').channels)).not.toContain('"before"')
  })
})
