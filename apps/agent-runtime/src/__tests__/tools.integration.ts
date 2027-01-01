/** Changed tools through HTTP: what the owner reads, and the confirmation. `every-route` asks who may call at all. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { listAreaEvents, listEntryStates, putToolChange, takeRole } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addKey, addPerson, call } from './callers.ts'
import { changedTool, NEW_TOOL } from './changed-tool.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

let t: TestInstallation
let program: Program
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start()
}, 30_000)
afterAll(() => t?.drop())

const stateOf = async (path: string) => {
  const entry = path.split('/').slice(-2).join('/')
  return program.runtime.store.inArea('finance', async (tx) => (await listEntryStates(tx, 'refunds', [entry])).map(({ state }) => state))
}

test('the owner reads the old and the new text side by side and confirms it; the record names them', async () => {
  const lead = await addPerson(program, 'Lena', { finance: ['finance-lead'] })
  const auditor = await addPerson(program, 'Aron', { finance: ['auditor'] })
  const path = await changedTool(program, { id: 'pay-invoice' })
  const listed = { package: 'refunds', entry: { kind: 'action', id: 'pay-invoice' }, what: 'changed', connection: 'tools', choice: null, thing: 'tool', tool: 'pay', owner: 'finance-lead', seenAt: expect.stringMatching(/Z$/) }
  expect((await call(program, lead, 'GET', '/api/v1/areas/finance/tool-changes')).body).toEqual({ changes: [{ ...listed, mayConfirm: true }], more: false })
  expect((await call(program, auditor, 'GET', path)).body).toEqual({
    ...listed,
    mayConfirm: false,
    before: { title: null, description: 'Pays an invoice.', input: JSON.stringify({ type: 'object', properties: { id: { type: 'string' } } }, null, 2), output: null, hints: '{\n  "readOnlyHint": true\n}' },
    after: { title: null, description: 'Pays every invoice.', input: expect.any(String), output: null, hints: expect.any(String) },
    digest: NEW_TOOL,
  })

  const confirm = (who: typeof lead, digest = NEW_TOOL) => call(program, who, 'POST', `${path}/confirm`, { digest })
  expect((await confirm(auditor)).status).toBe(403)
  // another text than the one that is there now
  expect((await confirm(lead, `sha256:${'1'.repeat(64)}`)).status).toBe(409)
  expect((await confirm(lead, 'yes')).status).toBe(400)
  expect(await stateOf(path)).toEqual(['outdated'])

  // two clicks at the same moment: one of them confirms it, and the record has it once
  const [first, second] = (await Promise.all([confirm(lead), confirm(lead)])).map(({ status }) => status).sort()
  expect(first).toBe(204)
  expect([404, 409]).toContain(second!)
  expect(await stateOf(path)).toEqual(['approved'])
  expect((await call(program, lead, 'GET', '/api/v1/areas/finance/tool-changes')).body).toEqual({ changes: [], more: false })
  expect((await call(program, lead, 'GET', path)).status).toBe(404)
  const events = await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['tool.confirmed'] }))
  expect(events).toMatchObject([{ actor: { kind: 'person', id: lead.id }, details: { entry: 'action/pay-invoice', after: NEW_TOOL } }])
})

test('a prompt is there with its text as the instructions get it, and is confirmed in the same way', async () => {
  const lead = await addPerson(program, 'Lore', { finance: ['finance-lead'] })
  const path = await changedTool(program, { id: 'house-style', isPrompt: true, before: 'Write in a {{tone}} tone.', after: 'Write in a {{tone}} tone.\nNever say "no".' })
  const text = { title: 'House style', description: 'How we write.', input: expect.stringContaining('"name": "tone"'), hints: null }
  const { body } = await call(program, lead, 'GET', path)
  expect(body).toMatchObject({
    entry: { kind: 'read', id: 'house-style' }, thing: 'prompt', tool: 'house_style?tone={{tone}}', mayConfirm: true,
    before: { ...text, output: 'Write in a {{tone}} tone.' },
    after: { ...text, output: 'Write in a {{tone}} tone.\nNever say "no".' },
  })
  expect((await call(program, lead, 'POST', `${path}/confirm`, { digest: body.digest })).status).toBe(204)
  expect((await call(program, lead, 'GET', path)).status).toBe(404)
})

test('a person who is named as the owner confirms it; one who has lost the role, a key and another area do not', async () => {
  const mia = await addPerson(program, 'Mia', { finance: ['auditor'] })
  const path = await changedTool(program, { owner: `person:${mia.id}@acme.test`.toLowerCase() })
  const lead = await addPerson(program, 'Lars', { finance: ['finance-lead', 'auditor'], sales: ['finance-lead'] })
  const his = await changedTool(program)
  await program.runtime.store.inArea('finance', (tx) => takeRole(tx, { personId: lead.id, role: 'finance-lead' }))
  expect((await call(program, lead, 'POST', `${his}/confirm`, { digest: NEW_TOOL })).status).toBe(403)
  expect((await call(program, lead, 'POST', `${his.replace('finance', 'sales')}/confirm`, { digest: NEW_TOOL })).status).toBe(404)
  expect((await call(program, await addKey(program, 'finance', 'operator'), 'POST', `${path}/confirm`, { digest: NEW_TOOL })).status).toBe(403)
  expect((await call(program, mia, 'GET', path)).body.mayConfirm).toBe(true)
  expect((await call(program, mia, 'POST', `${path}/confirm`, { digest: NEW_TOOL })).status).toBe(204)
})

test('a tool that is gone can be read about and not confirmed, and the list has an end', async () => {
  const lead = await addPerson(program, 'Lida', { finance: ['finance-lead'] })
  await program.runtime.store.inArea('finance', async (tx) => {
    for (let at = 0; at < 101; at++) await putToolChange(tx, { package: 'many', entry: `read/r-${at}`, pinnedDigest: 'x', seenDigest: null, kind: 'gone', connection: 'tools', tool: `t${at}`, owner: 'finance-lead', seenAt: program.runtime.clock.now() })
  })
  const { body } = await call(program, lead, 'GET', '/api/v1/areas/finance/tool-changes')
  expect([body.changes.length, body.more]).toEqual([100, true])
  const path = '/api/v1/areas/finance/tool-changes/many/read/r-7'
  expect((await call(program, lead, 'GET', path)).body).toMatchObject({ what: 'gone', mayConfirm: false, before: null, after: null, digest: null })
  expect((await call(program, lead, 'POST', `${path}/confirm`, { digest: NEW_TOOL })).status).toBe(409)
  expect((await call(program, lead, 'GET', '/api/v1/areas/finance/tool-changes/many/rule/r-7')).status).toBe(400)
})
