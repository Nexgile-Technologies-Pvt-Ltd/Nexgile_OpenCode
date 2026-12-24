/** A new chat's route: what a screen asks for is what the app reads from it. */
import { describe, expect, test } from 'bun:test'
import { parseRoute } from '../route-parser'
import { routes } from '../routes'

describe('routes.action.newSession', () => {
  test('carries the request of an edit popover whole: its text, mode, model, folder and badges', () => {
    const badges = JSON.stringify([{ type: 'context', label: 'Add Source', start: 0, end: 12 }])
    const input = '<edit_request>\nConnect https://mcp.example.test/mcp?a=1&b=2 & call it "Geräte #1"\n</edit_request>'
    const parsed = parseRoute(routes.action.newSession({ input, send: true, mode: 'allow-all', model: 'fast', workdir: 'none', systemPrompt: 'mini', badges }))
    expect(parsed).toMatchObject({ type: 'action', name: 'new-session', params: { input, send: 'true', mode: 'allow-all', model: 'fast', workdir: 'none', systemPrompt: 'mini', badges } })
  })

  test('leaves out what is not asked for', () => {
    expect(routes.action.newSession({ input: 'Hello', mode: undefined })).toBe('action/new-session?input=Hello')
    expect(routes.action.newSession()).toBe('action/new-session')
  })
})
