/** support/gone-orgs.ts: a deletion is noted wherever it comes from, for the other workers of the run only, and nothing else is. And who made an organisation (people.ts). */
import { afterAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const RUN = `unit-${randomUUID()}`
const before = process.env.NEXGILE_E2E_RUN_ID
process.env.NEXGILE_E2E_RUN_ID = RUN
const { noteGoneOrg, orgsGoneElsewhere } = await import('../gone-orgs.ts')
const { orgsOfOtherTests, readRunOrgs, recordOrg, runOrgsFile } = await import('../people.ts')
const FILE = join(import.meta.dir, '..', '..', '.auth', `orgs-gone-${RUN}.jsonl`)
afterAll(() => {
  rmSync(FILE, { force: true })
  rmSync(runOrgsFile(RUN), { force: true })
  if (before === undefined) delete process.env.NEXGILE_E2E_RUN_ID
  else process.env.NEXGILE_E2E_RUN_ID = before
})

const WEB = 'http://localhost:5180/api/v1/orgs'
/** What another worker of the run does. */
const elsewhere = (method: string, url: string) =>
  spawnSync(process.execPath, ['-e', `(await import(${JSON.stringify(join(import.meta.dir, '..', 'gone-orgs.ts'))})).noteGoneOrg(${JSON.stringify(method)}, ${JSON.stringify(url)})`], { env: process.env })

describe('the organisations of other tests', () => {
  it('are those that another worker made, and not what this one did', () => {
    expect(orgsOfOtherTests().size).toBe(0)
    const org = (id: string) => ({ id, slug: `e2e-${id}`, owner: { email: 'owner@acme.test' } })
    recordOrg(org('mine'))
    spawnSync(process.execPath, ['-e', `(await import(${JSON.stringify(join(import.meta.dir, '..', 'people.ts'))})).recordOrg(${JSON.stringify(org('theirs'))})`], { env: process.env })
    expect([...orgsOfOtherTests()]).toEqual(['theirs'])
    // the run's end looks at both
    expect(readRunOrgs().map(({ id }) => id)).toEqual(['mine', 'theirs'])
  })
})

describe('the organisations that went', () => {
  it('notes what another worker deletes, and not what this one does', () => {
    expect(orgsGoneElsewhere().size).toBe(0)
    noteGoneOrg('DELETE', `${WEB}/mine`)
    expect(existsSync(FILE)).toBe(true)
    elsewhere('delete', `${WEB}/theirs`)
    expect([...orgsGoneElsewhere()]).toEqual(['theirs'])
  })

  it('takes nothing else for the deletion of an organisation', () => {
    for (const [method, path] of [['GET', '/a'], ['PATCH', '/b'], ['DELETE', '/c/members/d'], ['DELETE', ''], ['DELETE', '/e/deletion?x=1']] as const) elsewhere(method, `${WEB}${path}`)
    expect([...orgsGoneElsewhere()]).toEqual(['theirs'])
  })
})
