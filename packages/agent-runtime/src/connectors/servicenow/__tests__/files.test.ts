/** Files of a record in ServiceNow (FIL-5, #2026): the digest on both sides, names, rights, and what happens when an answer is lost. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { World } from '../../../../../../infra/dev/fake-business.ts'
import { sysId } from '../../../../../../infra/dev/fake-business/servicely.ts'
import type { JsonObject, ToolCall } from '../../../contracts/index.ts'
import { bytesOfCame } from '../../../testing/came-along.ts'
import { BYTES, given, ID, memory, named, sent, sha256 } from '../../file-places/__tests__/things.ts'
import { orderFault } from '../../http/__tests__/world.ts'
import { answersWith, callOf, closeServicely, deskOf, done, list, one, openServicely, text } from './world.ts'

const RECORD = sysId('incident:1')
const OTHER = sysId('incident:2')
const CLOSED = sysId('incident:5')
let world: World
beforeAll(async () => void (world = await openServicely()))
afterAll(closeServicely)
const PLACE = { table: 'incident', record: '${input.ticket}' }
const file = (more: JsonObject = {}) => text({ format: 'file', ...more })
type There = { file_name: string; sha256: string; size: number; table_sys_id: string; content_type: string; sys_id: string }
const there = (record = RECORD, at = world): There[] => ((at.state() as { servicely: { attachments?: There[] } }).servicely.attachments ?? []).filter((each) => each.table_sys_id === record)
const put = (more: JsonObject = {}, call: Partial<ToolCall> = {}, input: JsonObject = {}) =>
  callOf({ put: '${input.letter}', into: PLACE, key_sent_as: 'none', ...more }, { letter: ID, ticket: RECORD, ...input }, { ...given(), memory: memory(), attemptId: 'a-1', ...call })

describe('files of a record', () => {
  test('goes there with its own bytes, is listed, and comes back with the same digest', async () => {
    const desk = deskOf(world, 'eddie.editor')
    expect(desk.opens!(put(), 'write')).toEqual([ID])
    const sentThere = done(await desk.write(put()))
    const [mine] = there()
    expect([mine!.file_name, mine!.sha256, mine!.content_type]).toEqual(['Bild 1 – ü.png', sha256(BYTES), 'image/png'])
    expect(sentThere.output).toEqual({ id: mine!.sys_id, name: 'Bild 1 – ü.png', type: 'image/png', size: BYTES.length, address: `${world.urls.servicely}/incident.do?sys_id=${RECORD}`, changed_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:]{8}Z$/), sha256: sha256(BYTES), is_new: true })
    expect(sentThere.placed).toEqual({ file: ID, table: 'incident', record: 'INC0010001', name: 'Bild 1 – ü.png', there: mine!.sys_id, address: `${world.urls.servicely}/incident.do?sys_id=${RECORD}`, isNew: true })

    const known = done(await desk.read(callOf({ files_in: PLACE, limit: 10 }, { ticket: RECORD }, { outputSchema: list({ id: text(), name: text(), size: { type: 'integer' } }, ['id', 'name']) })))
    expect([known.output, known.files]).toEqual([[{ id: mine!.sys_id, name: 'Bild 1 – ü.png', size: BYTES.length }], undefined])
    const whole = done(await desk.read(callOf({ files_in: PLACE, limit: 10 }, { ticket: RECORD }, { outputSchema: list({ file: file(), sha256: text(), type: text() }, ['file']) })))
    expect(whole.output).toEqual([{ file: 'came-along:0', sha256: sha256(BYTES), type: 'image/png' }])
    expect([whole.files![0]!.name, sha256(await bytesOfCame(whole.files![0]!))]).toEqual(['Bild 1 – ü.png', sha256(BYTES)])
    for (const asked of [mine!.sys_id, 'bild 1 – Ü.png']) {
      const back = done(await desk.read(callOf({ fetch: '${input.id}', from: PLACE }, { id: asked, ticket: RECORD }, { outputSchema: file() })))
      expect([back.output, sha256(await bytesOfCame(back.files![0]!))]).toEqual(['came-along:0', sha256(BYTES)])
    }
  })

  test('is found only beside its own record, also by its number', async () => {
    const desk = deskOf(world, 'eddie.editor')
    const [mine] = there()
    const elsewhere = callOf({ fetch: '${input.id}', from: PLACE }, { id: mine!.sys_id, ticket: OTHER }, { outputSchema: file() })
    expect(await desk.read(elsewhere)).toMatchObject({ kind: 'refused', code: 'not_found' })
    expect(done(await desk.write(callOf({ remove_file: '${input.id}', from: PLACE }, { id: mine!.sys_id, ticket: OTHER })))).toMatchObject({ output: { id: mine!.sys_id }, notes: ['The file was not there any more.'] })
    expect(there()).toHaveLength(1)
    expect(await desk.read(callOf({ fetch: '${input.id}' }, { id: mine!.sys_id }, { outputSchema: file() }))).toMatchObject({ kind: 'refused', code: 'bad_operation' })
    // who may not read the record hears that there is none
    expect(await deskOf(world, 'mia.member').read(callOf({ files_in: PLACE, limit: 5 }, { ticket: RECORD }))).toMatchObject({ kind: 'refused', code: 'not_found' })
  })

  test('the newest come first, a pattern takes some of them, and the limit says that there are more', async () => {
    const own = await openServicely({ sys_attachment: ['b.pdf', 'a.PDF', 'c.txt', 'a.pdf.zip'].map((name) => ({ record: 'INC0010003', file_name: name, text: name })) })
    const desk = deskOf(own, 'eddie.editor')
    const names = async (more: JsonObject) => {
      const { output, more: left } = done(await desk.read(callOf({ files_in: PLACE, limit: 10, ...more }, { ticket: sysId('incident:3') }, { outputSchema: list({ name: text() }) })))
      return [(output as Array<{ name: string }>).map(({ name }) => name), left]
    }
    expect(await names({ named: '*.pdf' })).toEqual([['a.PDF', 'b.pdf'], false])
    expect(await names({ named: 'a*' })).toEqual([['a.PDF', 'a.pdf.zip'], false])
    expect(await names({ limit: 1 })).toEqual([['a.PDF'], true])
    expect(await names({ named: 'nothing' })).toEqual([[], false])
    done(await desk.write(put({}, {}, { ticket: sysId('incident:3') })))
    expect(await names({ limit: 1 })).toEqual([['Bild 1 – ü.png'], true])
  })
})

describe('a name that is there already', () => {
  test('refuse: another file with this name stops it, and the same file is not sent twice', async () => {
    const own = await openServicely()
    const desk = deskOf(own, 'eddie.editor')
    expect(await named(desk.write(put({ name: 'Letter.pdf' })))).toEqual(['Letter.pdf', true, []])
    expect(await named(desk.write(put({ name: 'letter.pdf' })))).toEqual(['Letter.pdf', false, ['This file was there already, with the same name and the same bytes. It was not sent again.']])
    const other = given(sent(BYTES.slice(0, 900)))
    expect(await desk.write(put({ name: 'Letter.pdf' }, other))).toEqual({ kind: 'refused', code: 'exists', message: 'Another file with the name "Letter.pdf" is in the record of "incident" of the system "desk" already. Nothing was put there.' })
    expect(there(RECORD, own)).toHaveLength(1)
  })
  test('rename gives a number, both lets them stand side by side, and replace is not possible here', async () => {
    const own = await openServicely()
    const desk = deskOf(own, 'eddie.editor')
    const with_ = (length: number) => (given(sent(BYTES.slice(0, length))))
    for (const length of [100, 200, 300]) done(await desk.write(put({ name: 'Letter.pdf', when_there: 'rename' }, with_(length))))
    expect(there(RECORD, own).map(({ file_name, size }) => [file_name, size])).toEqual([['Letter.pdf', 100], ['Letter (2).pdf', 200], ['Letter (3).pdf', 300]])
    // the second one once more: it is known by its bytes
    expect(await named(desk.write(put({ name: 'Letter.pdf', when_there: 'rename' }, with_(200))))).toEqual(['Letter (2).pdf', false, expect.anything()])
    expect(await named(desk.write(put({ name: 'Letter.pdf', when_there: 'both' }, with_(400))))).toEqual(['Letter.pdf', true, []])
    expect(there(RECORD, own).map(({ file_name }) => file_name)).toEqual(['Letter.pdf', 'Letter (2).pdf', 'Letter (3).pdf', 'Letter.pdf'])
    expect(await desk.write(put({ when_there: 'replace' }))).toMatchObject({ kind: 'refused', code: 'bad_operation' })
    expect(await desk.write(callOf({ make_folder: 'Claims' }))).toMatchObject({ kind: 'refused', code: 'bad_operation' })
  })
  test('a name that is too long is cut here and keeps its ending, and one with signs of a path gets others', async () => {
    const own = await openServicely()
    const desk = deskOf(own, 'eddie.editor')
    const [name, isNew, notes] = await named(desk.write(put({ name: '${input.title}' }, {}, { title: `${'x'.repeat(200)}.pdf` })))
    expect([(name as string).length, (name as string).endsWith('x.pdf'), isNew, notes.length]).toEqual([100, true, true, 1])
    expect((await named(desk.write(put({ name: '${input.title}' }, {}, { title: '../../a\\b\u202Egnp.pdf' }))))[0]).toBe('.._.._a_b_gnp.pdf')
    expect(await desk.write(put({ name: '${input.title}' }, {}, { title: '  ' }))).toMatchObject({ kind: 'refused', code: 'bad_input' })
  })
})

describe('when it goes wrong', () => {
  test('a lost answer: the look finds the file, and the next try does not send it again, also when the instance says no digest', async () => {
    for (const says of [true, false]) {
      const own = await openServicely({ attachment_rules: { says_hash: says } })
      const desk = deskOf(own, 'eddie.editor')
      await orderFault(own, { fault: 'lost_answer', method: 'POST', path: '/attachment/file' })
      const kept = memory()
      const first = await desk.write(put({}, { memory: kept }))
      expect(first).toMatchObject({ kind: 'not_known', code: 'connection_lost' })
      expect(kept.written).toEqual([{ name: 'Bild 1 – ü.png', before: null }])
      expect(await desk.findWrite!(put({}, { memory: { ...kept, known: kept.written[0]! } }))).toMatchObject({ kind: 'found', times: 1, output: { name: 'Bild 1 – ü.png', is_new: true } })
      const [name, isNew, notes] = await named(desk.write(put({}, { memory: { ...kept, known: kept.written[0]! } })))
      expect([name, isNew, notes]).toEqual(['Bild 1 – ü.png', true, []])
      expect(there(RECORD, own)).toHaveLength(1)
    }
  })
  test('what has never left is not looked for, and what did not arrive is not found', async () => {
    const own = await openServicely()
    const desk = deskOf(own, 'eddie.editor')
    expect(await desk.findWrite!(put())).toEqual({ kind: 'not_found' })
    expect(await desk.findWrite!(put({}, { memory: { ...memory(), known: { name: 'Bild 1 – ü.png', before: null } } }))).toEqual({ kind: 'not_found' })
    await orderFault(own, { fault: 'error_500', times: 3, method: 'GET', path: '/attachment' })
    expect(await desk.findWrite!(put({}, { memory: { ...memory(), known: { name: 'Bild 1 – ü.png', before: null } } }))).toMatchObject({ kind: 'not_known', cannotTell: true })
  })
  test('a look before that fails says that nothing was put there', async () => {
    const own = await openServicely()
    await orderFault(own, { fault: 'error_500', times: 3, method: 'GET', path: '/attachment' })
    const outcome = await deskOf(own, 'eddie.editor').write(put())
    expect([outcome.kind, (outcome as { message: string }).message]).toEqual(['not_sent', expect.stringContaining('Nothing was put there.')])
    expect(there(RECORD, own)).toEqual([])
  })
  test('what the instance refuses is a no: a closed record, a kind of file, and a size', async () => {
    const own = await openServicely({ attachment_rules: { refused_endings: ['.exe'], most_bytes: 1000 } })
    const desk = deskOf(own, 'eddie.editor')
    expect(await desk.write(put({}, {}, { ticket: CLOSED }))).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(await desk.write(put({ name: 'a.exe' }, given(sent(BYTES.slice(0, 9)))))).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(await desk.write(put())).toMatchObject({ kind: 'refused', code: 'server_refused', message: expect.stringContaining('(HTTP 413)') })
    expect(await desk.write(put({}, {}, { ticket: 'INC0010001' }))).toMatchObject({ kind: 'refused', code: 'bad_input' })
    expect(await desk.write(put({}, { files: new Map() }))).toMatchObject({ kind: 'refused', code: 'no_file' })
    await expect(desk.write(put({ key_sent_as: { header: 'x' } }))).rejects.toThrow('No system takes a key with a file.')
    expect(there(RECORD, own)).toEqual([])
  })
  test('a file that is cut on its way is none, and one that is larger than the package takes is refused', async () => {
    const own = await openServicely()
    done(await deskOf(own, 'eddie.editor').write(put()))
    const cut = answersWith((method, url) => method === 'GET' && url.pathname.endsWith('/file'), (body) => body.slice(0, 50))
    const read = (more: JsonObject = {}) => callOf({ files_in: PLACE, limit: 1 }, { ticket: RECORD }, { outputSchema: list({ file: file(more) }) })
    expect(await deskOf(own, 'eddie.editor', { fetch: cut }).read(read())).toMatchObject({ kind: 'refused', code: 'cut_off' })
    expect(await deskOf(own, 'eddie.editor').read(read({ max_bytes: 70_000 }))).toMatchObject({ kind: 'refused', code: 'too_large' })
    expect(done(await deskOf(own, 'eddie.editor').read(read({ max_bytes: 70_001 }))).files).toHaveLength(1)
  })
  test('files of another record, from an instance that ignores a part of the query, are not used', async () => {
    const own = await openServicely({ sys_attachment: [{ record: 'INC0010002', file_name: 'other.txt', text: 'x' }] })
    const ignoring = (async (input: string, init: RequestInit) => fetch(input.replace(/table_sys_id%3D[0-9a-f]{32}%5E/, ''), init)) as unknown as typeof fetch
    expect(await deskOf(own, 'eddie.editor', { fetch: ignoring }).read(callOf({ files_in: PLACE, limit: 5 }, { ticket: RECORD }))).toMatchObject({ kind: 'refused', code: 'query_ignored' })
  })
  test('one is taken away, and twice is the same as once', async () => {
    const own = await openServicely()
    const desk = deskOf(own, 'eddie.editor')
    const { output } = done(await desk.write(put({}, { outputSchema: one({ id: text() }, ['id']) })))
    const away = callOf({ remove_file: '${input.id}', from: PLACE, key_sent_as: 'none' }, { id: (output as { id: string }).id, ticket: RECORD })
    await orderFault(own, { fault: 'lost_answer', method: 'DELETE' })
    expect(await desk.write(away)).toMatchObject({ kind: 'done', notes: [] })
    expect(there(RECORD, own)).toEqual([])
    expect(await desk.write(away)).toMatchObject({ kind: 'done', notes: ['The file was not there any more.'] })
    expect(await desk.findWrite!(away)).toMatchObject({ kind: 'found', times: 1 })
  })
})
