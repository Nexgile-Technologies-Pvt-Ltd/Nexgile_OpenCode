/**
 * What every ready connection makes of a refusal, in the words of its system: the table of `made-up/refusals.ts`, line by line, for a question and for a
 * change. Both go the whole way to a made-up copy, with the refusals of the description and two plain actions in place of its own: a function may take
 * "not found" for a folder that somebody named wrong, and that has its tests with the made-up services.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { appIds, readApp } from '@nexgile/agent-connectors/files'
import type { ActionDescription, AppDescription } from '@nexgile/agent-connectors/schema'
import { exampleSettings } from '@nexgile/agent-connectors/settings'
import type { ToolCall } from '../../../contracts/index.ts'
import { createAppConnector } from '../index.ts'
import { type Refusal, REFUSALS, refusalsIn } from './made-up/refusals.ts'

/** What each address answers, and how often it was asked. */
const told = new Map<string, { refusal: Refusal; asked: number }>()
let server: ReturnType<typeof Bun.serve>
beforeAll(() => {
  server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch(request) {
      const one = told.get(new URL(request.url).pathname.split('/')[1]!)
      if (!one) return new Response(null, { status: 500 })
      one.asked++
      const { status, headers, body } = one.refusal
      const isText = typeof body === 'string'
      return new Response(isText ? body : JSON.stringify(body), { status, headers: { 'content-type': isText ? 'text/plain' : 'application/json', 'retry-after': '0', ...headers } })
    },
  })
})
afterAll(() => server.stop(true))

const plain = (changes: boolean): ActionDescription => ({
  version: '1', title: { en: 'Do it', de: 'Mach es' }, about: { en: 'It does it.', de: 'Es macht es.' }, words: { en: ['do'], de: ['machen'] }, docs: 'https://made-up.example.com', changes, right: [], input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} },
  request: { method: changes ? 'POST' : 'GET', path: '/it' }, ...(changes && { repeat: 'never' as const }),
})
/** Microsoft 365 has a list by itself (`made-up/microsoft-refusals.test.ts`), for each part of it. */
const withRefusals = appIds().map((id) => readApp(id)).filter(({ id, refusals }) => refusals && id !== 'microsoft-365')

describe.each(withRefusals.map((app) => [app.id, app] as const))('%s', (id, app) => {
  const refusals = REFUSALS[id] ?? []
  test('every refusal that the description names has its line', () => expect(refusals.map(({ entry }) => entry).toSorted()).toEqual(refusalsIn(app.refusals!, app.actions).toSorted()))

  test.concurrent.each(refusals.map((one) => [one.entry, one] as const))('%s', async (entry, refusal) => {
    for (const isChange of [true, false]) {
      const place = `${id}-${Bun.hash(entry)}-${isChange ? 'change' : 'question'}`
      told.set(place, { refusal, asked: 0 })
      const { change_token: _, ...rest } = app
      const no = refusal.as === undefined ? undefined : app.actions[refusal.as]!.answer?.says_no
      const saysNo = no && { answer: { says_no: no } }
      const own: AppDescription = { ...rest, addresses: { api: 'https://api.example.com' }, sign_in: { key: { as: 'bearer', title: { en: 'Key', de: 'Schlüssel' }, from: 'https://made-up.example.com', rights: 'not_told' } }, actions: { ask: { ...plain(false), ...saysNo }, change: { ...plain(true), ...saysNo } } }
      const connector = createAppConnector({ apps: { [id]: own }, connectionOf: async () => ({ settings: { ...exampleSettings(own), made_up: `http://127.0.0.1:${server.port}/${place}` }, secret: 'made-up-key-0123456789' }) })
      const call: ToolCall = {
        areaId: 'office', connection: 'mine', operation: { app: id, action: isChange ? 'change' : 'ask', version: '1', ...(isChange && { key_sent_as: 'connection' }) }, input: {}, outputSchema: null, forPerson: null,
        attemptId: isChange ? 'attempt-1' : null, key: null, expectVersion: null, timeoutMs: 5_000,
      }
      const outcome = await (isChange ? connector.write(call) : connector.read(call))
      // a function of Notion asks again for the whole list when a place in it is gone, and says something else (desk-tests.ts)
      const means = isChange || refusal.read === 'bad_input' ? refusal.means : (refusal.read ?? refusal.means)
      expect({ isChange, ...outcome }).toMatchObject({ isChange, ...(means === 'still_running' ? { kind: 'not_known' } : { kind: 'refused', code: means }) })
      expect(told.get(place)!.asked).toBeGreaterThan(0)
    }
  }, 30_000)
})
