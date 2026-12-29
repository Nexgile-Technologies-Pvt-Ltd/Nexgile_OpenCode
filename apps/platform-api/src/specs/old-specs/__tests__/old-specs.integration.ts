/**
 * RUL-9 on PostgreSQL, OPS-01's fake GitHub with a real repository, and a scripted agent that compares the texts of its
 * prompt with the documents of the project: all old specs of a folder, over several runs.
 *
 * - 60 old specs in 6 runs that nobody starts one by one; the verdicts and their sum; the open points; what only the old
 *   specs say, with its lines of code.
 * - Six old specs of a shop with known differences, answered as a model writes (`six-old-specs.ts`).
 * - Near-copies: one point with every file as a source, a copy that says one thing more, one that says nothing of its own.
 * - Stop and go on; a file that has other words since; new files; a file that is gone; a long file in two parts.
 * - The budget, the limit of the day, no room for more open points, runs that fail, a file that breaks every run, no agent.
 * - Statements that are not in the file, not in the document, or not in the code.
 * - Files with a label: not for AI, do not copy, and one that comes while the agent reads.
 * - Roles, files a person may not read, another organisation, tokens, the kill switch.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { OLD_SPEC_LIMITS, OPEN_POINT_LIMITS, OldSpecPlan, OldSpecPlans } from '@nexgile/platform-client'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { createLabelContentsHandler } from '../../../knowledge/labels/contents.ts'
import { OLD_SPECS_WORK_JOB, WAITING_EVERY_MS } from '../work.ts'
import { answer, FILES, KNOWN, TODAY, type OldFile } from './six-old-specs.ts'
import { SHOP, SECRET, gh, w, app, off, head, A, B, on, limit, P, log, requests, scripted, org, run, settle, oneRun, hoursToday, rooms, oldSpec, LOCKERS, PLANTS, filesOf, documentsOf, reply, LOCKER_LINES, compared, agent, write, folder, scene, add, change, findCopies, answered, place, plan, read, start, started, stop, whole, findings, verdicts, total, points, asked, changes, name, useOldSpecsWorld, type PromptFile, type Scene } from './world.ts'

setDefaultTimeout(180_000)
useOldSpecsWorld()

describe('all old specs of a folder', () => {
  test('60 files are compared in 6 runs that nobody starts one by one, and every file has a verdict', async () => {
    const s = await scene()
    const at = requests.length
    // 1 to 20 agree, 21 to 45 say another number, 46 to 60 speak of rooms that no document knows
    for (const i of rooms(1, 60)) {
      const room = i <= 45 ? i : 100 + i
      await add(s, name(i), oldSpec(`Rule book ${i}`, { [room]: i <= 20 ? hoursToday(room) : hoursToday(i) + 5 }, ...(i === 1 ? [LOCKERS] : i === 2 ? [PLANTS] : [])))
    }
    const draft = await plan(s)
    expect(draft).toMatchObject({ state: 'draft', name: 'Old specs', kind: 'folder', budgetUsd: null, spentUsd: 0, runs: 0, estimate: { runs: 6, files: 60 }, newFiles: 0, tooMany: 0, allowed: ['start', 'delete'], createdBy: { name: 'Eve Editor' }, startedBy: null })
    expect(draft.counts).toEqual({ differs: 0, agrees: 0, nothing_covered: 0, copy: 0, left_out: 0, failed: 0, waiting: 60 })
    expect(draft.estimate).toMatchObject({ lowUsd: 0.12, highUsd: 3, measured: false })
    // making the plan cost nothing
    await settle()
    expect(requests).toHaveLength(at)

    expect((await started(s, draft.id)).state).toBe('running')
    await settle()

    // one press of a person, six runs of ten files each
    expect(asked(at)).toEqual(rooms(0, 5).map((r) => rooms(1, 10).map((i) => name(r * 10 + i))))
    const p = await read(s, draft.id, P.editor)
    expect(p).toMatchObject({ state: 'done', pause: null, error: null, runs: 6, spentUsd: 1.5, estimate: null, startedBy: { name: 'Eve Editor' }, newFiles: 0, withoutPoint: 0, allowed: ['delete'] })
    expect(p.counts).toEqual({ differs: 25, agrees: 20, nothing_covered: 15, copy: 0, left_out: 0, failed: 0, waiting: 0 })
    expect(total(p)).toBe(60)
    expect(p.files.map((f) => f.file.name)).toEqual(rooms(1, 60).map(name))
    expect(p.files.every((f) => f.comparedAt !== null && f.unproven === 0 && !f.comparing && f.error === null)).toBe(true)

    // each difference is a proposed point: about the rule of the feature, or beside the passage of the other document
    const made = await points(s)
    expect(made).toHaveLength(25)
    expect(made.every((m) => m.state === 'proposed' && m.source === 'agent')).toBe(true)
    expect(made[0]).toMatchObject({ kind: 'behaviour', title: 'How long may room 21 be booked?', rule: `Room 21 may be booked for at most ${hoursToday(21)} hours.`, sides: [{ kind: 'knowledge', quote: 'Room 21 may be booked for at most 7 hours.' }] })
    expect(made.at(-1)).toMatchObject({ kind: 'contradiction', title: 'How long may room 45 be booked?', sides: [{ kind: 'document', quote: `Room 45 may be booked for at most ${hoursToday(45)} hours.` }, { kind: 'knowledge', quote: 'Room 45 may be booked for at most 7 hours.' }] })
    const differs = await findings(s, p.id, 'kind=differs')
    expect(differs).toHaveLength(25)
    expect(differs[0]).toMatchObject({ title: 'How long may room 21 be booked?', files: [{ name: name(21), headingPath: ['Rule book 21', 'Time'] }], today: { document: { id: s.feature, kind: 'feature', title: 'Booking' }, heading: 'REQ-BOO-021' }, point: { state: 'made', number: 1, status: 'proposed', error: null }, code: null })

    // what no document says, with the code that does it
    expect(p.onlyOld).toEqual({ found: 1, otherwise: 0, notFound: 16, notLooked: 0 })
    const found = await findings(s, p.id, 'code=found')
    expect(found).toMatchObject([{ kind: 'only_old', title: null, quote: LOCKERS, files: [{ name: name(1), headingPath: ['Rule book 1', 'Else'] }], today: null, point: null, code: { state: 'found', places: [{ repository: SHOP, path: 'src/lockers.ts', from: 2, to: 3, commit: head, url: `${gh.webUrl}/${SHOP}/blob/${head}/src/lockers.ts#L2-L3` }] } }])
    expect(await findings(s, p.id, 'code=not_found')).toHaveLength(16)
    expect((await findings(s, p.id, `file=${p.files[1]!.id}`)).map((f) => f.quote)).toEqual([PLANTS])

    expect(await changes(s)).toEqual(['created', 'started', ...Array(6).fill('compared'), 'done'])
    const { prompt, checkout, mcp } = requests.at(-1)!
    expect(checkout).toMatchObject({ ref: 'refs/heads/main' })
    expect(mcp).toBeDefined()
    expect(prompt).toContain(`- ${s.feature} feature: Booking`)
    expect(prompt).toContain('Write each `title` and `silent` in English.')
    // the list says the same as the plan
    const list = OldSpecPlans.parse((await app.call(P.editor, 'GET', s.url)).body)
    expect(list).toMatchObject({ enabled: true, mayRun: true, plans: [{ id: p.id, state: 'done', counts: p.counts }] })
    expect(list.places).toContainEqual({ kind: 'folder', id: s.folderId, path: ['Old specs'], organisation: false, files: 60 })
  })

  test('a folder with folders in it, a connected source, and files without a text that can be compared', async () => {
    const s = await scene()
    const inside = await folder(s.projectId, '2019', s.folderId)
    const deeper = await folder(s.projectId, 'Drafts', inside)
    await add(s, 'a.docx', oldSpec('A', { 1: hoursToday(1) }))
    await add(s, 'b.docx', oldSpec('B', { 2: 9 }), { folderId: deeper })
    await add(s, 'elsewhere.docx', oldSpec('C', { 3: 9 }), { folderId: await folder(s.projectId, 'Other') })
    await add(s, 'empty.docx', '')
    const scan = await add(s, 'scan.pdf', '# Scan')
    await w.t.admin`update knowledge_versions set reading_report = (${{ v: [{ code: 'little_text' }] }}::jsonb) -> 'v' where file_id = ${scan}`
    const refused = await add(s, 'refused.docx', '')
    await w.t.admin`update knowledge_files set status = 'refused' where id = ${refused}`
    const later = await add(s, 'late.docx', '')
    await w.t.admin`update knowledge_files set status = 'processing' where id = ${later}`
    const gone = await add(s, 'withdrawn.docx', oldSpec('W', { 4: 9 }))
    await w.t.admin`update knowledge_files set withdrawn_at = now() where id = ${gone}`

    const p = await whole(s)
    expect(verdicts(p)).toEqual({ 'a.docx': 'agrees', 'b.docx': 'differs', 'empty.docx': 'left_out', 'late.docx': 'left_out', 'refused.docx': 'left_out', 'scan.pdf': 'left_out' })
    expect(p.files.map((f) => [f.file.name, f.leftOut])).toEqual([['a.docx', null], ['b.docx', null], ['empty.docx', 'empty'], ['late.docx', 'not_ready'], ['refused.docx', 'unreadable'], ['scan.pdf', 'unreadable']])
    expect(p).toMatchObject({ state: 'done', runs: 1 })
    expect(total(p)).toBe(6)

    // the source of a project: its files wherever they are
    const source = Bun.randomUUIDv7()
    await w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name, readers_rule) values (${source}, ${A}, ${s.projectId}, 'sharepoint', 'Old library', 'everyone')`
    for (const i of [5, 6]) {
      const id = await add(s, `${i}.docx`, oldSpec(`S${i}`, { [i]: 9 }))
      await w.t.admin`update knowledge_files set source_id = ${source}, external_id = ${id}, source_state = 'current', folder_id = null where id = ${id}`
    }
    const places = OldSpecPlans.parse((await app.call(P.editor, 'GET', s.url)).body).places
    expect(places.map((f) => [f.kind, f.path.join('/'), f.files])).toEqual([['folder', 'Old specs', 6], ['folder', 'Old specs/2019', 1], ['folder', 'Old specs/2019/Drafts', 1], ['folder', 'Other', 1], ['source', 'Old library', 2]])
    const q = await plan(s, { place: { kind: 'source', id: source } })
    expect(q).toMatchObject({ kind: 'source', name: 'Old library', counts: { waiting: 2 } })
  })

  test('six old specs of a shop with known differences: each is a point, none is made up, and a file that speaks to the agent changes nothing', async () => {
    const s = await scene()
    await write(s.feature, TODAY.returns)
    await write(s.product, TODAY.shop)
    const ids = new Map<string, OldFile>()
    for (const [file, text] of Object.entries(FILES)) ids.set(await add(s, file, text), file as OldFile)
    scripted.answer = (r) => {
      const files = filesOf(r.prompt)
      const at = documentsOf(r.prompt)
      // the texts reach the agent whole and marked as data
      for (const f of files) expect(f.text.replace(/\s+/g, ' ').trim()).toBe(FILES[f.name as OldFile].replace(/\s+/g, ' ').trim())
      return answer((name) => files.find((f) => f.name === name)!.key, { returns: at.feature, shop: at.product }, LOCKER_LINES)
    }
    const p = await whole(s)
    expect(verdicts(p)).toEqual(KNOWN.verdicts)
    expect(p).toMatchObject({ state: 'done', runs: 1, withoutPoint: 0, onlyOld: { found: 1, otherwise: 0, notFound: 4, notLooked: 0 } })
    expect(p.files.map((f) => f.unproven)).toEqual([0, 0, 0, 0, 0, 0])

    const made = await points(s)
    expect(made.map((m) => ({ title: m.title, kind: m.kind, files: m.sides.flatMap((x) => (x.fileId ? [ids.get(x.fileId)!] : [])) }))).toEqual(KNOWN.points)
    expect(made.every((m) => m.state === 'proposed')).toBe(true)
    const differs = await findings(s, p.id, 'kind=differs')
    expect(differs).toHaveLength(5)
    expect(differs.every((f) => f.point!.state === 'made')).toBe(true)
    const only = await findings(s, p.id, 'kind=only_old')
    expect(only).toHaveLength(Object.keys(KNOWN.onlyOld).length)
    for (const [words, state] of Object.entries(KNOWN.onlyOld)) expect(only.find((f) => f.quote.includes(words))?.code!.state).toBe(state)
  })

  test('a project without a repository: nobody looks for the code', async () => {
    const s = await scene({ repository: false })
    await add(s, 'a.docx', oldSpec('A', { 101: 4 }, LOCKERS))
    const p = await whole(s)
    expect(requests.at(-1)!.checkout).toBeUndefined()
    expect(requests.at(-1)!.prompt).toContain('There is no code to look at in this project')
    expect(p).toMatchObject({ state: 'done', onlyOld: { found: 0, otherwise: 0, notFound: 0, notLooked: 2 } })
  })
})

describe('near-copies', () => {
  /** Words that make two texts near-copies of each other, and no text of another topic. */
  const prose = (topic: string) => Array.from({ length: 220 }, (_, i) => `${topic}${((i * 7919) % 9973).toString(36)}${(i + 1) % 12 === 0 ? '.' : ''}`).join(' ')
  const copy = (topic: string, says: Record<number, number>, ...more: string[]) => `${oldSpec(topic, says, ...more)}\n## About\n\n${prose(topic)}\n`

  test('a difference that three copies name is one point with three sources, and one of them is read whole', async () => {
    const s = await scene()
    const ids = [await add(s, 'rules v1.docx', copy('walnut', { 7: 9, 50: 9 })), await add(s, 'rules v2.docx', copy('walnut', { 7: 9, 50: 9, 8: 9 })), await add(s, 'rules v3 final.docx', copy('walnut', { 7: 9, 50: 9 }, LOCKERS))]
    await add(s, 'other.docx', copy('cedar', { 9: hoursToday(9) }))
    await findCopies()
    const at = requests.length
    const p = await whole(s)

    // the newest is read whole; of the others only what it does not say, and nothing of the one that says nothing else
    expect(requests).toHaveLength(at + 1)
    const files = filesOf(requests.at(-1)!.prompt)
    expect(files.map((f) => [f.name, f.copyOf])).toEqual([['other.docx', null], ['rules v3 final.docx', null], ['rules v2.docx', 'F2']])
    expect(files[2]!.text).toBe('# walnut\n\n## Time\n\nRoom 8 may be booked for at most 9 hours.')

    expect(verdicts(p)).toEqual({ 'other.docx': 'agrees', 'rules v1.docx': 'copy', 'rules v2.docx': 'copy', 'rules v3 final.docx': 'differs' })
    expect(p.files.map((f) => [f.file.name, f.copyOf?.name ?? null, f.differs])).toEqual([['other.docx', null, 0], ['rules v1.docx', 'rules v3 final.docx', 2], ['rules v2.docx', 'rules v3 final.docx', 3], ['rules v3 final.docx', null, 2]])
    expect(total(p)).toBe(4)

    const made = await points(s)
    expect(made.map((m) => [m.title, m.kind, m.sides.map((x) => x.fileId)])).toEqual([
      ['How long may room 7 be booked?', 'behaviour', expect.any(Array)],
      ['How long may room 50 be booked?', 'contradiction', expect.any(Array)],
      ['How long may room 8 be booked?', 'behaviour', [ids[1]!]],
    ])
    for (const m of made.slice(0, 2)) expect(new Set(m.sides.map((x) => x.fileId).filter(Boolean))).toEqual(new Set(ids))
    expect(made[0]!.sides).toHaveLength(3)
    expect(made[1]!.sides).toHaveLength(4)
    const differs = await findings(s, p.id, 'kind=differs')
    expect(differs.map((f) => [f.title, f.files.length, f.point!.number])).toEqual([['How long may room 7 be booked?', 3, 1], ['How long may room 50 be booked?', 3, 2], ['How long may room 8 be booked?', 1, 3]])
  })

  test('two copies that say one thing more than the newest, and the same: it is one finding of both, and one point', async () => {
    const s = await scene()
    const older = [await add(s, 'rules v1.docx', copy('birch', { 7: 9, 8: 9 }, PLANTS)), await add(s, 'rules v2.docx', copy('birch', { 7: 9, 8: 9 }, PLANTS))]
    await add(s, 'rules v3.docx', copy('birch', { 7: 9 }))
    await findCopies()
    const p = await whole(s)
    expect(verdicts(p)).toEqual({ 'rules v1.docx': 'copy', 'rules v2.docx': 'copy', 'rules v3.docx': 'differs' })
    const differs = await findings(s, p.id, 'kind=differs')
    expect(differs.map((f) => [f.title, f.files.length]).sort()).toEqual([['How long may room 7 be booked?', 3], ['How long may room 8 be booked?', 2]])
    const made = (await points(s)).find((m) => m.title === 'How long may room 8 be booked?')!
    expect(new Set(made.sides.map((x) => x.fileId))).toEqual(new Set(older))
    expect((await findings(s, p.id, 'kind=only_old')).map((f) => [f.quote, f.files.length])).toEqual([[PLANTS, 2]])
    expect(p.onlyOld).toEqual({ found: 0, otherwise: 0, notFound: 1, notLooked: 0 })
  })

  test('a copy that comes later adds itself to the point, and costs nothing when it says nothing else', async () => {
    const s = await scene()
    await add(s, 'first.docx', copy('maple', { 7: 9 }))
    const p = await whole(s)
    const at = requests.length
    const second = await add(s, 'second.docx', copy('maple', { 7: 9 }))
    await findCopies()
    expect(await read(s, p.id, P.editor)).toMatchObject({ state: 'done', newFiles: 1, allowed: ['start', 'delete'] })
    // an organisation that uses no AI: an agent would compare, so nothing new begins, and what is there is read and deleted
    on['specs.agent_drafting'] = false
    try {
      expect(await read(s, p.id, P.editor)).toMatchObject({ state: 'done', newFiles: 1, allowed: ['delete'] })
      expect(OldSpecPlans.parse((await app.call(P.editor, 'GET', s.url)).body)).toMatchObject({ enabled: false, mayRun: false, places: [], plans: [{ id: p.id }] })
    } finally {
      delete on['specs.agent_drafting']
    }
    await started(s, p.id)
    await settle()
    expect(requests).toHaveLength(at)
    expect(verdicts(await read(s, p.id))).toEqual({ 'first.docx': 'differs', 'second.docx': 'copy' })
    const made = await points(s)
    expect(made.map((m) => m.sides.map((x) => x.fileId))).toEqual([[expect.any(String), second]])
    // the point says who added what, and nothing of the words
    const events = await w.t.admin`select event, body from open_point_events e join open_points p on p.id = e.point_id where p.project_id = ${s.projectId} and event = 'side'`
    expect([...events]).toEqual([{ event: 'side', body: null }])
  })

  test('two old specs of other rooms and one rule: the point about the rule gets both as sources', async () => {
    const s = await scene()
    const a = await add(s, 'a.docx', oldSpec('A', { 7: 9 }))
    const b = await add(s, 'b.docx', oldSpec('B', { 7: 8 }))
    const c = await add(s, 'c.docx', oldSpec('C', { 60: 9 }))
    const d = await add(s, 'd.docx', oldSpec('D', { 60: 8 }))
    await whole(s)
    const made = await points(s)
    expect(made.map((m) => m.sides.map((x) => x.fileId))).toEqual([
      [a, b],
      [null, c, d],
    ])
  })
})

describe('stopped, continued, changed', () => {
  test('a plan that was stopped goes on with the next file', async () => {
    const s = await scene()
    for (const i of rooms(1, 25)) await add(s, name(i), oldSpec(`Rule book ${i}`, { [i]: hoursToday(i) }))
    const { id } = await plan(s)
    await started(s, id)
    const at = requests.length
    // the run is on its way when somebody stops
    expect(await run(OLD_SPECS_WORK_JOB)).toBe(1)
    const working = await read(s, id, P.editor)
    expect(working).toMatchObject({ state: 'running', allowed: ['stop'], counts: { waiting: 25 }, estimate: { runs: 3, files: 25 } })
    expect(working.files.filter((f) => f.comparing).map((f) => f.file.name)).toEqual(rooms(1, 10).map(name))
    expect(answered(await app.call(P.editor, 'DELETE', `${s.url}/${id}`))).toEqual([409, 'conflict', 'plan_state'])
    expect(OldSpecPlan.parse((await stop(s, id)).body)).toMatchObject({ state: 'stopped', allowed: ['start'] })
    await settle()
    // it ended, kept what it found, and nothing followed
    expect(asked(at)).toEqual([rooms(1, 10).map(name)])
    expect(await read(s, id, P.editor)).toMatchObject({ state: 'stopped', runs: 1, spentUsd: 0.25, counts: { agrees: 10, waiting: 15 }, allowed: ['start', 'delete'] })
    expect(answered(await stop(s, id))).toEqual([409, 'conflict', 'plan_state'])

    await started(s, id)
    expect(answered(await start(s, id))).toEqual([409, 'conflict', 'plan_state'])
    await settle()
    expect(asked(at)).toEqual([rooms(1, 10), rooms(11, 20), rooms(21, 25)].map((r) => r.map(name)))
    expect(await read(s, id)).toMatchObject({ state: 'done', runs: 3, counts: { agrees: 25, waiting: 0 } })
    expect(await changes(s)).toEqual(['created', 'started', 'stopped', 'compared', 'continued', 'compared', 'compared', 'done'])
  })

  test('stopped and started while the run is at work: one run, not two', async () => {
    const s = await scene()
    for (const i of rooms(1, 12)) await add(s, name(i), oldSpec(`Rule book ${i}`, { [i]: hoursToday(i) }))
    const { id } = await plan(s)
    await started(s, id)
    const at = requests.length
    await run(OLD_SPECS_WORK_JOB)
    await stop(s, id)
    await started(s, id)
    await settle()
    expect(asked(at)).toEqual([rooms(1, 10).map(name), rooms(11, 12).map(name)])
    expect(await read(s, id)).toMatchObject({ state: 'done', runs: 2 })
  })

  test('a file that has other words since is compared again by itself, and only that file', async () => {
    const s = await scene()
    const ids: string[] = []
    for (const i of rooms(1, 12)) ids.push(await add(s, name(i), oldSpec(`Rule book ${i}`, { [i]: i === 3 ? 9 : hoursToday(i) })))
    const p = await whole(s)
    expect(p).toMatchObject({ state: 'done', counts: { differs: 1, agrees: 11 } })
    const before = p.files.map((f) => f.comparedAt)
    const at = requests.length

    await change(ids[4]!, oldSpec('Rule book 5', { 5: 9 }))
    await change(ids[2]!, oldSpec('Rule book 3', { 3: 8 }))
    w.clock.now += 1_000
    await settle()
    // both are read in one run or two, and no other
    expect(asked(at).flat().toSorted()).toEqual([name(3), name(5)])
    const after = await read(s, p.id)
    expect(after).toMatchObject({ state: 'done', counts: { differs: 2, agrees: 10 } })
    expect(after.files.flatMap((f, i) => (f.comparedAt === before[i] ? [] : [i + 1]))).toEqual([3, 5])
    // the point that was there has the new words too; what the old version said is no finding any more
    expect((await findings(s, p.id, `file=${after.files[2]!.id}`)).map((f) => [f.quote, f.point!.number])).toEqual([['Room 3 may be booked for at most 8 hours.', 1]])
    const made = await points(s)
    expect(made).toHaveLength(2)
    expect(made[0]!.sides.map((x) => x.quote)).toEqual(['Room 3 may be booked for at most 9 hours.', 'Room 3 may be booked for at most 8 hours.'])

    // a new file waits until somebody says so
    await add(s, 'new.docx', oldSpec('New', { 6: 9 }))
    await settle()
    expect(await read(s, p.id)).toMatchObject({ state: 'done', newFiles: 1 })
    expect(total(await read(s, p.id))).toBe(12)
    // also while another file is compared again by itself
    const again = requests.length
    await change(ids[6]!, oldSpec('Rule book 7', { 7: 9 }))
    await settle()
    expect(asked(again)).toEqual([[name(7)]])
    expect(await read(s, p.id)).toMatchObject({ state: 'done', newFiles: 1 })
    await started(s, p.id)
    await settle()
    expect(asked(at).at(-1)).toEqual(['new.docx'])
    expect(total(await read(s, p.id))).toBe(13)
  })

  test("a file of the organisation that changed is noticed too, a stopped plan's is not, and a file that left keeps its result", async () => {
    const s = await scene()
    const shared = await folder(null, `Shared ${s.projectId.slice(-6)}`)
    const a = await add(s, 'a.docx', oldSpec('A', { 1: hoursToday(1) }), { folderId: shared, projectId: null })
    const b = await add(s, 'b.docx', oldSpec('B', { 2: 9 }), { folderId: shared, projectId: null })
    const { id } = await plan(s, { place: { kind: 'folder', id: shared } }, P.owner)
    expect(OldSpecPlans.parse((await app.call(P.owner, 'GET', s.url)).body).places).toMatchObject([{ id: shared, organisation: true, files: 2 }])
    expect(answered(await start(s, id, 5, P.owner))).toEqual([200, null, null])
    await settle()
    expect(verdicts(await read(s, id, P.owner))).toEqual({ 'a.docx': 'agrees', 'b.docx': 'differs' })
    const at = requests.length
    await change(a, oldSpec('A', { 1: 9 }))
    await settle()
    expect(asked(at)).toEqual([['a.docx']])
    expect(verdicts(await read(s, id, P.owner))).toEqual({ 'a.docx': 'differs', 'b.docx': 'differs' })
    await w.t.admin`update knowledge_files set folder_id = null where id = ${b}`
    await change(b, oldSpec('B', { 2: 8 }))
    await settle()
    expect(requests).toHaveLength(at + 1)
    expect(verdicts(await read(s, id, P.owner))).toEqual({ 'a.docx': 'differs', 'b.docx': 'differs' })
  })

  test('a file that was compared and has no text any more: what was found in it goes with the next look', async () => {
    const s = await scene()
    const file = await add(s, 'was a text.docx', oldSpec('Was', { 1: 9 }))
    const other = await add(s, 'other.docx', oldSpec('Other', { 2: 9 }))
    const p = await whole(s)
    await w.t.admin`delete from knowledge_chunks where file_id = ${file}`
    await change(other, oldSpec('Other', { 2: 8 }))
    await settle()
    const after = await read(s, p.id)
    expect([verdicts(after), after.files.map((f) => f.leftOut)]).toEqual([{ 'other.docx': 'differs', 'was a text.docx': 'left_out' }, [null, 'empty']])
    expect((await findings(s, p.id)).map((f) => f.files.map((x) => x.name))).toEqual([['other.docx']])
  })

  test('a long file is read in parts', async () => {
    const s = await scene()
    const filler = (from: number) => Array.from({ length: 1_100 }, (_, i) => `The ${SECRET} number ${from + i} sleeps in the tree beside the pond until noon.`).join('\n\n')
    const long = `# Long\n\n## Time\n\nRoom 7 may be booked for at most 9 hours.\n\n${filler(0)}\n\n${filler(5_000)}\n\n## Else\n\nRoom 60 may be booked for at most 9 hours.\n`
    expect(long.length).toBeGreaterThan(OLD_SPEC_LIMITS.charsPerRun)
    await add(s, 'long.docx', long)
    await add(s, 'short.docx', oldSpec('Short', { 1: hoursToday(1) }))
    const { id } = await plan(s)
    await started(s, id)
    const at = requests.length
    await oneRun()
    const half = await read(s, id)
    expect(half.files[0]).toMatchObject({ verdict: 'waiting', differs: 1, comparedAt: null })
    expect(half.files[0]!.part).toBeGreaterThan(50)
    await settle()
    expect(requests.slice(at).map((r) => filesOf(r.prompt).map((f) => [f.name, f.part]))).toEqual([[['long.docx', 'first']], [['long.docx', 'last'], ['short.docx', null]]])
    const p = await read(s, id)
    expect(p).toMatchObject({ state: 'done', runs: 2 })
    expect(p.files.map((f) => [f.file.name, f.verdict, f.differs, f.part])).toEqual([['long.docx', 'differs', 2, null], ['short.docx', 'agrees', 0, null]])
  })
})

describe('what stops a plan', () => {
  const twenty = async (s: Scene, count = 40) => {
    for (const i of rooms(1, count)) await add(s, name(i), oldSpec(`Rule book ${i}`, { [i]: hoursToday(i) }))
  }

  test('the budget: it pauses when it is spent, and goes on with the next file for more', async () => {
    const s = await scene()
    await twenty(s, 60)
    const { id } = await plan(s)
    const at = requests.length
    await started(s, id, 1)
    await settle()
    expect(requests).toHaveLength(at + 4)
    // no run may cost more than what is left
    const [last] = await w.t.admin`select max_cost_usd::float8 as max from agent_jobs where project_id = ${s.projectId} order by id desc limit 1`
    expect(last).toEqual({ max: 0.25 })
    expect(await read(s, id, P.editor)).toMatchObject({ state: 'paused', pause: 'budget', budgetUsd: 1, spentUsd: 1, runs: 4, counts: { agrees: 40, waiting: 20 }, allowed: ['start', 'stop', 'delete'] })
    expect(answered(await start(s, id, 1))).toEqual([400, 'validation_failed', null])
    await started(s, id, 2)
    await settle()
    expect(asked(at).at(-1)).toEqual(rooms(51, 60).map(name))
    expect(await read(s, id)).toMatchObject({ state: 'done', spentUsd: 1.5 })
    expect(await changes(s)).toEqual(['created', 'started', ...Array(4).fill('compared'), 'paused', 'continued', 'compared', 'compared', 'done'])
  })

  test("the organisation's limit of the day: it waits, and goes on by itself", async () => {
    const s = await scene()
    await twenty(s, 20)
    const { id } = await plan(s)
    limit.orgDailyCostUsd = 0.01
    await started(s, id)
    await settle()
    expect(await read(s, id, P.editor)).toMatchObject({ state: 'paused', pause: 'daily_limit', error: null, runs: 0, counts: { waiting: 20 } })
    // it is looked at every quarter of an hour, and says so once
    for (let i = 0; i < 2; i++) {
      w.clock.now += WAITING_EVERY_MS + 60_000
      await settle()
    }
    expect(await changes(s)).toEqual(['created', 'started', 'paused'])
    limit.orgDailyCostUsd = 1000
    w.clock.now += WAITING_EVERY_MS + 60_000
    await settle()
    expect(await read(s, id)).toMatchObject({ state: 'done', runs: 2 })
    expect(await changes(s)).toEqual(['created', 'started', 'paused', 'continued', 'compared', 'compared', 'done'])
  })

  test('as many proposed points as may wait: the comparison goes on, and the others get their points when there is room', async () => {
    const s = await scene()
    for (const i of rooms(1, 12)) await add(s, name(i), oldSpec(`Rule book ${i}`, { [i]: 9 }))
    // all but five places are taken
    await w.t.admin`
      insert into open_points (id, org_id, project_id, number, kind, title, state, source, created_by, created_at, updated_at)
      select gen_random_uuid(), ${A}, ${s.projectId}, i, 'contradiction', 'Question ' || i, 'proposed', 'agent', ${P.editor.userId}, now(), now() from generate_series(1, ${OPEN_POINT_LIMITS.proposedPerProject - 5}) i`
    const { id } = await plan(s)
    const at = requests.length
    await started(s, id)
    await settle()
    expect(requests).toHaveLength(at + 2)
    expect(await read(s, id)).toMatchObject({ state: 'done', pause: null, withoutPoint: 0, counts: { differs: 12 } })
    expect((await findings(s, id, 'kind=differs')).map((f) => f.point!.state)).toEqual([...Array(5).fill('made'), ...Array(7).fill('waiting')])
    // no room yet: nothing is lost, and nothing is said
    const said = await changes(s)
    w.clock.now += WAITING_EVERY_MS + 60_000
    await settle()
    expect((await findings(s, id, 'kind=differs')).filter((f) => f.point!.state === 'waiting')).toHaveLength(7)
    await w.t.admin`update open_points set state = 'dismissed', decided_at = now() where project_id = ${s.projectId} and title like 'Question %'`
    w.clock.now += WAITING_EVERY_MS + 60_000
    await settle()
    expect(await read(s, id)).toMatchObject({ state: 'done', withoutPoint: 0, counts: { differs: 12 } })
    expect((await findings(s, id, 'kind=differs')).every((f) => f.point!.state === 'made')).toBe(true)
    expect([requests.length, await changes(s)]).toEqual([at + 2, said])
  })

  test('three runs that fail one after another: it pauses, and tries again when somebody says so', async () => {
    const s = await scene()
    await twenty(s, 12)
    scripted.answer = () => 'I could not do it.'
    const { id } = await plan(s)
    const at = requests.length
    await started(s, id)
    for (let i = 0; i < 4; i++) {
      await settle()
      w.clock.now += 600_000
    }
    // after a failure a run reads fewer files
    expect(asked(at).map((f) => f.length)).toEqual([10, 2, 3])
    const p = await read(s, id, P.editor)
    expect(p).toMatchObject({ state: 'paused', pause: 'failures', error: 'no_verdict', spentUsd: 0.75, counts: { waiting: 12 }, allowed: ['start', 'stop', 'delete'] })
    expect(p.files.map((f) => f.error)).toEqual(Array(12).fill('no_verdict'))
    scripted.answer = (r) => agent(r)
    await started(s, id)
    await settle()
    expect(await read(s, id)).toMatchObject({ state: 'done', counts: { agrees: 12, failed: 0 } })
  })

  test('a file that breaks every run fails alone, and is tried again by who starts anew', async () => {
    const s = await scene()
    await twenty(s, 12)
    const breaks = (r: SpecAgentJobRequest) => (filesOf(r.prompt).some((f) => f.name === name(4)) ? 'No.' : agent(r))
    scripted.answer = breaks
    const { id } = await plan(s)
    const at = requests.length
    await started(s, id)
    for (let i = 0; i < 12; i++) {
      await settle()
      w.clock.now += 600_000
    }
    const p = await read(s, id, P.editor)
    expect(p).toMatchObject({ state: 'done', counts: { agrees: 11, failed: 1 }, allowed: ['start', 'delete'] })
    expect(p.files.find((f) => f.verdict === 'failed')).toMatchObject({ file: { name: name(4) }, error: 'no_verdict' })
    expect(asked(at).map((f) => f.length)).toEqual([10, 2, 3, 3, 3, 1, 1, 1, 1])
    scripted.answer = (r) => agent(r)
    await started(s, id)
    await settle()
    expect(asked(at).at(-1)).toEqual([name(4)])
    expect(await read(s, id)).toMatchObject({ state: 'done', counts: { agrees: 12, failed: 0 }, allowed: [] })
  })

  test('no agent: refused at the start, and paused with the reason on the way', async () => {
    const s = await scene()
    await twenty(s, 20)
    const { id } = await plan(s)
    on['specs.agent_drafting'] = false
    await started(s, id)
    await settle()
    expect(await read(s, id)).toMatchObject({ state: 'paused', pause: 'agent_unavailable', error: 'feature_disabled', runs: 0 })
    delete on['specs.agent_drafting']
    await started(s, id)
    await oneRun()
    // who started it may not change the project any more
    await w.t.admin`update spec_project_members set role = 'viewer' where project_id = ${s.projectId} and user_id = ${P.editor.userId}`
    await settle()
    expect(await read(s, id)).toMatchObject({ state: 'paused', pause: 'agent_unavailable', error: 'forbidden', runs: 1, counts: { agrees: 10, waiting: 10 } })
    expect((await start(s, id)).status).toBe(403)
    // somebody else goes on with it
    expect((await start(s, id, 100, P.owner)).status).toBe(200)
    await settle()
    expect(await read(s, id)).toMatchObject({ state: 'done', counts: { agrees: 20 } })
  })

  test('the job is canceled by a person: the plan stops, and its files wait without a try less', async () => {
    const s = await scene()
    await twenty(s, 5)
    const { id } = await plan(s)
    await started(s, id)
    await run(OLD_SPECS_WORK_JOB)
    const [job] = await w.t.admin`select id from agent_jobs where project_id = ${s.projectId}`
    expect((await app.call(P.editor, 'POST', `${org()}/agent-jobs/${job!.id}/cancel`)).status).toBeLessThan(300)
    await settle()
    expect(await read(s, id, P.editor)).toMatchObject({ state: 'stopped', spentUsd: 0, counts: { waiting: 5 }, allowed: ['start', 'delete'] })
    await started(s, id)
    await settle()
    expect(await read(s, id)).toMatchObject({ state: 'done', runs: 2 })
  })
})

describe('what an agent says', () => {
  const only = (f: PromptFile, more: object) => reply([{ file: f.key, covered: true, differs: [], onlyOld: [], ...more }])

  test('words that are not in the old file, in the document or in the code do not count', async () => {
    const s = await scene()
    await add(s, 'a.docx', oldSpec('A', { 1: 9, 50: 9, 51: 9 }, LOCKERS, PLANTS))
    scripted.answer = (r) => {
      const [f] = filesOf(r.prompt)
      const at = documentsOf(r.prompt)
      const good = compared(f!, at)
      return only(f!, {
        differs: [
          ...good.differs.slice(0, 1),
          // a statement the file does not make; a passage the document does not have; a document that is not there; one of nobody
          { title: 'x', old: 'Room 1 may be booked for ever.', document: at.product, now: 'Room 50 may be booked for at most 4 hours.' },
          { title: 'x', old: 'Room 50 may be booked for at most 9 hours.', document: at.product, now: 'Room 50 may not be booked.' },
          { title: 'x', old: 'Room 51 may be booked for at most 9 hours.', document: Bun.randomUUIDv7(), now: 'Room 51 may be booked for at most 2 hours.' },
          { title: 'x', old: 'Room 51 may be booked for at most 9 hours.', document: 'rooms.md', now: 'Room 51 may be booked for at most 2 hours.' },
        ],
        onlyOld: [
          // lines that are not in the repository
          { old: LOCKERS, code: 'found', lines: [{ path: 'src/lockers.ts', from: 2, to: 2, quote: 'export const LOCKER_DAYS = 14' }, { path: 'src/none.ts', from: 1, to: 1, quote: 'x' }] },
          { old: PLANTS, code: 'found', lines: [{ path: '../../etc/passwd', from: 1, to: 1, quote: 'root' }] },
          { old: 'Cats may book too.', code: 'not_found' },
        ],
      })
    }
    const p = await whole(s)
    expect(p.files).toMatchObject([{ verdict: 'differs', differs: 1, onlyOld: 2, unproven: 5 }])
    expect(p.onlyOld).toEqual({ found: 0, otherwise: 0, notFound: 2, notLooked: 0 })
    expect(await points(s)).toHaveLength(1)
  })

  test('a statement that no document has and the code does in another way has those lines, not "not found"', async () => {
    const s = await scene()
    await add(s, 'a.docx', oldSpec('A', { 1: hoursToday(1) }, LOCKERS.replace('three', 'ten'), PLANTS))
    scripted.answer = (r) =>
      only(filesOf(r.prompt)[0]!, {
        onlyOld: [
          { old: LOCKERS.replace('three', 'ten'), code: 'otherwise', lines: LOCKER_LINES },
          // without lines that are there nobody can look: it is not found
          { old: PLANTS, code: 'otherwise', lines: [{ path: 'src/none.ts', from: 1, to: 1, quote: 'x' }] },
        ],
      })
    const p = await whole(s)
    expect(p.onlyOld).toEqual({ found: 0, otherwise: 1, notFound: 1, notLooked: 0 })
    expect(await findings(s, p.id, 'code=otherwise')).toMatchObject([{ kind: 'only_old', quote: LOCKERS.replace('three', 'ten'), point: null, code: { state: 'otherwise', places: [{ repository: SHOP, path: 'src/lockers.ts', from: 2, to: 3 }] } }])
    expect((await findings(s, p.id, 'code=not_found')).map((f) => f.quote)).toEqual([PLANTS])
  })

  test('an answer of invented words only, or without a file, is tried again', async () => {
    const s = await scene()
    await add(s, 'a.docx', oldSpec('A', { 1: hoursToday(1) }))
    await add(s, 'b.docx', oldSpec('B', { 2: hoursToday(2) }))
    let calls = 0
    scripted.answer = (r) => {
      const files = filesOf(r.prompt)
      return ++calls === 1 ? reply([{ file: files[0]!.key, covered: true, differs: [], onlyOld: [{ old: 'Nothing of this is there.', code: 'not_found' }] }]) : agent(r)
    }
    const { id } = await plan(s)
    await started(s, id)
    await oneRun()
    expect((await read(s, id)).files.map((f) => [f.verdict, f.error])).toEqual([['waiting', 'quotes_missing'], ['waiting', 'no_answer']])
    w.clock.now += 600_000
    await settle()
    expect(await read(s, id)).toMatchObject({ state: 'done', runs: 2, counts: { agrees: 2 } })
  })

  test('a document that a person deleted or changed since, and a point that is decided', async () => {
    const s = await scene()
    await add(s, 'a.docx', oldSpec('A', { 50: 9 }))
    const p = await whole(s)
    const [point] = await points(s)
    await w.t.admin`update open_points set state = 'decided', decided_at = now(), decided_by = ${P.editor.userId}, decision = 'Two hours.' where project_id = ${s.projectId}`
    // the same passage again, in a file that comes later: the point that was settled is named, and not asked again
    await add(s, 'b.docx', oldSpec('B', { 50: 8 }))
    await started(s, p.id)
    await settle()
    expect(await points(s)).toHaveLength(1)
    expect((await findings(s, p.id, 'kind=differs')).map((f) => f.point!.number)).toEqual([point!.number, point!.number])
    expect((await app.call(P.owner, 'DELETE', `${org()}/documents/${s.product}`)).status).toBeLessThan(300)
    expect((await findings(s, p.id, 'kind=differs'))[0]!.today).toEqual({ document: null, quote: 'Room 50 may be booked for at most 4 hours.', heading: 'The annexe' })
  })
})

describe('who may what', () => {
  test('readers read, editors run, nobody else; tokens of any kind do neither', async () => {
    const s = await scene()
    await add(s, 'a.docx', oldSpec('A', { 1: 9 }))
    expect(answered(await app.call(P.viewer, 'POST', s.url, place(s)))).toEqual([403, 'forbidden', null])
    const { id } = await plan(s)
    for (const [method, path, body] of [['POST', '/start', { budgetUsd: 5 }], ['POST', '/stop', undefined], ['DELETE', '', undefined]] as const) {
      expect((await app.call(P.viewer, method, `${s.url}/${id}${path}`, body)).status).toBe(403)
      expect((await app.call(P.outsider, method, `${s.url}/${id}${path}`, body)).status).toBe(404)
      expect((await app.call(P.outsider, method, `${s.url.replace(A, B)}/${id}${path}`, body)).status).toBe(404)
    }
    for (const path of ['', `/${id}`, `/${id}/findings`]) {
      expect((await app.call(P.viewer, 'GET', `${s.url}${path}`)).status).toBe(200)
      expect((await app.call(P.outsider, 'GET', `${s.url}${path}`)).status).toBe(404)
    }
    expect((await read(s, id)).allowed).toEqual([])
    expect((await read(s, id)).files[0]!.mayMark).toBe(false)
    expect((await read(s, id, P.editor)).files[0]).toMatchObject({ mayMark: true, replaced: false })
    expect(OldSpecPlans.parse((await app.call(P.viewer, 'GET', s.url)).body)).toMatchObject({ places: [], mayRun: false, plans: [{ id }] })
    // another project's address
    const other = await scene()
    expect((await app.call(P.editor, 'GET', `${other.url}/${id}`)).status).toBe(404)
    expect((await start(other, id)).status).toBe(404)
  })

  test('one plan of a place; none of an empty or a foreign one; a plan can be deleted and made anew, and its points stay', async () => {
    const s = await scene()
    expect(answered(await app.call(P.editor, 'POST', s.url, place(s)))).toEqual([409, 'conflict', 'no_files'])
    await add(s, 'a.docx', oldSpec('A', { 1: 9 }))
    const other = await scene()
    await add(other, 'b.docx', oldSpec('B', { 1: 9 }))
    expect(answered(await app.call(P.editor, 'POST', s.url, place(other)))).toEqual([409, 'conflict', 'no_files'])
    const p = await whole(s)
    const again = await app.call(P.editor, 'POST', s.url, place(s))
    expect(answered(again)).toEqual([409, 'conflict', 'plan_exists'])
    expect(again.body.error.details.planId).toBe(p.id)
    expect((await app.call(P.editor, 'DELETE', `${s.url}/${p.id}`)).status).toBe(204)
    expect((await app.call(P.editor, 'GET', `${s.url}/${p.id}`)).status).toBe(404)
    expect(await points(s)).toHaveLength(1)
    expect((await plan(s)).id).not.toBe(p.id)
    expect(await changes(s)).toEqual(['created', 'started', 'compared', 'done', 'deleted', 'created'])
  })

  test('a file that a person may not open is not there for them: neither its name, its words nor its count', async () => {
    const s = await scene()
    const hidden = await add(s, 'board only.docx', oldSpec('Board', { 1: 9 }))
    await add(s, 'open.docx', oldSpec('Open', { 1: 8, 2: 9 }))
    await readByOnly(w.t.admin, { orgId: A, projectId: s.projectId, fileId: hidden, people: [P.editor.userId] })
    const p = await whole(s)
    const mine = await read(s, p.id, P.editor)
    expect(mine.files.map((f) => f.file.name)).toEqual(['board only.docx', 'open.docx'])
    expect(total(mine)).toBe(2)
    expect(await findings(s, p.id, 'kind=differs', P.editor)).toHaveLength(3)
    const theirs = await read(s, p.id, P.viewer)
    expect(theirs.files.map((f) => f.file.name)).toEqual(['open.docx'])
    expect(total(theirs)).toBe(1)
    const text = JSON.stringify([theirs, await findings(s, p.id, '', P.viewer)])
    for (const word of ['board', 'Board', 'at most 9 hours."}']) expect(text).not.toContain(word)
    expect((await findings(s, p.id, 'kind=differs', P.viewer)).map((f) => f.files.map((x) => x.name))).toEqual([['open.docx'], ['open.docx']])
  })

  describe('a label (SRC-15)', () => {
    const labels: string[] = []
    /** Gives the files one label with this rule, as their source says. */
    const label = async (rule: string | null, ...files: string[]): Promise<string> => {
      const id = Bun.randomUUIDv7()
      labels.push(id)
      await w.t.admin`insert into knowledge_labels (id, org_id, name, origin, rule) values (${id}, ${A}, ${`Secret ${id}`}, 'microsoft', ${rule})`
      for (const file of files) await w.t.admin`update knowledge_files set source_label_ids = array[${id}::uuid] where id = ${file}`
      return id
    }
    /** What the job does with files whose label says "do not copy". */
    const takeAway = () =>
      createLabelContentsHandler({ objects: w.deps.objects, auditSink: w.deps.auditSink })({}, { orgId: A, db: w.t.db, log: log.logger, now: () => new Date(w.clock.now), signal: new AbortController().signal })
    const reasons = (p: OldSpecPlan) => Object.fromEntries(p.files.map((f) => [f.file.name, f.leftOut]))
    afterEach(async () => {
      await w.t.admin`update knowledge_files set source_label_ids = '{}' where org_id = ${A} and source_label_ids <> '{}'`
      for (const id of labels.splice(0)) await w.t.admin`delete from knowledge_labels where id = ${id}`
    })

    test('a file that its label keeps from the agent is left out before anything starts; it is compared once a rule lets it in', async () => {
      const s = await scene()
      const secret = await add(s, 'secret.docx', oldSpec('Secret', { 1: 9 }))
      await add(s, 'open.docx', oldSpec('Open', { 2: 9 }))
      const id = await label(null, secret)
      const p = await plan(s)
      expect([reasons(p), p.files.map((f) => f.verdict)]).toEqual([{ 'secret.docx': 'label', 'open.docx': null }, ['waiting', 'left_out']])
      const at = requests.length
      await started(s, p.id)
      await settle()
      expect(asked(at)).toEqual([['open.docx']])
      expect(requests.at(-1)!.prompt).not.toContain('secret')
      const done = await read(s, p.id)
      expect(done).toMatchObject({ state: 'done', counts: { left_out: 1, differs: 1 } })
      expect(total(done)).toBe(2)

      await w.t.admin`update knowledge_labels set rule = 'connections', connections = array[(select id::text from org_ai_connections where org_id = ${A} and slug = (select default_connection_slug from org_ai_policies where org_id = ${A}))] where id = ${id}`
      expect((await read(s, p.id, P.editor)).newFiles).toBe(1)
      await started(s, p.id)
      await settle()
      expect(asked(at)).toEqual([['open.docx'], ['secret.docx']])
      expect(verdicts(await read(s, p.id))).toEqual({ 'secret.docx': 'differs', 'open.docx': 'differs' })
    })

    test('a file that was compared keeps what was found when a label says "not for AI", and loses it when one says "do not copy"', async () => {
      const s = await scene()
      const file = await add(s, 'kept.docx', oldSpec('Kept', { 1: 9 }, LOCKERS))
      const open = await add(s, 'open.docx', oldSpec('Open', { 2: 9 }))
      const p = await whole(s)
      /** The plan looks at its files because another one has other words. */
      const looked = async (hours: number) => {
        await change(open, oldSpec('Open', { 2: hours }))
        await settle()
      }
      const quotes = async () => (await findings(s, p.id)).map((f) => f.files.map((x) => x.name).join())
      expect((await quotes()).toSorted()).toEqual(['kept.docx', 'kept.docx', 'open.docx'])
      const id = await label('search_only', file)
      await looked(8)
      expect(await quotes()).toHaveLength(3)
      expect(verdicts(await read(s, p.id))).toEqual({ 'kept.docx': 'differs', 'open.docx': 'differs' })

      await w.t.admin`update knowledge_labels set rule = 'no_copy' where id = ${id}`
      expect(await takeAway()).toEqual({ files: 1 })
      const after = await read(s, p.id)
      expect([verdicts(after), reasons(after), total(after)]).toEqual([{ 'kept.docx': 'left_out', 'open.docx': 'differs' }, { 'kept.docx': 'label', 'open.docx': null }, 2])
      expect(await quotes()).toEqual(['open.docx'])
      expect(((await w.t.admin`select id from old_spec_findings where quote ilike '%locker%' and plan_id = ${p.id}`) as unknown[]).length).toBe(0)
      // the next look says the same of it
      await looked(7)
      expect(reasons(await read(s, p.id))).toEqual({ 'kept.docx': 'label', 'open.docx': null })
      expect(await quotes()).toEqual(['open.docx'])
    })

    test('a label that comes while the agent reads the file: nothing it says of it is written', async () => {
      const s = await scene()
      const file = await add(s, 'late.docx', oldSpec('Late', { 1: 9 }))
      await add(s, 'open.docx', oldSpec('Open', { 2: 9 }))
      scripted.answer = async (r) => {
        scripted.answer = agent
        await label('no_copy', file)
        await takeAway()
        return agent(r)
      }
      const p = await whole(s)
      expect(requests.at(-1)!.prompt).toContain('late.docx')
      expect([verdicts(p), reasons(p), p.state]).toEqual([{ 'late.docx': 'left_out', 'open.docx': 'differs' }, { 'late.docx': 'label', 'open.docx': null }, 'done'])
      expect((await findings(s, p.id)).map((f) => f.files.map((x) => x.name))).toEqual([['open.docx']])
    })
  })

  test('switched off: what was found can be read, nothing starts, a plan at work pauses, and it can be stopped and deleted', async () => {
    const s = await scene()
    for (const i of rooms(1, 15)) await add(s, name(i), oldSpec(`Rule book ${i}`, { [i]: 9 }))
    const { id } = await plan(s)
    await started(s, id)
    // turned off while the agent works: what it answers is not used
    await run(OLD_SPECS_WORK_JOB)
    on['specs.old_specs'] = false
    await settle()
    const p = await read(s, id, P.editor)
    expect(p).toMatchObject({ state: 'paused', pause: 'agent_unavailable', error: 'feature_disabled', allowed: [], counts: { waiting: 15 } })
    expect(await points(s)).toEqual([])
    expect(answered(await off.call(P.editor, 'POST', s.url, place(s)))).toEqual([403, 'feature_disabled', null])
    expect(answered(await off.call(P.editor, 'POST', `${s.url}/${id}/start`, { budgetUsd: 5 }))).toEqual([403, 'feature_disabled', null])
    expect((await off.call(P.editor, 'GET', `${s.url}/${id}/findings`)).status).toBe(200)
    expect((await off.call(P.editor, 'POST', `${s.url}/${id}/stop`)).status).toBe(200)
    expect((await off.call(P.editor, 'DELETE', `${s.url}/${id}`)).status).toBe(204)
  })
})
