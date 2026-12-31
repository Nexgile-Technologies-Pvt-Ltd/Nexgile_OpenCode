/** The file from which Slack makes the app: it asks for what the code uses, and for nothing else. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { appFile, EVENTS, makeAppAddress, manifestOf, METHODS, RIGHTS, type SlackApp, WORK_METHODS } from '../index.ts'

const APP: SlackApp = { name: 'Finance agents', command: '/agents', colour: '#00857a', address: 'https://agents.acme.test/api/v1/channels/slack/finance' }
const code = readdirSync(join(import.meta.dir, '..')).filter((name) => name.endsWith('.ts')).map((name) => readFileSync(join(import.meta.dir, '..', name), 'utf8'))

describe('the rights of the app', () => {
  test('each of them has a method, an event or a command that needs it, and each of those has its right', () => {
    const { oauth_config, settings, features } = manifestOf(APP) as { oauth_config: { scopes: { bot: string[] } }; settings: { event_subscriptions: { bot_events: string[] } }; features: { slash_commands: unknown[] } }
    // `conversations.replies` reads a private channel with the right of its kind: https://docs.slack.dev/reference/methods/conversations.replies
    const used = new Set<string | null>([...Object.values(METHODS), ...Object.values(EVENTS), ...(features.slash_commands.length > 0 ? ['commands'] : []), 'groups:history'])
    used.delete(null)
    expect([...oauth_config.scopes.bot].sort()).toEqual(([...used] as string[]).sort())
    expect(settings.event_subscriptions.bot_events).toEqual(Object.keys(EVENTS))
    expect(new Set(RIGHTS).size).toBe(RIGHTS.length)
    // none that reads all channels, or an address of a person, or that writes under another name
    for (const right of RIGHTS) expect(right).not.toMatch(/:read\.email|channels:read|groups:read|chat:write\.|admin|users:write|assistant/)
  })

  test('each method that has a right is called, and none is called that is not in the list', () => {
    const called = new Set(code.flatMap((text) => [...text.matchAll(/'([a-z]+(?:\.[a-z]+)*\.[a-zA-Z]+)'(?=[,)\s:?])/g)].map(([, name]) => name!)).filter((name) => /^(?:auth|users|chat|conversations|files|views|apps|assistant|reactions|team|bots|dnd|oauth)\./.test(name)))
    called.delete('files.slack.com')
    called.delete('hooks.slack.com')
    expect([...called].sort()).toEqual([...Object.keys(METHODS), ...Object.keys(WORK_METHODS)].sort())
    // those of a bot that works on tasks ask for more, and no agent of the Runtime calls them
  })
})

describe('the file', () => {
  test('with an address of this Runtime for everything that comes in', () => {
    const file = JSON.parse(new TextDecoder().decode(appFile(APP))) as Record<string, any>
    expect(file).toMatchObject({
      display_information: { name: 'Finance agents', background_color: '#00857a' },
      features: { app_home: { home_tab_enabled: true, messages_tab_enabled: true, messages_tab_read_only_enabled: false }, bot_user: { display_name: 'Finance agents', always_online: true }, slash_commands: [{ command: '/agents', url: APP.address }] },
      settings: { event_subscriptions: { request_url: APP.address }, interactivity: { is_enabled: true, request_url: APP.address }, socket_mode_enabled: false, token_rotation_enabled: false, org_deploy_enabled: false },
    })
  })

  test('over a line that the Runtime opens itself: no address of it is in the file', () => {
    const file = JSON.stringify(manifestOf({ ...APP, address: null }))
    expect(JSON.parse(file)).toMatchObject({ settings: { socket_mode_enabled: true, interactivity: { is_enabled: true } } })
    expect(file).not.toContain('https://')
    expect(file).not.toContain('url')
  })

  test('what Slack would not take: names and descriptions are as short as it wants them, in letters of every kind', () => {
    const { display_information: { name, description }, features: { bot_user, slash_commands } } = manifestOf({ ...APP, name: '𝒳Ä🙂'.repeat(30) }) as Record<string, any>
    expect([[...name].length, [...bot_user.display_name].length]).toEqual([35, 35])
    expect(description.length).toBeWithin(10, 141)
    // https://docs.slack.dev/reference/app-manifest: "Maximum length is 2000", and 1000 for the hint
    expect(slash_commands[0].description.length).toBeLessThan(2000)
  })

  test('the address that opens Slack with this file filled in', () => {
    const url = new URL(makeAppAddress({ ...APP, name: 'Finanzen & Co. #1 +50 %' }))
    expect(`${url.origin}${url.pathname}`).toBe('https://api.slack.com/apps')
    expect(url.searchParams.get('new_app')).toBe('1')
    expect(JSON.parse(url.searchParams.get('manifest_json')!)).toMatchObject({ display_information: { name: 'Finanzen & Co. #1 +50 %' } })
  })
})
