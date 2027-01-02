/** All files of an area (FIL-7), over the API of the running program: the list, what deletes files, how long they stay, and what a hold keeps from every deletion. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { FolderObjects, sha256 } from '@nexgile/agent-runtime/store'
import { whileRestored } from '@nexgile/agent-runtime/store/testing'
import { readRecordCommand, recordCommand } from '../record-command.ts'
import { addPerson, call } from './callers.ts'
import { handIn, writeIn } from './handed-in.ts'
import { AREA, DAY, openPaperShop, type PaperShop } from './paper-shop.ts'
import { createInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(60_000)
const WHY = 'A request of the data protection officer.'
let shop: PaperShop
/** One shop after the other: a process has one engine. */
const opens = (...options: Parameters<typeof openPaperShop>): void => {
  beforeAll(async () => void (shop = await openPaperShop(...options)), 60_000)
  afterAll(() => shop.close())
}

const listed = async (query: Record<string, string | number> = {}, who = shop.olga) =>
  (await shop.ask('GET', `/files?${new URLSearchParams(Object.entries(query).map(([name, value]): [string, string] => [name, String(value)]))}`, undefined, who)).body as { files: any[]; next: string | null; timeZone: string }
const names = async (query: Record<string, string | number> = {}): Promise<string[]> => (await listed(query)).files.map(({ name }) => name)
const drop = (files: Array<string | null>, reason = WHY, who = shop.olga) => shop.ask('POST', '/files/deletions', { files, reason }, who)
const areaEvents = async (type: string): Promise<any[]> => (await shop.t.owner`select jsonb_strip_nulls(jsonb_build_object('kind', actor_kind, 'id', actor_id)) as actor, details from area_events where area_id = 'finance' and type = ${type} order by number`) as any[]
/** The program that forgets a person, as an administrator runs it beside the others. */
async function recordForget(caseId: string): Promise<{ code: number; out: string[]; err: string[] }> {
  const [out, err]: string[][] = [[], []]
  const command = readRecordCommand(['forget', '--area', 'finance', '--case', caseId, '--reason', 'Request 17'])!
  return { code: await recordCommand(command, shop.t.settings(), { out: (line) => out!.push(line), err: (line) => err!.push(line) }, shop.t.env), out: out!, err: err! }
}

describe('the list', () => {
  let one: Awaited<ReturnType<PaperShop['paper']>>
  let two: Awaited<ReturnType<PaperShop['asked']>>
  opens()
  beforeAll(async () => {
    one = await shop.paper('A-1', 'Müller invoice.txt', 'Pay within 14 days to DE89 3704 0044 0532 0130 00.')
    shop.pass(10)
    two = await shop.asked('A-2', { name: '=1+1 letter.csv', text: 'It comes within;3 days\n' })
    // she has put it there and pressed nothing
    const { question } = await shop.asked('A-3')
    expect((await shop.ask('POST', `/questions/${question}/files?field=paper&name=draft.txt`, new Blob(['not yet'], { type: 'application/octet-stream' }), shop.lea)).status).toBe(200)
  }, 60_000)

  test('has every file with its case, who gave it, and until when it stays, the newest first', async () => {
    const { files, next, timeZone } = await listed()
    const ofOne = { id: one.case, key: 'A-1', run: one.run, isTry: false }
    expect({ next, timeZone }).toEqual({ next: null, timeZone: 'Europe/Berlin' })
    expect(files).toEqual([
      { id: two.file, name: '=1+1 letter.csv', type: 'text/csv', size: 23, addedAt: expect.any(String), who: { kind: 'person', name: 'Lea' }, isDrawn: false, aiWords: null, staysIn: null, case: { id: two.case, key: 'A-2', run: two.run, isTry: false }, package: 'papers', workflow: { id: 'ask', title: 'Ask for a paper' }, base: null, kept: { why: 'always', at: null }, personal: [], sameElsewhere: 0, mayOpen: true },
      { id: expect.any(String), name: 'Letter for A-1.txt', type: 'text/plain', size: 17, addedAt: expect.any(String), who: { kind: 'workflow', name: 'Check a paper' }, isDrawn: false, aiWords: null, staysIn: null, case: ofOne, package: 'papers', workflow: { id: 'check', title: 'Check a paper' }, base: null, kept: { why: 'always', at: null }, personal: [], sameElsewhere: 0, mayOpen: true },
      { id: one.file, name: 'Müller invoice.txt', type: 'text/plain', size: 50, addedAt: expect.any(String), who: { kind: 'key', name: 'The web shop' }, isDrawn: false, aiWords: null, staysIn: null, case: ofOne, package: 'papers', workflow: { id: 'check', title: 'Check a paper' }, base: null, kept: { why: 'always', at: null }, personal: ['iban'], sameElsewhere: 0, mayOpen: true },
    ])
    expect(await listed({}, shop.anna)).toEqual({ files, next, timeZone })
    // a list that ends with its page says so, and does not lead to an empty one
    expect([(await listed({ limit: 3 })).next, (await listed({ limit: 2 })).next]).toEqual([null, expect.any(String)])
  })

  test('is searched by letters of a name, the beginning of a case, and the name of a person, and filtered by kind, origin, age and what was found', async () => {
    const [csv, letter, invoice] = ['=1+1 letter.csv', 'Letter for A-1.txt', 'Müller invoice.txt']
    for (const [query, found] of [
      [{ search: 'MÜLLER' }, [invoice]], [{ search: 'letter' }, [csv, letter]], [{ search: 'a-1' }, [letter, invoice]], [{ search: 'lea' }, [csv]], [{ search: '%' }, []], [{ search: 'draft' }, []],
      [{ kind: 'text' }, [letter, invoice]], [{ kind: 'csv' }, [csv]], [{ kind: 'pdf' }, []], [{ origin: 'written' }, [letter]], [{ origin: 'came' }, [csv, invoice]],
      [{ only: 'bank' }, [invoice]], [{ only: 'personal' }, [invoice]], [{ only: 'held' }, []], [{ olderThanDays: 9 }, [letter, invoice]], [{ olderThanDays: 11 }, []],
      [{ only: 'bank', olderThanDays: 9, search: 'A-1', kind: 'text', origin: 'came' }, [invoice]],
    ] as Array<[Record<string, string | number>, string[]]>) expect([query, await names(query)]).toEqual([query, found])
  })

  test('is asked for a file that somebody has in their hand: by its bytes, also those that came, and by the number in one that was written here', async () => {
    const invoice = sha256(new TextEncoder().encode('Pay within 14 days to DE89 3704 0044 0532 0130 00.'))
    expect(await names({ sha256: invoice })).toEqual(['Müller invoice.txt'])
    expect(await names({ sha256: invoice, origin: 'written' })).toEqual([])
    expect(await names({ sha256: 'f'.repeat(64) })).toEqual([])
    expect(await names({ mark: 'nexgile-file:nobody' })).toEqual([])
    for (const query of [{ sha256: 'F'.repeat(64) }, { sha256: 'abc' }, { mark: '' }]) expect((await shop.ask('GET', `/files?${new URLSearchParams(query as never)}`)).status).toBe(400)
  })

  test('has none but those that somebody asks for by their numbers, and nothing for one that is not there or belongs to another area', async () => {
    const [none, other] = ['file-00000000-0000-7000-8000-000000000000', 'file-00000000-0000-7000-8000-000000000001']
    expect(await names({ ids: `${one.file},${none}` })).toEqual(['Müller invoice.txt'])
    expect(await names({ ids: `${two.file},${one.file}`, search: 'letter' })).toEqual(['=1+1 letter.csv'])
    expect(await names({ ids: `${none},${other}` })).toEqual([])
    for (const ids of ['', ',', `${one.file},`, Array.from({ length: 201 }, () => none).join()]) {
      const refused = await shop.ask('GET', `/files?ids=${encodeURIComponent(ids)}`, undefined, shop.olga)
      expect([refused.status, JSON.stringify(refused.body)]).toEqual([400, expect.stringContaining('ids')])
    }
  })

  test('comes page by page, and no file twice', async () => {
    const seen: string[] = []
    for (let before: string | null = ''; before !== null; ) {
      const { files, next } = await listed({ limit: 1, ...(before && { before }) })
      seen.push(...files.map(({ name }) => name))
      before = next
    }
    expect(seen).toEqual(['=1+1 letter.csv', 'Letter for A-1.txt', 'Müller invoice.txt'])
  })

  test('comes as a file with commas, for a program and for a person, and a name that begins with "=" starts no formula', async () => {
    const plain = await shop.ask('GET', '/files?format=csv')
    expect(plain.headers.get('content-type')).toBe('text/csv; charset=utf-8; header=present')
    expect(plain.headers.get('content-disposition')).toMatch(/^attachment; filename="files-finance/)
    const [head, first, ...others] = String(plain.body).trimEnd().split('\r\n')
    expect(head).toBe('file,name,type,bytes,case,run,package,workflow,origin,who,added_at,kept_until,kept_why,personal_data,same_in_other_cases')
    expect(first).toContain(`${two.file},'=1+1 letter.csv,text/csv,23,A-2,${two.run},papers,Ask for a paper,came,Lea,`)
    expect(others).toHaveLength(2)
    expect(others[1]).toContain(',always,iban,0')
    const german = String((await shop.ask('GET', '/files?format=csv&language=de&only=bank')).body)
    expect(german.split('\r\n')[0]).toMatch(/^Nummer;Name;Art;Größe in Bytes;Fall;/)
    expect(german).toContain(';Müller invoice.txt;text/plain;50;A-1;')
    expect(german).toContain(';So lange wie das Protokoll;iban;0')
    expect(german).not.toContain('Letter for')
    const paris = String((await shop.ask('GET', '/files?format=csv&language=en&separator=semicolon&only=bank')).body)
    expect(paris.split('\r\n')[0]).toMatch(/^.?Number;Name;/)
    expect((await shop.ask('GET', '/files?format=csv&language=en&separator=tab')).status).toBe(400)
  })

  test('says how much room the files take, and how many a filter finds', async () => {
    const [time, sizes, links, passwords] = [{ days: null, next: null, recordDays: null }, { file: 50 * 1024 * 1024, start: null }, { places: [], over: [] }, { written: 0, ask: null }]
    const reading = expect.arrayContaining([{ kind: 'pdf', memory: 300 * 1024 * 1024, pages: null, inside: null }, { kind: 'scan', memory: 300 * 1024 * 1024, pages: 30, inside: null }, { kind: 'zip', memory: 350 * 1024 * 1024, pages: null, inside: 1024 ** 3 }])
    expect((await shop.ask('GET', '/files-space')).body).toEqual({ files: 3, bytes: 90, most: null, state: 'free', found: null, time, sizes, reading, links, passwords, timeZone: 'Europe/Berlin' })
    expect((await shop.ask('GET', '/files-space?only=bank')).body).toEqual({ files: 3, bytes: 90, most: null, state: 'free', found: { files: 1, bytes: 50 }, time, sizes, reading, links, passwords, timeZone: 'Europe/Berlin' })
    // whoever sets the time sees how much there is, and not what
    expect((await shop.ask('GET', '/files-space', undefined, shop.ada)).body).toMatchObject({ files: 3 })
    expect((await shop.ask('GET', '/files-space?search=M%C3%BCller', undefined, shop.ada)).status).toBe(403)
    expect((await shop.ask('GET', '/files', undefined, shop.ada)).status).toBe(403)
  })

  test('is not there for people of another area, and in an area without this part', async () => {
    const stranger = await addPerson(shop.program, 'Stan', { sales: ['operator'] })
    for (const path of ['/files', '/files-space', '/holds', `/files/${one.file}/content`]) expect((await shop.ask('GET', path, undefined, stranger)).status).toBe(404)
    expect((await drop([one.file], WHY, stranger)).status).toBe(404)
    // `sales` has the part too, and nothing of `finance` in it
    const { body } = await call(shop.program, stranger, 'GET', '/api/v1/areas/sales/files')
    expect(body.files).toEqual([])
    expect((await call(shop.program, stranger, 'POST', '/api/v1/areas/sales/files/deletions', { files: [one.file], reason: WHY })).body).toEqual({ deleted: [], left: [{ file: one.file, why: 'gone', message: 'It is not there any more.' }], deleting: 0 })
    expect((await call(shop.program, stranger, 'POST', '/api/v1/areas/sales/holds', { case: one.case, reason: WHY })).status).toBe(404)
    expect(await names()).toHaveLength(3)
  })

  test('asks the database as often for 50 files as for 3', async () => {
    const { store } = shop.program.runtime
    const { inArea } = store
    const asked = async (limit: number): Promise<{ often: number; open: boolean[] }> => {
      let often = 0
      store.inArea = (...given) => {
        // the rounds of the program ask for themselves
        if (/^(area_files|files|inbox|runs)\b/.test(given[2] ?? '')) often += 1
        return inArea.apply(store, given) as never
      }
      try {
        const { files } = await listed({ limit, origin: 'written' })
        return { often, open: files.map(({ mayOpen }) => mayOpen) }
      } finally {
        store.inArea = inArea
      }
    }
    const few = await asked(3)
    // the letter once more, in 60 versions
    await shop.t.owner`
      insert into files select (jsonb_populate_record(f, jsonb_build_object('id', 'file-' || gen_random_uuid(), 'version', f.version + n))).* from files f cross join generate_series(1, 60) n where f.step is not null and f.version is not null`
    const many = await asked(50)
    expect([few.open, many.open]).toEqual([[true], Array.from({ length: 50 }, () => true)])
    expect(many.often).toBe(few.often)
    expect(few.often).toBeGreaterThan(1)
    expect(few.often).toBeLessThan(8)
  })
})

test('without its switch there is no page, no space and no hold', async () => {
  const t = await createInstallation(withFeatures('settings'), undefined, { off: ['files'] })
  const program = await t.start({ parts: () => [] })
  const olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  for (const [method, path, body] of [['GET', '/files'], ['GET', '/files-space'], ['GET', '/holds'], ['POST', '/holds', { case: 'x', reason: 'y' }], ['POST', '/holds/x/end', { reason: 'y' }], ['POST', '/files/deletions', { files: ['x'], reason: 'y' }]] as const)
    expect([path, (await call(program, olga, method, `${AREA}${path}`, body)).status]).toEqual([path, 404])
  await t.drop()
})

describe('a deletion', () => {
  opens()

  test('takes the bytes and every copy of the text, and the records of the cases and of the area say what went, by whom and why', async () => {
    const one = await shop.paper('B-1', 'recipe.txt', 'Rhabarberkuchen within 14 days')
    const two = await shop.asked('B-2', { name: 'order.txt', text: 'Apfelstrudel within 3 days' })
    // what the engine keeps of a step is a copy too, and the file of an answer lies in the store as it came
    expect(await shop.rowsWith('Rhabarberkuchen')).toEqual(['agent_engine_dbos.operation_outputs'])
    expect(await shop.rowsWith('Apfelstrudel')).toEqual(['agent_engine_dbos.operation_outputs'])
    expect(await shop.objectsWith('Apfelstrudel')).toHaveLength(1)
    expect((await shop.objects()).filter((key) => key.includes(one.file))).toHaveLength(1)
    const before = (await shop.ask('GET', '/files-space')).body
    // what somebody read on its pages, and what went to a worker and came back
    await shop.t.owner`insert into read_pages (area_id, file_id, page, run_id, state, tries, words, unsure, certainty, content, version, read_at) values ('finance', ${one.file}, 1, ${one.run}, 'read', 1, 1, 0, 99, ${Buffer.from('Rhabarberkuchen')}, 1, now())`
    await shop.t.owner`
      insert into worker_calls (area_id, id, run_id, question, step, connection, function, version, kind, state, ends_with_run, input, input_key, asked_at, ended_at)
      values ('finance', 'call-1', ${one.run}, 'q', 'read', 'desk', 'read_letter', '1', 'read', 'done', true, ${Buffer.from('Rhabarberkuchen')}, 'k', now(), now())`
    expect(await shop.rowsWith('Rhabarberkuchen')).toEqual(['agent_engine_dbos.operation_outputs', 'public.read_pages', 'public.worker_calls'])
    // a link that opens the file for some minutes, as a call of the run makes one
    await shop.t.owner`insert into file_links (area_id, digest, run_id, file_id, request_key, connection, account, made_at, ends_at) values ('finance', ${'d'.repeat(64)}, ${one.run}, ${one.file}, 'send', 'post', 'post', now(), now() + interval '1 day')`

    expect(await drop([one.file, two.file])).toMatchObject({ status: 200, body: { deleted: [one.file, two.file], left: [], deleting: 0 } })
    for (const word of ['Rhabarberkuchen', 'Apfelstrudel']) expect([await shop.rowsWith(word), await shop.objectsWith(word)]).toEqual([[], []])
    expect((await shop.objects()).filter((key) => key.includes(one.file) || key.includes(two.run))).toEqual([])
    expect(await shop.rowsWith('d'.repeat(64))).toEqual([])
    for (const file of [one.file, two.file!]) for (const path of [`/files/${file}`, `/files/${file}/content`]) expect((await shop.ask('GET', path, undefined, shop.anna)).status).toBe(404)
    expect(await names()).toEqual(['Letter for B-1.txt'])
    expect((await shop.ask('GET', '/files-space')).body).toMatchObject({ files: before.files - 2, bytes: before.bytes - 56 })

    // the case itself is as it was
    for (const { run, file, name, size } of [{ ...one, name: 'recipe.txt', size: 30 }, { ...two, name: 'order.txt', size: 26 }]) {
      const events = await shop.events(run)
      expect(events.at(-1)).toMatchObject({ actor: { kind: 'person', id: shop.olga.id }, event: { type: 'file.deleted', v: 1, file, name, size, because: 'person', reason: WHY, days: null, madeFrom: null } })
      expect(events.filter(({ event }) => event.type === 'file.deleted')).toHaveLength(1)
      expect((await shop.ask('GET', `/runs/${run}`)).body).toMatchObject({ state: 'done' })
    }
    expect(await areaEvents('files.deleted')).toEqual([{ actor: { kind: 'person', id: shop.olga.id }, details: { files: 2, bytes: 56, cases: 2, digest: expect.stringMatching(/^[0-9a-f]{64}$/), because: 'person', reason: WHY } }])

    // once more, and nothing happens
    const gone = (file: string | null) => ({ file, why: 'gone', message: 'It is not there any more.' })
    expect((await drop([one.file, two.file, one.file])).body).toEqual({ deleted: [], left: [gone(one.file), gone(two.file)], deleting: 0 })
    expect(await areaEvents('files.deleted')).toHaveLength(1)
  })

  test('leaves a document of a knowledge base, and takes a file that nobody has used', async () => {
    const [{ id: document }, { id: unused }] = await Promise.all(['rules.txt', 'unused.txt'].map((name) => handIn(shop.program, name, new TextEncoder().encode(`The text of ${name}`), shop.lea)))
    const shelf = crypto.randomUUID()
    await shop.t.owner`insert into search_shelves (area_id, id, kind, owner, made_at) values ('finance', ${shelf}, 'base', 'rules', now())`
    await shop.t.owner`insert into knowledge_bases (area_id, id, title, owner, shelf_id, made_as, made_by, made_at, changed_at) values ('finance', 'rules', 'Our rules', 'role:operator', ${shelf}, 'person', ${shop.lea.id}, now(), now())`
    await shop.t.owner`update files set base_id = 'rules', until = null where id = ${document!}`
    expect((await listed({ search: 'rules.txt' })).files).toMatchObject([{ base: { id: 'rules', title: 'Our rules' }, case: null, kept: { why: 'base', at: null } }])
    expect((await drop([document!, unused!])).body).toEqual({ deleted: [unused], left: [{ file: document, why: 'base', message: 'It is a document of a knowledge base. Take it out there.' }], deleting: 0 })
    expect(await names({ search: 'rules.txt' })).toEqual(['rules.txt'])
    await shop.t.owner`update files set base_id = null, until = now() + interval '1 day' where id = ${document!}`
    expect((await drop([document!])).body.deleted).toEqual([document])
  })

  test('leaves the same file of another case, and what is still needed, and says why', async () => {
    const [first, second] = [await shop.paper('C-1', 'same.txt', 'Zwetschgendatschi within 1 days'), await shop.paper('C-2', 'same.txt', 'Zwetschgendatschi within 1 days')]
    expect((await listed({ search: 'same.txt' })).files.map(({ sameElsewhere }) => sameElsewhere)).toEqual([1, 1])
    // a run of the case C-1 waits for an answer
    await shop.t.owner`update runs set state = 'waiting', ended_at = null where id = ${first.run}`
    expect((await drop([first.file, second.file, 'file-nobody'])).body).toEqual({
      deleted: [second.file],
      left: [{ file: 'file-nobody', why: 'gone', message: 'It is not there any more.' }, { file: first.file, why: 'open', message: 'Its case is not over. It can be deleted when the case has ended.' }],
      deleting: 0,
    })
    await shop.t.owner`update runs set state = 'done', ended_at = now() where id = ${first.run}`
    expect((await listed({ search: 'same.txt' })).files).toMatchObject([{ id: first.file, sameElsewhere: 0, mayOpen: true }])
    expect((await shop.ask('GET', `/files/${first.file}/content`)).body).toBe('Zwetschgendatschi within 1 days')
  })

  test('takes the PDF that was made of a file, and says so', async () => {
    const { run } = await shop.paper('L-1', 'l1.txt', 'within 2 days')
    const pdf = await writeIn(shop.program, run, 'Dear all', { pdf: true })
    const { files } = await listed({ search: 'L-1' })
    expect(files.map(({ name }) => name)).toEqual(['Letter.pdf', 'Letter.docx', 'Letter for L-1.txt', 'l1.txt'])
    const letter = files[1].id as string
    // the other way round, the file that it was made of stays
    expect((await drop([letter])).body).toEqual({ deleted: [letter], left: [], deleting: 0 })
    expect(await names({ search: 'L-1' })).toEqual(['Letter for L-1.txt', 'l1.txt'])
    expect((await shop.events(run)).flatMap(({ event }) => (event.type === 'file.deleted' ? [[event.file, event.name, event.madeFrom]] : [])).sort()).toEqual([[letter, 'Letter.docx', null], [pdf.id, 'Letter.pdf', letter]].sort())
    expect((await areaEvents('files.deleted')).at(-1).details).toMatchObject({ files: 2, cases: 1 })
  })

  test('is for operators who say why, and never for a program', async () => {
    const { file } = await shop.paper('D-1', 'mine.txt', 'within 2 days')
    for (const [who, status] of [[shop.anna, 403], [shop.lea, 403], [shop.ada, 403], [shop.shop, 403]] as const) expect((await drop([file], WHY, who)).status).toBe(status)
    for (const body of [{}, { files: [], reason: WHY }, { files: [file] }, { files: [file], reason: ' ' }, { files: [file], reason: WHY, all: true }, { files: file, reason: WHY }, { files: Array.from({ length: 201 }, (_, n) => `file-${n}`), reason: WHY }]) {
      const { status, body: said } = await shop.ask('POST', '/files/deletions', body)
      expect(status).toBe(400)
      expect(said.message ?? said.error?.message).toMatch(/files|reason|all/)
    }
    expect(await names({ search: 'mine.txt' })).toEqual(['mine.txt'])
  })

  test('happens once when two people press at the same moment, in two copies of the program', async () => {
    const files = [(await shop.paper('E-1', 'e1.txt', 'within 2 days')).file, (await shop.paper('E-2', 'e2.txt', 'within 2 days')).file]
    const other = await shop.other()
    const path = `${AREA}/files/deletions`
    const answers = await Promise.all([[shop.program, files], [other, files.toReversed()], [other, files], [shop.program, files.toReversed()]].map(([program, files]) => call(program as typeof other, shop.olga, 'POST', path, { files, reason: WHY })))
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200])
    expect(answers.flatMap(({ body }) => body.deleted).sort()).toEqual([...files].sort())
    expect(answers.flatMap(({ body }) => body.left)).toHaveLength(6)
    // an answer waits a moment until their bytes have gone, and on a busy machine they go a little later
    const there = async (): Promise<string[]> => (await shop.objects()).filter((key) => files.some((file) => key.includes(file)))
    for (const until = Date.now() + 15_000; (await there()).length > 0 && Date.now() < until; ) await Bun.sleep(50)
    expect(await there()).toEqual([])
    await other.stop()
  })

  test('goes on by itself when the store is away: nobody can open the file, and the list says that it is being deleted', async () => {
    const { file, run } = await shop.paper('F-1', 'away.txt', 'Quarkkeulchen within 2 days')
    const real = FolderObjects.prototype.deleteUnder
    FolderObjects.prototype.deleteUnder = async () => { throw new Error('The store is away') }
    try {
      expect((await drop([file])).body).toEqual({ deleted: [file], left: [], deleting: 1 })
      expect((await listed({ search: 'away.txt' })).files).toMatchObject([{ id: file, kept: { why: 'deleting', at: null }, mayOpen: false }])
      expect((await shop.ask('GET', `/files/${file}/content`)).status).toBe(404)
      expect((await drop([file])).body).toMatchObject({ deleted: [], left: [{ why: 'gone' }] })
      expect(shop.t.lines.some(({ event }) => event === 'files_not_deleted_yet')).toBe(true)
      await expect(shop.round()).rejects.toThrow('The store is away')
    } finally {
      FolderObjects.prototype.deleteUnder = real
    }
    expect((await shop.objects()).some((key) => key.includes(file))).toBe(true)
    await shop.round()
    expect((await shop.objects()).some((key) => key.includes(file))).toBe(false)
    expect(await names({ search: 'away.txt' })).toEqual([])
    expect((await shop.events(run)).filter(({ event }) => event.type === 'file.deleted')).toHaveLength(1)
  })
})

describe('a hold', () => {
  opens({ inArea: '    fileDays: 90\n    recordDays: 200\n' })
  const holds = async () => (await shop.ask('GET', '/holds', undefined, shop.anna)).body.holds as any[]

  test('keeps the files of a case from every deletion, until somebody ends it', async () => {
    await shop.round()
    const held = await shop.paper('G-1', 'contract.txt', 'Kirschmichel within 5 days')
    const question = await shop.asked('G-1', { name: 'annex.txt', text: 'Kaiserschmarrn within 6 days' })
    const free = await shop.paper('G-2', 'free.txt', 'within 5 days')
    // both workflows know this case
    expect(question.case === held.case).toBe(false)
    for (const { case: id } of [held, question]) expect((await shop.ask('POST', '/holds', { case: id, reason: 'Court file 7 O 12/27' })).status).toBe(204)
    expect(await shop.ask('POST', '/holds', { case: held.case, reason: 'Once more' })).toMatchObject({ status: 409 })
    expect(await holds()).toMatchObject([
      { kind: 'case', target: question.case, case: 'G-1', run: question.run, package: 'papers', files: 1, reason: 'Court file 7 O 12/27', by: { id: shop.olga.id, name: 'Olga' } },
      { kind: 'case', target: held.case, case: 'G-1', run: held.run, files: 2 },
    ])
    expect(await names({ only: 'held' })).toEqual(['annex.txt', 'Letter for G-1.txt', 'contract.txt'])
    expect(await areaEvents('hold.put')).toEqual([held, question].map(({ case: id }) => ({ actor: { kind: 'person', id: shop.olga.id }, details: { hold: expect.any(String), case: id, package: 'papers', reason: 'Court file 7 O 12/27' } })))

    // by hand
    const { body } = await drop([held.file, question.file, free.file])
    expect(body).toMatchObject({ deleted: [free.file], left: [{ why: 'held', message: 'Its case has to stay for a legal case. Nothing deletes it before the hold has ended.' }, { why: 'held' }] })
    // by the command that forgets a person: it says which files stay
    const said = await recordForget(held.case)
    expect(said).toMatchObject({ code: 1, out: [] })
    expect(said.err.join(' ')).toMatch(/has to stay for a legal case, since .*"Court file 7 O 12\/27"\. So its files stay too: "contract\.txt", "Letter for G-1\.txt"\. End the hold first/)
    // by the time of the files, and by that of the records
    shop.pass(100)
    // the letter of the other case
    expect(await shop.round()).toBe(1)
    shop.pass(150)
    expect(await shop.round()).toBe(0)
    await shop.program.runtime.files.cleanUp('finance')
    const { deleteOldRecords } = await import('@nexgile/agent-runtime/record')
    await shop.t.owner`update run_events set stored_at = stored_at - interval '250 days'`
    await shop.t.owner`update area_events set stored_at = stored_at - interval '250 days'`
    await deleteOldRecords({ store: shop.program.runtime.store, clock: shop.clock, keys: shop.program.runtime.settings.encryptionKeys }, 'finance')
    expect(await names()).toEqual(['annex.txt', 'Letter for G-1.txt', 'contract.txt'])
    expect((await listed()).files.map(({ kept }) => kept)).toEqual([{ why: 'hold', at: null }, { why: 'hold', at: null }, { why: 'hold', at: null }])
    for (const [file, text] of [[held.file, 'Kirschmichel within 5 days'], [question.file, 'Kaiserschmarrn within 6 days']]) expect((await shop.ask('GET', `/files/${file}/content`)).body).toBe(text)
    expect((await shop.events(held.run)).length).toBeGreaterThan(0)

    // the end of the hold: both times are over since long
    const [first, second] = await holds()
    expect((await shop.ask('POST', `/holds/${first.id}/end`, { reason: 'The court has decided.' })).status).toBe(204)
    expect((await shop.ask('POST', `/holds/${first.id}/end`, { reason: 'Again' })).status).toBe(404)
    expect((await listed()).files.map(({ kept }) => kept.why)).toEqual(['day', 'hold', 'hold'])
    expect(await shop.round()).toBe(1)
    expect(await names()).toEqual(['Letter for G-1.txt', 'contract.txt'])
    expect((await areaEvents('hold.ended')).map(({ details }) => details)).toEqual([{ hold: first.id, case: question.case, reason: 'The court has decided.' }])
    expect((await shop.ask('POST', `/holds/${second.id}/end`, { reason: 'The court has decided.' })).status).toBe(204)
    expect((await recordForget(held.case)).code).toBe(0)
    await shop.round()
    expect([await names(), await shop.rowsWith('Kirschmichel'), await shop.rowsWith('Kaiserschmarrn')]).toEqual([[], [], []])
    expect((await shop.objects()).filter((key) => /files\/|runs\//.test(key))).toEqual([])
  })

  test('is for operators, on a case that is there', async () => {
    const { case: id } = await shop.paper('H-1', 'h.txt', 'within 5 days')
    for (const who of [shop.anna, shop.lea, shop.ada, shop.shop]) expect((await shop.ask('POST', '/holds', { case: id, reason: 'x' }, who)).status).toBe(403)
    expect((await shop.ask('POST', '/holds', { case: 'nowhere', reason: 'x' })).status).toBe(404)
    for (const body of [{}, { case: id }, { case: id, reason: '' }, { case: id, reason: 'x', until: 'tomorrow' }]) expect((await shop.ask('POST', '/holds', body)).status).toBe(400)
    // two at the same moment: one hold, and the other one hears of it
    expect((await Promise.all([1, 2, 3].map(() => shop.ask('POST', '/holds', { case: id, reason: 'x' })))).map(({ status }) => status).sort()).toEqual([204, 409, 409])
  })

  test('that comes in the moment in which the time of the files is over keeps them', async () => {
    const { file, case: id } = await shop.paper('L-1', 'last-moment.txt', 'within 5 days')
    shop.pass(100)
    let round = Promise.resolve(-1)
    await shop.t.owner.begin(async (tx) => {
      await tx`select id from cases where id = ${id} for update`
      // it has seen that the file is due, and waits for the case
      round = shop.round()
      await Bun.sleep(500)
      await tx`insert into legal_holds (area_id, id, kind, target, reason, person, at) values ('finance', ${`hold-${crypto.randomUUID()}`}, 'case', ${id}, 'Just in time', ${shop.olga.id}, now())`
    })
    await round
    expect((await listed({ search: 'last-moment' })).files).toMatchObject([{ id: file, kept: { why: 'hold' } }])
    expect((await shop.ask('GET', `/files/${file}/content`)).status).toBe(200)
  })

  test('and a deletion at the same moment: the file is there with a hold, or it is gone without one', async () => {
    for (let n = 0; n < 12; n++) {
      const { file, case: id } = await shop.paper(`I-${n}`, `i${n}.txt`, 'within 5 days')
      const [put, dropped] = await Promise.all([shop.ask('POST', '/holds', { case: id, reason: 'x' }), drop([file])])
      expect(put.status).toBe(204)
      const isThere = (await names({ search: `i${n}.txt` })).length === 1
      expect(isThere).toBe(dropped.body.deleted.length === 0)
      if (isThere) expect(dropped.body.left).toMatchObject([{ why: 'held' }])
    }
  })
})

describe('a hold that a restore has lost', () => {
  opens({ inArea: '    fileDays: 90\n' })

  test('can be put again, because nothing goes by its time before the area is open', async () => {
    await shop.round()
    const [lost, , wrong] = [await shop.paper('R-1', 'lost.txt', 'within 5 days'), await shop.paper('R-2', 'over.txt', 'within 5 days'), await shop.paper('R-3', 'wrong.txt', 'within 5 days')]
    shop.pass(91)
    await whileRestored(shop.program.runtime.store, 'finance', async () => {
      expect(await shop.round()).toBe(0)
      expect((await shop.ask('POST', '/holds', { case: lost.case, reason: 'Court file 9 O 3/27' })).status).toBe(204)
      // what a person wants deleted goes at once
      expect((await drop([wrong.file])).body).toMatchObject({ deleted: [wrong.file] })
    })
    // the paper and the letter of the one, and the letter of the other
    expect(await shop.round()).toBe(3)
    expect(await names({ search: 'R-' })).toEqual(['Letter for R-1.txt', 'lost.txt'])
  })
})

describe('the time that files stay', () => {
  opens()
  test('a shorter time holds a week later, a package may ask for less and never for more, and the record says which files went', async () => {
    const [long, short] = [await shop.paper('J-1', 'long.txt', 'within 5 days'), await shop.paper('J-2', 'short.txt', 'within 5 days', shop.shop, 'check-short')]
    expect(await shop.round()).toBe(0)
    const at = (days: number) => new Date(shop.clock.now().getTime() + days * DAY).toISOString().slice(0, 10)
    const kept = async (search: string) => ((await listed({ search })).files[0]?.kept.at ?? 'never').slice(0, 10)
    expect([await kept('long.txt'), await kept('short.txt')]).toEqual(['never', at(10)])

    // an administrator says it in the Console
    expect(await shop.ask('PUT', '/settings/fileDays', { value: 30, replaces: null, reason: 'Data protection.' }, shop.ada)).toMatchObject({ status: 200 })
    const start = shop.clock.now().getTime()
    const { time } = (await shop.ask('GET', '/files-space')).body
    expect(time).toMatchObject({ days: null, next: { days: 30 }, recordDays: null })
    expect(Math.abs(new Date(time.next.from).getTime() - start - 7 * DAY)).toBeLessThan(10_000)
    expect(await kept('long.txt')).toBe(at(30))
    await shop.round()
    expect((await areaEvents('files.days_set')).map(({ details }) => details)).toEqual([{ days: 30 }])

    shop.pass(9.9)
    expect(await shop.round()).toBe(0)
    shop.pass(0.2)
    // two copies of the program at the same moment
    const other = await shop.other()
    const [mine, theirs] = await Promise.all([shop.round(), shop.round(other)])
    expect(mine + theirs).toBe(2)
    await other.stop()
    expect(await names()).toEqual(['Letter for J-1.txt', 'long.txt'])
    expect((await shop.events(short.run)).at(-1)).toMatchObject({ actor: { kind: 'system' }, event: { type: 'file.deleted', because: 'time', days: 10, reason: null } })
    expect((await shop.events(short.run)).filter(({ event }) => event.type === 'file.deleted')).toHaveLength(2)

    shop.pass(19.7)
    expect(await shop.round()).toBe(0)
    shop.pass(0.3)
    expect(await shop.round()).toBe(2)
    expect((await shop.events(long.run)).filter(({ event }) => event.type === 'file.deleted').map(({ event }) => [event.because, event.days])).toEqual([['time', 30], ['time', 30]])
    expect(await names()).toEqual([])
    expect((await areaEvents('files.deleted')).map(({ actor, details }) => [actor, details.because, details.days, details.files])).toEqual([[{ kind: 'system' }, 'time', 10, 2], [{ kind: 'system' }, 'time', 30, 2]])
    expect((await shop.objects()).filter((key) => key.includes('/files/'))).toEqual([])
  })
})

describe('the room for files', () => {
  opens({ inArea: '    files: { spaceGb: 0.001 }\n' })
  test('people and programs hand in no more when it is full, an operator hears it from 80 % on, and it is free again after a deletion', async () => {
    const space = async () => (await shop.ask('GET', '/files-space')).body
    const troubles = async () => ((await shop.t.owner`select message from troubles where area_id = 'finance' and code = 'files.space'`) as any[]).map(({ message }) => message)
    const { file } = await shop.paper('K-1', 'big.txt', `within 5 days ${'x'.repeat(700_000)}`)
    await shop.round()
    expect([(await space()).state, await troubles()]).toEqual(['free', []])
    await shop.paper('K-2', 'more.txt', `within 5 days ${'y'.repeat(200_000)}`)
    await shop.round()
    // the sum of all files is of the last half minute
    const late = await shop.other()
    expect((await call(late, shop.olga, 'GET', `${AREA}/files-space`)).body).toMatchObject({ most: 1_000_000, state: 'tight' })
    await shop.round(late)
    expect(await troubles()).toEqual([expect.stringContaining('more than 80 %')])
    const upload = (size: number) => call(late, shop.shop, 'POST', `${AREA}/files?name=new.txt`, new Blob(['z'.repeat(size)], { type: 'application/octet-stream' }))
    const [{ bytes }] = (await shop.t.owner`select sum(size)::int as bytes from files`) as [{ bytes: number }]
    const last = await upload(1_000_000 - bytes)
    expect(last.status).toBe(201)
    const refused = await upload(1)
    expect(refused).toMatchObject({ status: 409, body: { error: { reason: 'area_full' } } })
    // a run begins with what is there and writes its letter, and people give what they are asked for: a limit of the room stops no work
    const run = (await shop.ask('POST', '/workflows/check/runs', { input: { order: 'K-3', paper: last.body.id } }, shop.shop)).body.runId as string
    await shop.isOver(run)
    await shop.asked('K-4', { name: 'answer.txt', text: 'within 5 days' })
    expect(await names({ limit: 2 })).toEqual(['answer.txt', 'Letter for K-3.txt'])
    const full = await shop.other()
    expect((await call(full, shop.olga, 'GET', `${AREA}/files-space`)).body.state).toBe('full')
    await shop.round(full)
    expect(await troubles()).toEqual([expect.stringContaining('take all the room')])
    expect((await drop([file])).body).toEqual({ deleted: [file], left: [], deleting: 0 })
    expect((await upload(100_000)).status).toBe(201)
    await shop.round(late)
    expect(await troubles()).toEqual([])
  })
})
