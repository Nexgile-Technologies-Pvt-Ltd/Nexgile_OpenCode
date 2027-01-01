/** Whether anybody else could agree to what somebody asked for: the pages say it beside what waits for a second person. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

let t: TestInstallation
let program: Program
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start()
})
afterAll(() => t.drop())

const EVERYWHERE = { finance: ['administrator'], sales: ['administrator'] }

test('whoever asked hears which roles somebody else has here, and never who', async () => {
  const seen = async (who: TestCaller) => (await call(program, who, 'GET', '/api/v1/areas/finance/who-else')).body
  const kim = await addPerson(program, 'Kim', EVERYWHERE)
  expect(await seen(kim)).toEqual({ roles: [], everywhere: false })

  const lou = await addPerson(program, 'Lou', { finance: ['administrator', 'operator'], sales: ['operator'] })
  expect(await seen(kim)).toEqual({ roles: ['administrator', 'operator'], everywhere: false })
  // whoever decides nothing for every area hears nothing about it
  expect(await seen(lou)).toEqual({ roles: ['administrator'], everywhere: null })

  const mo = await addPerson(program, 'Mo', EVERYWHERE)
  expect(await seen(kim)).toEqual({ roles: ['administrator', 'operator'], everywhere: true })

  // who has left agrees to nothing, and neither does a closed account
  for (const one of [lou, mo]) expect((await call(program, kim, 'DELETE', `/api/v1/areas/finance/people/${one.id}`)).status).toBe(204)
  await addPerson(program, 'Off', EVERYWHERE, { deactivated: true })
  expect(await seen(kim)).toEqual({ roles: [], everywhere: false })
  expect((await call(program, lou, 'GET', '/api/v1/areas/finance/who-else')).status).toBe(404)
})
