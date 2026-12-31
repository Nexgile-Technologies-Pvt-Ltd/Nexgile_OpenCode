import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import { cloudChatLink } from '@nexgile/shared/chat-moves/to-computer'
import { parseDeepLink } from '../deep-link'

// The app's deep-link scheme is nexgilecode:// (renamed from the upstream
// craftagents://). Every route documented in deep-link.ts must parse under it.
describe('parseDeepLink nexgilecode:// scheme', () => {
  it('parses compound view routes', () => {
    expect(parseDeepLink('nexgilecode://allSessions')).toMatchObject({ view: 'allSessions' })
    expect(parseDeepLink('nexgilecode://allSessions/session/abc123')).toMatchObject({ view: 'allSessions/session/abc123' })
    expect(parseDeepLink('nexgilecode://flagged/session/abc123')).toMatchObject({ view: 'flagged/session/abc123' })
    expect(parseDeepLink('nexgilecode://state/todo/session/abc123')).toMatchObject({ view: 'state/todo/session/abc123' })
    expect(parseDeepLink('nexgilecode://sources/source/github')).toMatchObject({ view: 'sources/source/github' })
    expect(parseDeepLink('nexgilecode://settings/shortcuts')).toMatchObject({ view: 'settings/shortcuts' })
    expect(parseDeepLink('nexgilecode://skills/skill/commit?window=focused')).toMatchObject({
      view: 'skills/skill/commit',
      windowMode: 'focused',
    })
  })

  it('parses MCP install links (#69)', () => {
    const config = encodeURIComponent(JSON.stringify({ command: 'npx', args: ['-y', '@acme/mcp@1.0.0'] }))
    expect(parseDeepLink(`nexgilecode://mcp/install?name=acme&config=${config}`)).toEqual({
      workspaceId: undefined,
      action: 'install-mcp',
      actionParams: { name: 'acme', config: JSON.stringify({ command: 'npx', args: ['-y', '@acme/mcp@1.0.0'] }) },
      windowMode: undefined,
      rightSidebar: undefined,
    })
    expect(parseDeepLink('nexgilecode://mcp/other')).toBeNull()
  })

  it('parses the link of a chat of the cloud, which only asks (CLI-6)', () => {
    const link = cloudChatLink({ address: 'https://cloud.test', organisation: 'acme-dev', workspaceId: 'ws-1', chatId: '261231-brave-otter' })
    expect(parseDeepLink(link)).toEqual({
      workspaceId: undefined,
      action: 'bring-chat',
      actionParams: { organisation: 'acme-dev', workspace: 'ws-1', chat: '261231-brave-otter', at: 'https://cloud.test' },
      windowMode: undefined,
      rightSidebar: undefined,
    })
    // What is missing is missing for the window too, which says that the link is none
    expect(parseDeepLink('nexgilecode://cloud-chat/acme-dev')).toMatchObject({ action: 'bring-chat', actionParams: { organisation: 'acme-dev' } })
    expect(parseDeepLink('nexgilecode://cloud-chat/%zz')).toBeNull()
  })

  it('parses action routes with and without a workspace', () => {
    expect(parseDeepLink('nexgilecode://action/new-chat')).toMatchObject({ action: 'new-chat', workspaceId: undefined })
    expect(parseDeepLink('nexgilecode://action/resume-sdk-session/sdk-1')).toMatchObject({
      action: 'resume-sdk-session',
      actionParams: { id: 'sdk-1' },
    })
    expect(parseDeepLink('nexgilecode://action/new-session?input=hi&send=true&window=focused')).toMatchObject({
      action: 'new-session',
      actionParams: { input: 'hi', send: 'true' },
      windowMode: 'focused',
    })
    expect(parseDeepLink('nexgilecode://workspace/ws123/action/new-chat')).toMatchObject({
      workspaceId: 'ws123',
      action: 'new-chat',
    })
    expect(parseDeepLink('nexgilecode://workspace/ws123/allSessions/session/abc123')).toMatchObject({
      workspaceId: 'ws123',
      view: 'allSessions/session/abc123',
    })
  })

  it('leaves OAuth callbacks to the auth handler', () => {
    expect(parseDeepLink('nexgilecode://auth-callback?code=1')).toBeNull()
  })

  it('does not handle the upstream craftagents:// scheme', () => {
    expect(parseDeepLink('craftagents://allSessions')).toBeNull()
    expect(parseDeepLink('craftagents://action/new-chat')).toBeNull()
  })
})

describe('nexgilecode:// registration', () => {
  const electronRoot = join(import.meta.dir, '..', '..', '..')

  it('is declared for the installers (macOS Info.plist, Linux .desktop)', () => {
    // Line endings as \n (a Windows checkout has CRLF)
    const builderConfig = readFileSync(join(electronRoot, 'electron-builder.yml'), 'utf-8').replace(/\r\n/g, '\n')
    expect(builderConfig).toMatch(/^protocols:\n\s+- name: Nexgile Code\n\s+schemes:\n\s+- nexgilecode$/m)
  })

  it('is the runtime default registered with setAsDefaultProtocolClient', () => {
    const mainSource = readFileSync(join(electronRoot, 'src', 'main', 'index.ts'), 'utf-8')
    expect(mainSource).toContain("const DEEPLINK_SCHEME = process.env.NEXGILE_DEEPLINK_SCHEME || 'nexgilecode'")
    expect(mainSource).toContain('app.setAsDefaultProtocolClient(DEEPLINK_SCHEME)')
  })
})
