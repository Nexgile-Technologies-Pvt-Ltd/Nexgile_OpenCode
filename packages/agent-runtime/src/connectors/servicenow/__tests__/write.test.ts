/** New records and changes in Servicely: what arrives, what a rule makes of it, whose answer was lost, and who else was there. */
import { afterAll, describe, expect, test } from 'bun:test'
import type { JsonObject, ToolCall } from '../../../contracts/index.ts'
import { until } from '../../../testing/cases.ts'
import { closedPort, orderFault } from '../../http/__tests__/world.ts'
import { answersWith, callOf, closeServicely, deskOf, done, handWrites, ignoredBy, journalOf, list, one, openServicely, rowsOf, text, type User } from './world.ts'

afterAll(closeServicely)

const CREATE = (values: JsonObject, table = 'incident'): JsonObject => ({ table, change: 'create', values })
const UPDATE = (values: JsonObject): JsonObject => ({ table: 'incident', change: 'update', record: '${input.id}', values })
const MADE = one({ sys_id: text(), number: text(), priority: { type: 'integer' } }, ['sys_id'])
const NUMBER = '01a2ac83-581b-76e5-9d09-6fd728c5dea9'
const REASON = 'A rule of the system or a missing right of the account can be the reason.'

const idOf = (world: Awaited<ReturnType<typeof openServicely>>, number: string): string => rowsOf(world).find((row) => row['number'] === number)!['sys_id']!
const write = async (operation: JsonObject, input: JsonObject = {}, more: Partial<ToolCall> = {}, user: User = 'svc.agents') => {
  const world = await openServicely()
  return { world, outcome: await deskOf(world, user).write(callOf(operation, input, { attemptId: NUMBER, outputSchema: MADE, ...more })) }
}
/** What was asked of the table of incidents after the last look at its columns. */
const callsOn = (world: { calls: ReadonlyArray<{ method: string; path: string }> }, method: string) => world.calls.filter((call) => call.method === method && call.path.includes('/table/incident'))

describe('a new record', () => {
  test('is there once with its values, with the number of the attempt, and its id comes back', async () => {
    const { world, outcome } = await write(CREATE({ short_description: '${input.title}', category: 'billing', impact: 2, urgency: 2, caller_id: null, description: 'Line 1\nLine 2 ✓' }), { title: 'A refund is missing' })
    const row = rowsOf(world).at(-1)!
    expect(row).toMatchObject({ short_description: 'A refund is missing', category: 'billing', impact: '2', urgency: '2', priority: '3', caller_id: '', description: 'Line 1\nLine 2 ✓', correlation_id: NUMBER })
    expect(outcome).toEqual({ kind: 'done', output: { sys_id: row['sys_id']!, number: row['number']!, priority: 3 }, at: expect.any(String), version: '0', more: false, notes: [] })
    expect(callsOn(world, 'POST')).toHaveLength(1)
    expect(ignoredBy(world)).toEqual([])
  })

  test('a wrong name of a column is refused before anything is sent. Servicely would leave it out without a word', async () => {
    const { world, outcome } = await write(CREATE({ short_description: 'x', categroy: 'billing' }))
    expect(outcome).toMatchObject({ kind: 'refused', code: 'unknown_column', message: expect.stringContaining('"categroy"') })
    expect((await write(CREATE({ short_description: 'x' }), {}, { outputSchema: one({ id: text() }) })).outcome).toMatchObject({ kind: 'refused', code: 'unknown_column' })
    expect(callsOn(world, 'POST')).toEqual([])
  })

  test('a field that a rule of the system changed back is told, with its name and without a value', async () => {
    const { outcome } = await write(CREATE({ short_description: 'Please hurry', priority: 1, impact: 3, urgency: 3 }))
    expect(done(outcome)).toMatchObject({ output: { priority: 5 }, notes: [`"priority" has another value now than the one that was sent. ${REASON}`] })
  })

  test('a field that the account may not write, and one that the system fills, are told too', async () => {
    const { world, outcome } = await write(CREATE({ short_description: 'Mine', u_invoice_no: 'inv-1', assigned_to: '0'.repeat(32), opened_at: '2026-12-01 00:00:00' }), {}, {}, 'rita.requester')
    expect(ignoredBy(world)).toEqual(expect.arrayContaining(['assigned_to', 'opened_at']))
    expect(done(outcome).notes).toEqual([`"assigned_to" has another value now than the one that was sent. ${REASON}`, `"opened_at" has another value now than the one that was sent. ${REASON}`])
  })

  test('the word of the system for a refusal comes back, and nothing is made', async () => {
    const { world, outcome } = await write(CREATE({ short_description: 'Solved', state: 6 }))
    expect(outcome).toMatchObject({ kind: 'refused', message: expect.stringContaining('Data Policy Exception: The following fields are mandatory: Resolution code') })
    expect(rowsOf(world).at(-1)!['short_description']).not.toBe('Solved')
    expect((await write(CREATE({ short_description: 'x' }), {}, {}, 'victor.viewer')).outcome).toMatchObject({ kind: 'refused', code: 'not_allowed' })
  })

  test('values that cannot be stored as they are meant are refused before, with the reason', async () => {
    const world = await openServicely()
    const desk = deskOf(world)
    const cases: Array<[JsonObject, string]> = [
      [{ short_description: 'x'.repeat(161) }, 'has 161 characters, and the column takes 160'],
      [{ state: 'Resolved' }, 'has to be a whole number'],
      [{ active: 'yes' }, 'has to be true or false'],
      [{ caller_id: { value: 'x' } }, 'has to be one value'],
      [{ comments: 'See [code]<a href="https://x.example.com">this</a>[/code]' }, 'has "[code]" in it'],
      [{ comments: '' }, 'is empty'],
      [{ short_description: '${input.zero}' }, 'broken sign'],
    ]
    for (const [values, says] of cases) expect([says, await desk.write(callOf(CREATE(values), { zero: 'a\0b' }))]).toEqual([says, { kind: 'refused', code: 'bad_input', message: expect.stringContaining(says) }])
    for (const [name, value] of [['sys_id', '0'.repeat(32)], ['sys_mod_count', 9], ['caller_id.email', 'x@acme.test'], ['state.display_value', 'New']] as const) expect(await desk.write(callOf(CREATE({ [name]: value })))).toMatchObject({ kind: 'refused', code: 'bad_operation' })
    expect(await desk.write(callOf(CREATE({ short_description: '${input.title}' })))).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining('Nothing is written') })
    expect(await desk.write(callOf(CREATE({ short_description: 'x' }), {}, { outputSchema: list({ sys_id: text() }) }))).toMatchObject({ kind: 'refused', code: 'bad_operation' })
    expect(callsOn(world, 'POST')).toEqual([])
    // the longest one, and a value that looks like a query or a program, are only texts
    for (const short_description of ['x'.repeat(160), 'a^ORb=1', 'javascript:gs.log(1)', '${input.other}'.slice(1)]) done(await desk.write(callOf(CREATE({ short_description }))))
  })

  test('a reference, a choice, a time with its zone, a truth and a number are stored as they are meant, for an account in another zone too', async () => {
    const world = await openServicely()
    const eddie = rowsOf(world, 'sys_user').find((row) => row['user_name'] === 'eddie.editor')!['sys_id']!
    const id = rowsOf(world, 'sysapproval_approver')[0]!['sys_id']!
    // Servicely takes a stored time as UTC, as `sysparm_input_display_value=false` asks for
    for (const user of ['svc.agents', 'adam.admin'] as const) {
      const made = done(await deskOf(world, user).write(callOf(CREATE({ caller_id: eddie, assigned_to: null, category: 'billing', urgency: '01', active: true, short_description: 'x ' }))))
      expect(made.notes).toEqual([])
      expect(rowsOf(world).at(-1)).toMatchObject({ caller_id: eddie, assigned_to: '', category: 'billing', active: 'true' })
    }
    const due = { table: 'sysapproval_approver', change: 'update', record: id, values: { due_date: '${input.due}' } }
    const outcome = done(await deskOf(world, 'adam.admin').write(callOf(due, { due: '2027-01-15T09:30:00+09:00' }, { outputSchema: one({ due_date: text({ format: 'date-time' }) }) })))
    expect(outcome).toMatchObject({ output: { due_date: '2027-01-15T00:30:00Z' }, notes: [] })
    expect(rowsOf(world, 'sysapproval_approver')[0]!['due_date']).toBe('2027-01-15 00:30:00')
    expect(await deskOf(world).write(callOf(due, { due: '2027-01-15T09:30:00' }))).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining('a time with its zone') })
  })

  test('the text of a journal is looked for where people see it', async () => {
    const { world, outcome } = await write(CREATE({ short_description: 'x', comments: 'We look at it.', work_notes: 'Checked by an agent.' }))
    expect(done(outcome).notes).toEqual([])
    expect(journalOf(world).slice(-2).map(({ element, value }) => [element, value])).toEqual([['comments', 'We look at it.'], ['work_notes', 'Checked by an agent.']])
    // a requester may write comments, and neither write nor read work notes
    const { outcome: other } = await write(CREATE({ short_description: 'x', comments: 'Hello.', work_notes: 'Secret.' }), {}, {}, 'rita.requester')
    expect(done(other).notes).toEqual(['The account may not read "work_notes", so nobody has looked whether the text is there.'])
  })

  test('a table without the column for the number, and a package that writes this column itself', async () => {
    const world = await openServicely()
    const desk = deskOf(world)
    const call = callOf(CREATE({ short_description: 'How to refund' }, 'kb_knowledge'), {}, { attemptId: NUMBER, outputSchema: one({ sys_id: text() }) })
    expect(done(await desk.write(call)).notes).toEqual([])
    expect(await desk.findWrite!(call)).toBeNull()
    expect(await desk.write(callOf(CREATE({ correlation_id: 'mine' }), {}, { attemptId: NUMBER }))).toMatchObject({ kind: 'refused', code: 'bad_operation', message: expect.stringContaining('"attempt_column"') })
    // a company can name another column. It has to hold the whole number
    const named = deskOf(world, 'svc.agents', { settings: { attempt_column: 'correlation_display' } })
    done(await named.write(callOf(CREATE({ short_description: 'x', correlation_id: 'mine' }), {}, { attemptId: NUMBER })))
    expect(rowsOf(world).at(-1)).toMatchObject({ correlation_id: 'mine', correlation_display: NUMBER })
    expect(await deskOf(world, 'svc.agents', { settings: { attempt_column: 'u_invoice_no' } }).write(callOf(CREATE({ short_description: 'x' }), {}, { attemptId: `${NUMBER}-too-long` }))).toMatchObject({ kind: 'not_sent', code: 'bad_connection' })
  })
})

describe('the look after a write', () => {
  const isLook = (method: string, { pathname }: URL) => method === 'GET' && /\/table\/incident\/\w+$/.test(pathname)
  /** The notes when the record comes back with these values. */
  const notesWhen = async (values: JsonObject, stands: JsonObject) => {
    const world = await openServicely()
    const fetch = answersWith(isLook, (body) => JSON.stringify({ result: { ...(JSON.parse(body) as { result: JsonObject }).result, ...stands } }))
    return done(await deskOf(world, 'svc.agents', { fetch }).write(callOf(CREATE(values)))).notes
  }

  test('a value in another form is the same value, and another value is another', async () => {
    expect(await notesWhen({ urgency: '02', active: true, description: 'a\nb ' }, { urgency: '2', active: '1', description: 'a\r\nb' })).toEqual([])
    const [urgency, active, description] = ['urgency', 'active', 'description'].map((name) => `"${name}" has another value now than the one that was sent. ${REASON}`)
    expect(await notesWhen({ urgency: 2, active: true, description: 'ab' }, { urgency: '3', active: '0', description: 'b' })).toEqual([urgency!, active!, description!])
    // an empty field is no zero, and no beginning of a text
    expect(await notesWhen({ urgency: 0, active: false, description: 'ab' }, { urgency: '', active: '', description: '' })).toEqual([urgency!, active!, description!])
  })

  test('a text that was cut is told with its length', async () => {
    expect(await notesWhen({ description: 'x'.repeat(3_000) }, { description: 'x'.repeat(1_200) })).toEqual(['The system has cut the text for "description" after 1,200 characters.'])
  })

  test('a column that the account may write and not read: nobody has looked', async () => {
    const world = await openServicely()
    const rita = rowsOf(world, 'sys_user').find((row) => row['user_name'] === 'rita.requester')!['sys_id']!
    const outcome = done(await deskOf(world, 'rita.requester').write(callOf({ table: 'sys_user', change: 'update', record: rita, values: { mobile_phone: '+00 000 1' } })))
    expect(outcome.notes).toEqual(['The account may not read "mobile_phone", so nobody has looked whether the value was taken.'])
    expect(rowsOf(world, 'sys_user').find((row) => row['sys_id'] === rita)!['mobile_phone']).toBe('+00 000 1')
  })

  test('an entry of a journal that was there before is not the new one', async () => {
    const world = await openServicely()
    const id = idOf(world, 'INC0010003')
    const again = callOf(UPDATE({ comments: 'We look at it.' }), { id })
    expect(done(await deskOf(world).write(again)).notes).toEqual([])
    expect(done(await deskOf(world).write(again)).notes).toEqual([])
    // an instance that takes no second entry with the same words
    let first: string | null = null
    const fetch = answersWith(isLook, (body) => (first ??= body))
    expect(done(await deskOf(world, 'svc.agents', { fetch }).write(again)).notes).toEqual([`The text for "comments" is not there. ${REASON}`])
  })
})

test('a key against repeats is refused: the gateway would send the call again, and ServiceNow would make a second record', async () => {
  const world = await openServicely()
  const desk = deskOf(world)
  for (const key_sent_as of [{ header: 'Idempotency-Key' }, { field: 'correlation_id' }] as JsonObject[]) expect(await desk.write(callOf({ ...CREATE({ short_description: 'x' }), key_sent_as }, {}, { key: 'k-1' }))).toMatchObject({ kind: 'refused', code: 'bad_operation', message: expect.stringContaining('"key_sent_as: none"') })
  expect(callsOn(world, 'POST')).toEqual([])
  done(await desk.write(callOf({ ...CREATE({ short_description: 'x' }), key_sent_as: 'none' })))
  for (const wrong of [{ path: '/x', method: 'POST' }, { ...CREATE({ state: 1 }), key_sent_as: 7 }, { ...CREATE({ state: 1 }), more: true }] as JsonObject[]) await expect(desk.write(callOf(wrong))).rejects.toBeInstanceOf(TypeError)
})

describe('a record whose answer was lost', () => {
  const operation = CREATE({ short_description: '${input.title}', priority: 1 })
  const input = { title: 'Only once' }
  const made = (world: Awaited<ReturnType<typeof openServicely>>) => rowsOf(world).filter((row) => row['short_description'] === 'Only once')

  test.each([['lost_answer', {}], ['late', { after_ms: 30 }]])('%s: it is found by its number, with what became of its values', async (fault, more) => {
    const world = await openServicely()
    const desk = deskOf(world)
    const call = callOf(operation, input, { attemptId: NUMBER, outputSchema: MADE })
    await orderFault(world, { fault, times: 1, method: 'POST', path: '/incident', ...more })
    expect(await desk.write(call)).toMatchObject({ kind: 'not_known' })
    // with "late" the record comes after the line is closed. The gateway looks several times for this
    await until('the record is there', () => made(world).length === 1)
    const found = await desk.findWrite!(call)
    expect(found).toEqual({ kind: 'found', times: 1, output: { sys_id: made(world)[0]!['sys_id']!, number: made(world)[0]!['number']!, priority: 5 }, notes: [`"priority" has another value now than the one that was sent. ${REASON}`] })
    expect(made(world)).toHaveLength(1)
    // another process, which knows nothing of the names of the columns yet
    expect(await deskOf(world).findWrite!(call)).toEqual(found)
  })

  test('a system that did it twice is seen, and one that did nothing is not', async () => {
    const world = await openServicely()
    const desk = deskOf(world)
    const call = callOf(operation, input, { attemptId: NUMBER, outputSchema: MADE })
    expect(await desk.findWrite!(call)).toEqual({ kind: 'not_found' })
    await orderFault(world, { fault: 'twice', times: 1, method: 'POST', path: '/incident' })
    await desk.write(call)
    expect(await desk.findWrite!(call)).toMatchObject({ kind: 'found', times: 2 })
    expect(await desk.findWrite!({ ...call, attemptId: 'another' })).toEqual({ kind: 'not_found' })
    expect(await desk.findWrite!({ ...call, attemptId: null })).toBeNull()
  })

  test('the look for it fails, or the instance gives records of others: nothing is known', async () => {
    const world = await openServicely()
    const call = callOf(operation, input, { attemptId: NUMBER, outputSchema: MADE })
    done(await deskOf(world).write(call))
    const noQuery = ((url: string, init: RequestInit) => {
      const to = new URL(url)
      if (to.pathname.endsWith('/table/incident')) to.searchParams.delete('sysparm_query')
      return fetch(to, init)
    }) as unknown as typeof fetch
    expect(await deskOf(world, 'svc.agents', { fetch: noQuery }).findWrite!(call)).toMatchObject({ kind: 'not_known', code: 'query_ignored' })
    await orderFault(world, { fault: 'error_500', times: 1000, method: 'GET', path: '/table/incident' })
    expect(await deskOf(world).findWrite!(call)).toMatchObject({ kind: 'not_known', code: 'server_error' })
  })

  test('the address of the record is enough of an answer', async () => {
    const answered = async (change: (body: string, headers: Headers) => string) => {
      const world = await openServicely()
      const fetch = answersWith((method) => method === 'POST', change)
      return { world, outcome: await deskOf(world, 'svc.agents', { fetch }).write(callOf(CREATE({ short_description: 'Only once' }), {}, { attemptId: NUMBER, outputSchema: MADE })) }
    }
    const { world, outcome } = await answered(() => '{"result":')
    expect(outcome).toMatchObject({ kind: 'done', output: { sys_id: made(world)[0]!['sys_id']! }, version: '0', notes: [] })
    for (const place of [null, 'https://desk.example.com/home', `https://desk.example.com/api/now/table/incident/${'0'.repeat(31)}`]) {
      expect((await answered((_, headers) => (headers.delete('location'), place && headers.set('location', place), '<html>'))).outcome).toMatchObject({ kind: 'not_known', code: 'bad_answer' })
    }
  })

  test('the answer comes and cannot be used: the record is known all the same', async () => {
    for (const as of ['json', 'text', 'broken_json']) {
      const world = await openServicely()
      await orderFault(world, { fault: 'wrong_shape', as, times: 1, method: 'POST', path: '/incident' })
      const outcome = await deskOf(world).write(callOf(CREATE(input as never && { short_description: 'Only once' }), {}, { attemptId: NUMBER, outputSchema: MADE }))
      expect([as, made(world).length]).toEqual([as, 1])
      // with the address of the record in the answer it is read again; else its number finds it
      if (outcome.kind !== 'done') expect(await deskOf(world).findWrite!(callOf(operation, input, { attemptId: NUMBER, outputSchema: MADE }))).toMatchObject({ kind: 'found', times: 1 })
    }
  })

  test('it was written and cannot be read back: it is done, and that nobody has looked is told', async () => {
    const world = await openServicely()
    await orderFault(world, { fault: 'error_500', times: 1000, method: 'GET', path: '/table/incident/' })
    const outcome = done(await deskOf(world).write(callOf(CREATE({ short_description: 'Only once', priority: 1 }), {}, { attemptId: NUMBER, outputSchema: MADE })))
    expect(outcome.output).toMatchObject({ sys_id: made(world)[0]!['sys_id']!, priority: 5 })
    expect(outcome.notes).toEqual([expect.stringContaining('did not let it be read afterwards'), expect.stringContaining('"priority" has another value now')])
    // the time is over while it is read back
    await orderFault(world, null)
    await orderFault(world, { fault: 'slow', ms: 60_000, times: 1000, method: 'GET', path: '/table/incident/' })
    expect(done(await deskOf(world).write(callOf(CREATE({ short_description: 'Only once' }), {}, { attemptId: 'n-2', outputSchema: MADE, timeoutMs: 400 }))).notes[0]).toContain('did not let it be read afterwards')
  })
})

describe('a change', () => {
  test('changes what it names and nothing else, and gives the record as it stands then', async () => {
    const world = await openServicely()
    const id = idOf(world, 'INC0010003')
    const before = rowsOf(world).find((row) => row['sys_id'] === id)!
    const outcome = done(await deskOf(world).write(callOf(UPDATE({ state: '${input.state}', assigned_to: null, comments: 'We work on it.', short_description: '${input.title}' }), { id, state: 2 }, { attemptId: NUMBER, expectVersion: '0', outputSchema: one({ sys_id: text(), state: { type: 'integer' } }) })))
    expect(outcome).toMatchObject({ output: { sys_id: id, state: 2 }, version: '1', notes: [] })
    const { sys_mod_count: _, sys_updated_on: _on, sys_updated_by: _by, state, assigned_to, ...rest } = rowsOf(world).find((row) => row['sys_id'] === id)!
    expect(before).toMatchObject(rest)
    expect([state, assigned_to]).toEqual(['2', ''])
    expect(callsOn(world, 'PATCH')).toHaveLength(1)
    // a change leaves no number: the check of the package looks at the record itself
    expect(await deskOf(world).findWrite!(callOf(UPDATE({ state: 2 }), { id }, { attemptId: NUMBER }))).toBeNull()
  })

  test('two agents that have read the same version: the second one hears that it has changed, and writes nothing', async () => {
    const world = await openServicely()
    const id = idOf(world, 'INC0010003')
    const read = callOf({ table: 'incident', columns: { state: 'state' }, where: [{ column: 'sys_id', is: 'equals', value: '${input.id}' }], limit: 1 }, { id }, { outputSchema: one({ state: text() }) })
    const [ada, ben] = [deskOf(world), deskOf(world, 'eddie.editor')]
    const [first, second] = [done(await ada.read(read)), done(await ben.read(read))]
    done(await ada.write(callOf(UPDATE({ state: 2 }), { id }, { expectVersion: first.version })))
    expect(await ben.write(callOf(UPDATE({ state: 3 }), { id }, { expectVersion: second.version }))).toEqual({ kind: 'refused', code: 'version_changed', message: 'The record in the system "desk" has changed since it was read. Nothing was written.' })
    expect(rowsOf(world).find((row) => row['sys_id'] === id)!['state']).toBe('2')
    expect(callsOn(world, 'PATCH')).toHaveLength(1)
    // with the version of now it works
    done(await ben.write(callOf(UPDATE({ state: 3 }), { id }, { expectVersion: done(await ben.read(read)).version })))
  })

  test('somebody comes between the look and the write: ServiceNow cannot prevent it, and the agent hears it', async () => {
    const world = await openServicely()
    const id = idOf(world, 'INC0010003')
    await orderFault(world, { fault: 'slow', ms: 300, times: 1, method: 'PATCH', path: '/table/incident/' })
    const writing = deskOf(world).write(callOf(UPDATE({ urgency: 1 }), { id }))
    // it has looked at the version, and its write is on the way
    while (!world.calls.some(({ method }) => method === 'PATCH')) await Bun.sleep(5)
    await handWrites(world, id, { description: 'by hand' })
    expect(done(await writing)).toMatchObject({ version: '2', notes: ['The record was changed more than once while this was written, by a rule of the system or by somebody else. Read it again before the next step.'] })
    expect(rowsOf(world).find((row) => row['sys_id'] === id)).toMatchObject({ urgency: '1', description: 'by hand' })
  })

  test('a record that is not there, one that this account may not see, and an id that is none', async () => {
    const world = await openServicely()
    const id = idOf(world, 'INC0010002')
    expect(await deskOf(world).write(callOf(UPDATE({ state: 2 }), { id: 'f'.repeat(32) }))).toMatchObject({ kind: 'refused', code: 'not_found' })
    expect(await deskOf(world, 'rita.requester').write(callOf(UPDATE({ short_description: 'x' }), { id }))).toMatchObject({ kind: 'refused' })
    for (const bad of ['INC0010002', `${id}?x=1`, '../incident', '', id.toUpperCase(), 7]) expect(await deskOf(world).write(callOf(UPDATE({ state: 2 }), { id: bad }))).toMatchObject({ kind: 'refused', code: 'bad_input' })
    expect(await deskOf(world).write(callOf(UPDATE({ state: 2 }), {}))).toMatchObject({ kind: 'refused', code: 'bad_input' })
    expect(callsOn(world, 'PATCH')).toEqual([])
  })

  test('what fails before the write has left is no open question', async () => {
    const world = await openServicely()
    const id = idOf(world, 'INC0010002')
    for (const path of ['/sys_dictionary', '/table/incident/']) {
      await orderFault(world, { fault: 'error_500', times: 3, method: 'GET', path })
      expect([path, await deskOf(world).write(callOf(UPDATE({ state: 2 }), { id }))]).toEqual([path, { kind: 'not_sent', code: 'server_error', message: expect.stringContaining('Nothing was written.') }])
    }
    await orderFault(world, { fault: 'slow', ms: 60_000, times: 1, method: 'GET', path: '/table/incident/' })
    expect(await deskOf(world).write(callOf(UPDATE({ state: 2 }), { id }, { timeoutMs: 200 }))).toMatchObject({ kind: 'not_sent', code: 'timeout' })
    expect(callsOn(world, 'PATCH')).toEqual([])
    // and what fails with the write itself is one
    await orderFault(world, { fault: 'lost_answer', times: 1, method: 'PATCH', path: '/table/incident/' })
    expect(await deskOf(world).write(callOf(UPDATE({ state: 2 }), { id }))).toMatchObject({ kind: 'not_known' })
    expect(callsOn(world, 'PATCH')).toHaveLength(1)
    expect(await deskOf(world, 'svc.agents', { settings: { url: `http://127.0.0.1:${await closedPort()}` } }).write(callOf(UPDATE({ state: 2 }), { id }))).toMatchObject({ kind: 'not_sent', code: 'not_reachable' })
  })
})

test('the version of a read counts for a change of the very record that it names by its id', async () => {
  const desk = deskOf(await openServicely())
  const id = 'a'.repeat(32)
  const read = (where: JsonObject[], table = 'incident') => ({ operation: { table, columns: { state: 'state' }, where, limit: 1 }, input: { it: id, number: 'INC1' } })
  const byId = { column: 'sys_id', is: 'equals', value: '${input.it}' }
  const change = { operation: UPDATE({ state: 2 }), input: { id } }
  expect(desk.isSameRecord!(read([byId]), change)).toBe(true)
  // with what the gateway puts beside it
  expect(desk.isSameRecord!(read([byId]), { ...change, operation: { ...change.operation, key_sent_as: 'none' } })).toBe(true)
  expect(desk.isSameRecord!(read([{ column: 'active', is: 'equals', value: true }, byId]), change)).toBe(true)
  for (const other of [read([]), read([{ ...byId, value: 'b'.repeat(32) }]), read([{ ...byId, is: 'not_equals' }]), read([{ column: 'number', is: 'equals', value: '${input.number}' }]), read([byId], 'task'), { operation: { path: '/x' }, input: {} }, read([{ ...byId, value: '${input.nothing}' }])]) expect(desk.isSameRecord!(other, change)).toBe(false)
  expect(desk.isSameRecord!(read([byId]), { operation: CREATE({ state: 1 }), input: {} })).toBe(false)
  expect(desk.isSameRecord!(read([byId]), { ...change, input: { id: 'x' } })).toBe(false)
})
