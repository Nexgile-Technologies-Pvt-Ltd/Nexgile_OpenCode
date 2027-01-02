/**
 * The way to the chat of Studio beside the catalogue (MDL-4). No Studio is here: that this Runtime is connected with one is made up, and the areas for tests are
 * read from the real Runtime. `where-to-try.integration.ts` of the Runtime asks the real route.
 */
import type { BrowserContext } from '@playwright/test'
import type { Answer } from '../../src/api/client.ts'
import type { Bench } from './bench.ts'

type WhereToTry = Answer<'models.places_to_try'>
export const STUDIO = 'https://studio.example.test'

export async function studioToTry(bench: Bench, context: BrowserContext, area: string, places: ReadonlyArray<{ id: string; name: string; canAdd?: boolean }>, whyNot: WhereToTry['whyNot'] = null): Promise<void> {
  await context.route(`**/api/v1/areas/${area}/models/try`, async (route) => {
    // whoever may not look at the page gets the answer of the Runtime
    const answer = await route.fetch()
    if (!answer.ok()) return route.fulfill({ response: answer })
    // as the Runtime says it: for an administrator of the area for tests
    const me = (await (await route.fetch({ url: `${bench.address}/api/v1/me` })).json()) as Answer<'me.get'>
    const administers = (id: string): boolean => me.areas.some((one) => one.id === id && one.roles.includes('administrator'))
    const areas = await Promise.all(places.map(async ({ id, name, canAdd = administers(id) }) => {
      const { roles, connections } = (await (await context.request.get(`${bench.address}/api/v1/areas/${id}/models`)).json()) as Answer<'models.list'>
      return { id, name, canAdd, connections: connections.map((one) => one.name), models: roles.flatMap(({ role, models: [one] }) => (one ? [{ role, connection: one.connection, model: one.model }] : [])) }
    }))
    return route.fulfill({ response: answer, json: { studio: whyNot === null ? { address: STUDIO, runtime: 'made-up-runtime' } : null, whyNot, areas } satisfies WhereToTry })
  })
}
