/** What `GET /areas/<area>` says of an area in which nothing works yet (#2215), from the first person to the first active release. */
import { activateRelease, takeRole } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const MODELS = `models:
  connections:
    claude: { kind: anthropic, address: 'https://models.example.com', key: { env: MODEL_KEY } }
  areas:
    finance:
      main: { connection: claude, model: made-up, prices: { input: "3.00", output: "15.00" } }
`
let t: TestInstallation
let program: Program
beforeAll(async () => {
  t = await createInstallation((text) => text + MODELS)
  program = await t.start()
}, 120_000)
afterAll(() => t?.drop())

test('an area says what an agent needs and what of it is there, as long as no release is active, and only about itself', async () => {
  const sam = await addPerson(program, 'Sam', { finance: ['auditor'], sales: ['approver'] })
  const steps = async (area: string) => (await call(program, sam, 'GET', `/api/v1/areas/${area}`)).body.firstSteps
  const NOTHING = { hasOperator: false, hasModel: false, installed: 0, hasStudio: false }
  expect(await steps('sales')).toEqual(NOTHING)
  expect(await steps('finance')).toEqual({ ...NOTHING, hasModel: true })

  // an operator of one area is none of the other, and one whose account is closed installs nothing
  const olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  expect(await steps('finance')).toMatchObject({ hasOperator: true })
  expect(await steps('sales')).toEqual(NOTHING)
  await program.runtime.store.inArea('finance', (tx) => takeRole(tx, { personId: olga.id, role: 'operator' }))
  expect(await steps('finance')).toMatchObject({ hasOperator: false })

  await addPerson(program, 'Off', { finance: ['operator'] }, { deactivated: true })
  expect(await steps('finance')).toMatchObject({ hasOperator: false })

  // two versions of one package are one thing to choose
  const [first] = [await installedRelease(program), await installedRelease(program)]
  expect(await steps('finance')).toMatchObject({ installed: 1 })
  expect(await steps('sales')).toEqual(NOTHING)

  await program.runtime.store.inArea('finance', (tx) => activateRelease(tx, { releaseId: first, instead: null, by: 'test', reason: 'For a test', at: new Date() }))
  const { body } = await call(program, sam, 'GET', '/api/v1/areas/finance')
  expect(body).toMatchObject({ id: 'finance' })
  expect(body).not.toHaveProperty('firstSteps')
  expect(await steps('sales')).toEqual(NOTHING)
})
