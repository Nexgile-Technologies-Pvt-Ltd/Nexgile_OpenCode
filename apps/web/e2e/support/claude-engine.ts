/** The Claude engine in a real workspace, with a made-up model behind a connection that the person of the page saves there. */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { startFakeAnthropicServer, type FakeAnthropicOptions, type FakeAnthropicServer } from '../../../electron/e2e/support/fake-anthropic-server.ts'
import { expect } from './fixtures.ts'
import { stack } from './stack.ts'

/** Of the connection in the workspace, which is its default from then on. */
export const MADE_UP_CLAUDE = 'made-up-claude'

export interface ClaudeEngine {
  server: FakeAnthropicServer
  connect(page: Page): Promise<void>
  close(): Promise<void>
}

type Body = { messages: Array<{ role: string; content: string | Array<{ type: string; text?: string }> }> }
/** The person's newest words, and what tools have answered since. */
export function claudeTurn({ messages }: Body): { said: string; had: string[] } {
  const had: string[] = []
  for (const { role, content } of messages.filter((one) => one.role !== 'system').toReversed()) {
    if (role !== 'user') continue
    const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : content
    const result = parts.find(({ type }) => type === 'tool_result') as { content?: string | Array<{ text?: string }> } | undefined
    if (!result) return { said: parts.map(({ text }) => text ?? '').join('\n'), had }
    had.unshift(typeof result.content === 'string' ? result.content : (result.content ?? []).map(({ text }) => text ?? '').join(''))
  }
  return { said: '', had }
}

/** `next` is asked for the call of a tool with each request, before the first one and after each answer. `say` is its words where it calls none. */
export async function claudeEngine(next: NonNullable<FakeAnthropicOptions['toolUse']>, say?: FakeAnthropicOptions['say']): Promise<ClaudeEngine> {
  const server = await startFakeAnthropicServer('true', { toolUse: next, nextToolUse: next, ...(say && { say }) })
  const model = `scripted-a${randomBytes(4).toString('hex').slice(1)}`
  const registered = await fetch(`${stack.fakeLlm}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, baseUrl: `${server.url}/v1` }) })
  expect(registered.status).toBe(201)
  return {
    server,
    close: async () => {
      await fetch(`${stack.fakeLlm}/_dev/upstreams/${model}`, { method: 'DELETE' }).catch(() => {})
      await server.close()
    },
    connect: async (page) => {
      const saved = await page.evaluate(async ({ baseUrl, model, slug }) => {
        type Answer = { success: boolean; error?: string }
        const api = (window as unknown as { electronAPI: { saveLlmConnection(connection: unknown): Promise<Answer>; setupLlmConnection(setup: unknown): Promise<Answer>; setDefaultLlmConnection(slug: string): Promise<Answer> } }).electronAPI
        return [
          await api.saveLlmConnection({ slug, name: 'Made-up', providerType: 'anthropic', authType: 'api_key', baseUrl, defaultModel: model, models: [model], createdAt: Date.now() }),
          await api.setupLlmConnection({ slug, credential: 'made-up-key-0123456789' }),
          await api.setDefaultLlmConnection(slug),
        ]
      }, { baseUrl: stack.fakeLlmForRunner.replace(/\/v1\/?$/, ''), model, slug: MADE_UP_CLAUDE })
      expect(saved).toEqual([{ success: true }, { success: true }, { success: true }])
    },
  }
}
