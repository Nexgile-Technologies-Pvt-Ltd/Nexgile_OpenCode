/**
 * Studio beside the page "Models" (CNX-2). No Studio is here: that this Runtime is connected with one, and what becomes of the tests, is made up; everything else
 * of the page is asked of the real Runtime. The real way, from the button to the report, is in `tests-again-run.integration.ts` of the Runtime.
 */
import type { BrowserContext } from '@playwright/test'
import type { Answer } from '../../src/api/client.ts'

type Models = Answer<'models.list'>
type Used = Models['roles'][number]['usedBy'][number]
type Last = NonNullable<NonNullable<Used['tests']>['last']>

export interface StudioOfModels {
  tests: Models['tests']
  last: Last | null
  /** In the place of what the Runtime knows of the role `main`. */
  usedBy: Used[] | null
  /** What came to the route that starts them. */
  asked: object[]
  /** It refuses the next ones. */
  refuses: { reason: string; message: string } | null
}

export async function studioOfModels(context: BrowserContext, area: string, by: () => { id: string; name: string }): Promise<StudioOfModels> {
  const studio: StudioOfModels = { tests: { studio: 'on', places: [{ id: 'sandbox', name: 'Sandbox' }] }, last: null, usedBy: null, asked: [], refuses: null }
  await context.route(`**/api/v1/areas/${area}/models`, async (route) => {
    const answer = await route.fetch()
    if (!answer.ok()) return route.fulfill({ response: answer })
    const body = (await answer.json()) as Models
    const roles = body.roles.map((role) => {
      if (role.role !== 'main') return role
      return { ...role, usedBy: (studio.usedBy ?? role.usedBy).map((one) => ({ ...one, tests: one.tests && { ...one.tests, last: studio.last ?? one.tests.last } })) }
    })
    return route.fulfill({ response: answer, json: { ...body, roles, tests: studio.tests } satisfies Models })
  })
  await context.route(`**/api/v1/areas/${area}/models/release-tests`, async (route) => {
    const body = route.request().postDataJSON() as { package: string; place: string }
    studio.asked.push(body)
    if (studio.refuses) {
      const { reason, message } = studio.refuses
      return route.fulfill({ status: 409, json: { error: { code: 'conflict', reason, message, requestId: 'made-up' } } })
    }
    const { id, state, at, place } = began(studio, body.place, by())
    return route.fulfill({ status: 201, json: { id, state, at, place, by: by() } })
  })
  return studio
}

/** Somebody has started them. */
export function began(studio: StudioOfModels, place: string, by: { id: string; name: string }): Last {
  studio.last = { id: crypto.randomUUID(), state: 'waiting', place, by, at: new Date().toISOString(), endedAt: null, version: null, tests: null, right: null, why: null, message: null, asNow: null, ranAs: null, sameFiles: null, older: null } as unknown as Last
  return studio.last
}

export function become(studio: StudioOfModels, more: Partial<Last>): void {
  studio.last = { ...studio.last!, ...more }
}
