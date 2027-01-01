/** The made-up web of `infra/dev`, and a connection that leads to it. */
import { WEB_READS } from '@nexgile/agent-spec/schema'
import { createMadeUpWeb, type MadeUpWeb } from '../../../../../../infra/dev/fake-web/world.ts'
import { KEYS, MODELS, type SearchName } from '../../../../../../infra/dev/fake-web/searches.ts'
import type { JsonObject, ToolCall, ToolOutcome } from '../../../contracts/index.ts'
import { createWebConnector, type WebConnectorOptions } from '../connector.ts'

export { CUSTOMS, OUTSIDE, POST, TRACKING } from '../../../../../../infra/dev/fake-web/pages.ts'
export { KEYS, MODELS, PERPLEXITY_MODEL, SEARCH_NAMES, type SearchName } from '../../../../../../infra/dev/fake-web/searches.ts'
export type { Listed } from '../../../../../../infra/dev/fake-web/core.ts'
export { createMadeUpWeb, type MadeUpWeb }

export const SITES = ['customs.example.test', 'post.example.test', '*.post.example.test']
export const NOW = new Date('2027-02-01T09:00:00Z')

export const settingsOf = (search: SearchName | null, more: JsonObject = {}): JsonObject => ({
  ...(search && { search }), ...(search === 'anthropic' || search === 'openai' ? { model: MODELS[search] } : {}), sites: SITES, ...more,
})

export type Done = Extract<ToolOutcome, { kind: 'done' }>
export interface Rig {
  web: MadeUpWeb
  call(operation: JsonObject, input: JsonObject, more?: Partial<ToolCall>): Promise<ToolOutcome>
  search(words: string, more?: Partial<ToolCall> & { sites?: string[]; limit?: number }): Promise<ToolOutcome>
  page(address: string, question?: string, more?: Partial<ToolCall> & { sites?: string[]; limit?: number }): Promise<ToolOutcome>
  connector: ReturnType<typeof createWebConnector>
}

export function rigOf(settings: JsonObject, { web = createMadeUpWeb({ now: () => NOW }), secret, ...options }: { web?: MadeUpWeb; secret?: string | null } & Partial<WebConnectorOptions> = {}): Rig {
  const key = secret === undefined ? (typeof settings.search === 'string' ? KEYS[settings.search as SearchName] : null) : secret
  const connector = createWebConnector({ connectionOf: async () => ({ settings, secret: key }), fetch: web.fetch, lookUp: web.lookUp, reach: { isOpen: false }, now: () => NOW, ...options })
  const call: Rig['call'] = (operation, input, more = {}) =>
    connector.read({ areaId: 'finance', connection: 'the-web', operation, input, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000, ...more })
  return {
    web, connector, call,
    search: (words, { sites, limit = 5, ...more } = {}) => call({ search: '${input.words}', limit, ...(sites && { sites }) }, { words }, { outputSchema: WEB_READS.search.output as unknown as JsonObject, ...more }),
    page: (address, question, { sites, limit = 5, ...more } = {}) => call({ page: '${input.address}', about: '${input.question}', limit, ...(sites && { sites }) }, { address, ...(question !== undefined && { question }) }, { outputSchema: WEB_READS.page.output as unknown as JsonObject, ...more }),
  }
}

export function done(outcome: ToolOutcome): Done {
  if (outcome.kind !== 'done') throw new Error(`${outcome.kind} ${outcome.code}: ${outcome.message}`)
  return outcome
}
export const rows = (outcome: ToolOutcome): Array<Record<string, string>> => done(outcome).output as Array<Record<string, string>>
