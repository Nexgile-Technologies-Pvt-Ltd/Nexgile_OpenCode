/**
 * SRC-13 (#916): the text a Slack app is made from. It asks for the rights that the code compares a token with, sends the
 * shortcut to the address that takes it, keeps to Slack's lengths (docs.slack.dev/reference/app-manifest, 23 December 2026), and
 * is the one that the guide shows.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { KNOWLEDGE_CONNECTION_RIGHTS, KNOWLEDGE_READER_RIGHTS, KNOWLEDGE_THREAD_ROUTES } from '@nexgile/platform-client'
import { SLACK_SHORTCUT_NAME, slackManifest } from '../pages/slack-manifest'

const REPO = resolve(import.meta.dir, '../../../../..')
const ORIGIN = 'https://specs.contoso.com'

describe('the manifest of the Slack app', () => {
  const manifest = JSON.parse(slackManifest(ORIGIN))

  test('asks for the rights that the check wants, and for no other', () => {
    expect(manifest.oauth_config).toEqual({ scopes: { bot: [...KNOWLEDGE_CONNECTION_RIGHTS.slack, ...KNOWLEDGE_READER_RIGHTS.slack] } })
    // none of them writes, and none reads what people say to each other in private
    for (const scope of manifest.oauth_config.scopes.bot) expect(scope).not.toMatch(/write|^im:|^mpim:|admin|search/)
  })

  test('has one shortcut on messages, which goes to the address that takes it', () => {
    expect(manifest.features.shortcuts).toEqual([{ name: SLACK_SHORTCUT_NAME, type: 'message', callback_id: 'save_to_specs', description: expect.any(String) }])
    expect(manifest.settings.interactivity).toEqual({ is_enabled: true, request_url: `${ORIGIN}${KNOWLEDGE_THREAD_ROUTES['webhooks.slack'].path}` })
    // a token that rotates ends after 12 hours; a socket would need another token
    expect([manifest.settings.token_rotation_enabled, manifest.settings.socket_mode_enabled, manifest.settings.org_deploy_enabled]).toEqual([false, false, false])
  })

  test("keeps to Slack's lengths", () => {
    expect(manifest.display_information.name.length).toBeLessThanOrEqual(35)
    expect(manifest.display_information.description.length).toBeLessThanOrEqual(140)
    expect(manifest.features.bot_user.display_name.length).toBeLessThanOrEqual(80)
    expect(manifest.features.shortcuts[0].name.length).toBeLessThanOrEqual(24)
    expect(manifest.features.shortcuts[0].description.length).toBeLessThanOrEqual(150)
  })

  test('is what the guide shows', () => {
    const guide = readFileSync(join(REPO, 'docs/specs/connect-slack.md'), 'utf8').replace(/\r\n/g, '\n')
    expect(/```\n(\{[\s\S]+?\n\})\n```/.exec(guide)?.[1]).toBe(slackManifest(ORIGIN))
    // the menu's word is the one that people read everywhere
    expect(guide).toContain(`**${SLACK_SHORTCUT_NAME}**`)
  })
})
