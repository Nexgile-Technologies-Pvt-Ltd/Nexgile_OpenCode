/**
 * An agent works on a workbench of its own (TOL-4, docs/agents/workbench.md), through HTTP with the real engine, the real record, the real keeper of the
 * boxes and the program that stands in the box. The walls of the box are tried in infra/tests/agent-workbench.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { dataTeam, filesOfDelivery, REPAIR, zipOf } from '../../../../infra/dev/made-up-data-clerk.ts'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { StoredWorkbenches } from '@nexgile/agent-runtime/workbenches'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { DeliveryDesk, deliveriesWith, deliveryIn, hasOwnBenches, shell, uses, walk } from './delivery-desk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const DAY = 86_400_000
/** So many steps are stopped at a random moment. `STOPPED=100` has more of them than every run of the tests does. */
const STOPPED = Number(process.env.STOPPED ?? 12)
const AREA = '/api/v1/areas/finance'

describe.skipIf(!hasOwnBenches)('an agent with a workbench', () => {
  let desk: DeliveryDesk
  let t: TestInstallation
  let program: Program
  let archive: string
  /** Three files, for the tests in which it does not matter how many there are. */
  let few: string
  let later = 0
  const who = {} as Record<'olga' | 'dora' | 'emil' | 'hugo' | 'anna' | 'max' | 'nobody' | 'globex' | 'key', TestCaller>
  const runs = deliveriesWith(() => program, () => who.olga)

  beforeAll(async () => {
    desk = DeliveryDesk.open()
    t = await createInstallation(desk.settings())
    program = await t.start({ fetch: desk.world.fetch, env: t.env, benches: desk.benches.keeper, clock: { ...systemClock, now: () => new Date(Date.now() + later) } })
    await deliveryIn(program)
    Object.assign(who, {
      olga: await addPerson(program, 'Olga', { finance: ['operator'] }), dora: await addPerson(program, 'Dora', { finance: ['data-team'] }), emil: await addPerson(program, 'Emil', { finance: ['data-team'] }),
      hugo: await addPerson(program, 'Hugo', { finance: ['data-head'] }), anna: await addPerson(program, 'Anna', { finance: ['auditor'] }), max: await addPerson(program, 'Max', { finance: ['administrator', 'builder'] }), nobody: await addPerson(program, 'Nobody', {}),
      globex: await addPerson(program, 'Gus', { sales: ['administrator', 'operator', 'auditor'] }), key: await addKey(program, 'finance', 'operator'),
    })
    archive = await runs.give()
  }, 60_000)
  afterAll(async () => {
    await t?.drop()
    await desk?.stop()
  }, 60_000)
  beforeEach(async () => {
    few = await runs.give('few.zip', zipOf(filesOfDelivery(3, {})))
    desk.world.script = (heard) => dataTeam(heard) as never
    desk.world.heard.length = 0
  })
  /** The acts of the agent and of people, the oldest first: `run ls done`. */
  const acts = async (run: string, step = 'repair'): Promise<string[]> => (await runs.acts(run, step)).toReversed().map(({ by, does, on, end }) => [by?.name, does, on, end].filter((one) => one != null).join(' '))
  const isAtWork = async (run: string, command: string): Promise<boolean> => (await runs.bench(run))?.running.some((one: { command: string }) => one.command.includes(command)) === true
  const told = (): string[] => desk.world.heard.filter(({ told }) => !told.includes('Count the files')).at(-1)!.answers

  test('it unpacks 300 files, repairs the three that do not fit with a script, and hands out a table and the script', async () => {
    const run = await runs.start({ number: 'D-1', archive })
    const { state, output, problem } = await runs.ended(run)
    expect([state, problem]).toEqual(['done', null])
    expect(output).toEqual({ repaired: 3, table: expect.stringMatching(/^file-/), script: expect.stringMatching(/^file-/) })
    const [table, script] = await Promise.all([output.table, output.script].map((id) => runs.file(`files/${id}/content`)))
    expect(table!.text.trim().split('\n')).toEqual([
      'file,what was wrong,what was done', 'prices-017.csv,it was not in UTF-8,written anew', 'prices-118.csv,a semicolon stood between the columns,written anew', 'prices-264.csv,the prices had a comma,written anew',
    ])
    expect(script!.text).toBe(REPAIR)

    // the model gets the name of the archive, and not the text of its 300 files with each request
    const [first] = desk.world.heard
    expect(first!.asked.join('\n')).toContain('[An archive with 300 files. It lies in the folder /work/given of your workbench: unpack it there.]')
    expect(first!.asked.join('\n')).not.toContain('A-1-1')
    expect(first!.tools).toEqual(['run', 'read_file', 'write_file', 'change_file', 'find', 'list', 'start_in_background', 'look_at', 'stop', 'bring_in', 'hand_out', 'ask_for_package'])

    // each act is one line of the record, with what was asked, how it ended and what came
    const all = await runs.events(run)
    expect(all.filter(({ type, step }) => type.startsWith('workbench.') && step === 'repair').map(({ type, act, end }) => [type, act, end].filter((one) => one).join(' '))).toEqual([
      'workbench.opened', 'workbench.did run done', 'workbench.did run done', 'workbench.did write done', 'workbench.did run done', 'workbench.did run done', 'workbench.did hand_out done', 'workbench.ended',
    ])
    expect(all.find(({ type }) => type === 'workbench.opened')).toMatchObject({ image: 'python', sites: [], never: [], packages: [{ from: 'pypi', host: 'pypi.example.test', only: ['charset-normalizer'] }], times: 1, entries: 0 })
    expect(all.filter(({ type, act }) => type === 'workbench.did' && act === 'run')[2]).toMatchObject({
      actor: { kind: 'agent', id: 'data-clerk' }, number: 4, on: 'python3 repair.py delivery table.csv && cat table.csv', folder: '/work', code: 0, says: expect.stringMatching(/^Command 3 ended with code 0/),
      output: expect.stringMatching(/^3 of 300 files repaired\nfile,/), reached: [], refused: [], loaded: 0, entries: 305,
    })
    expect(all.filter(({ type }) => type === 'file.made').map(({ name, file, actor }) => [name, file, actor.id])).toEqual([['table.csv', output.table, 'data-clerk'], ['repair.py', output.script, 'data-clerk']])

    expect(await runs.bench(run)).toMatchObject({
      step: 'repair', title: 'Repair the files', image: 'python', state: 'over', packages: [{ from: 'pypi', names: ['charset-normalizer'] }], allowed: [], refused: 0, times: 1, acts: 6, commands: 4, mostCommands: 200, mostMs: 1_800_000,
      costUsd: '0.02625', mostUsd: '2.00', processors: 2, memory: null, memoryMb: 2048, diskMb: 1024, entries: 306, keepMs: 14 * DAY, isFolderGone: false, takenBy: null, approval: null, running: [], files: [{ name: 'table.csv' }, { name: 'repair.py' }],
    })
    // the other agent has one of its own, with nothing of the first one on it
    expect(await runs.bench(run, who.olga, 'count')).toMatchObject({ title: 'Count again', image: 'general', state: 'over', commands: 1, mostCommands: 20, entries: 2, mostUsd: '0.20', memoryMb: 512, keepMs: DAY })
    expect(desk.benches.count()).toBe(0)
  })

  test('its folder can be opened until its time is over, and then it is deleted, also in the store', async () => {
    desk.clerk(walk(few, shell('mkdir -p "a folder" && echo ünï > "a folder/ä b.txt" && ln -s "a folder/ä b.txt" short && ln -s /etc/passwd out && ls')))
    const run = await runs.start({ number: 'F-1', archive: few })
    expect((await runs.ended(run)).state).toBe('done')
    const folder = async (caller = who.olga) => call(program, caller, 'GET', `${AREA}/runs/${run}/workbenches/folder?step=repair`)
    expect((await folder()).body).toEqual({
      isCut: false,
      entries: [
        { path: 'a folder', kind: 'folder', size: null, changedAt: null, to: null }, { path: 'a folder/ä b.txt', kind: 'file', size: 6, changedAt: expect.any(String), to: null },
        { path: 'given', kind: 'folder', size: null, changedAt: null, to: null }, { path: 'given/few.zip', kind: 'file', size: expect.any(Number), changedAt: expect.any(String), to: null },
        { path: 'out', kind: 'link', size: null, changedAt: null, to: '/etc/passwd' }, { path: 'short', kind: 'link', size: null, changedAt: null, to: 'a folder/ä b.txt' },
      ],
    })
    const file = (path: string, caller = who.olga) => runs.file(`runs/${run}/workbenches/folder/file?step=repair&path=${encodeURIComponent(path)}`, caller)
    const opened = await file('a folder/ä b.txt')
    expect([opened.status, opened.text, opened.headers.get('content-type'), opened.headers.get('content-disposition')]).toEqual([200, 'ünï\n', 'application/octet-stream', `attachment; filename="_ b.txt"; filename*=UTF-8''%C3%A4%20b.txt`])
    // a link leads nowhere here, and no name leads out of the folder
    for (const path of ['out', 'short', 'a folder', '../given/few.zip', '/etc/passwd', 'nothing.txt']) expect([path, (await file(path)).status]).toEqual([path, 404])

    const inStore = () => readdirSync(join(t.folder, 'objects'), { recursive: true, withFileTypes: true }).filter((one) => one.isFile() && join(one.parentPath, one.name).includes(run)).map(({ parentPath }) => parentPath.slice(t.folder.length)).filter((path) => path.includes('workbench'))
    expect(inStore().length).toBeGreaterThan(0)
    const parts = async () => (await t.owner.unsafe<Array<{ count: number }>>(`select count(*)::int as count from workbench_parts where run_id = $1 and step = 'repair'`, [run]))[0]!.count
    expect(await parts()).toBeGreaterThan(0)
    /** What is deleted when so much time has passed. */
    const after = async (ms: number) => {
      later = ms
      try {
        return await program.runtime.workbenches.cleanUp('finance')
      } finally {
        later = 0
      }
    }
    // the one of the agent that counted is kept for a day
    expect(await after(13 * DAY)).toBeGreaterThan(0)
    expect(await after(13 * DAY)).toBe(0)
    expect((await folder()).status).toBe(200)
    expect(await after(14 * DAY + 60_000)).toBeGreaterThan(0)
    expect(await after(14 * DAY + 60_000)).toBe(0)
    expect([(await folder()).status, (await folder()).body.error.reason, (await file('given/few.zip')).status, await parts(), inStore()]).toEqual([404, 'no_folder', 404, 0, []])
    expect(await runs.bench(run)).toMatchObject({ isFolderGone: true })
    expect((await runs.events(run, 'workbench.folder_deleted')).filter(({ step }) => step === 'repair')).toHaveLength(1)
    // what was done stays in the record
    expect(await acts(run)).toHaveLength(1)
  })

  test('a person takes over in the middle, works with their own hands, and the agent goes on in the folder as they left it', async () => {
    let isHeld = true
    desk.clerk(walk(few, shell('mkdir work && cd work && echo one > a.txt'), async () => {
      while (isHeld) await Bun.sleep(20)
      return shell('cat *.txt')
    }))
    const run = await runs.start({ number: 'T-1', archive: few })
    await until('it has done something', async () => (await runs.bench(run))?.acts === 1)
    // the people whom the package names, and operators, who can stop it anyway. For whoever stands in it is not there before they are asked
    for (const [caller, status] of [[who.anna, 403], [who.hugo, 404], [who.max, 403], [who.dora, 204], [who.dora, 204], [who.emil, 409], [who.olga, 409], [who.key, 403]] as const) expect((await runs.post(run, 'take', { step: 'repair' }, caller)).status).toBe(status)
    expect(await runs.bench(run)).toMatchObject({ state: 'taken', takenBy: { id: who.dora.id, name: 'Dora' }, mayTake: true })
    isHeld = false
    const hand = (act: object, caller = who.dora, key = crypto.randomUUID()) => runs.post(run, 'hand', { step: 'repair', act }, caller, { 'idempotency-key': key })
    expect((await hand({ do: 'run', command: 'echo stolen > b.txt' }, who.emil)).body.error).toMatchObject({ reason: 'taken' })
    const key = crypto.randomUUID()
    for (let times = 0; times < 2; times++) expect((await hand({ do: 'run', command: 'pwd | xargs basename; echo two >> b.txt' }, who.dora, key)).status).toBe(204)
    expect((await acts(run)).slice(1)).toEqual(['Dora run pwd | xargs basename; echo two >> b.txt done'])
    // the agent wants to go on, and waits
    await Bun.sleep(300)
    expect(await acts(run)).toHaveLength(2)

    // a command that goes on for long shows its end while it is at work, and is ended by hand
    expect((await hand({ do: 'run', command: 'echo begun; sleep 100; echo late' })).status).toBe(204)
    await until('it shows what was printed', async () => (await runs.bench(run)).running[0]?.output.trim() === 'begun')
    expect((await runs.bench(run)).running).toMatchObject([{ command: 'echo begun; sleep 100; echo late', by: { name: 'Dora' }, isInBackground: false, outputBytes: 6 }])
    expect((await hand({ do: 'run', command: 'ls' })).body.error).toMatchObject({ reason: 'busy' })
    expect((await hand({ do: 'stop' })).status).toBe(204)
    await until('it is over', async () => (await runs.bench(run)).running.length === 0)
    expect((await hand({ do: 'stop' })).body.error).toMatchObject({ reason: 'nothing_runs' })
    expect((await acts(run)).at(-1)).toBe('Dora run echo begun; sleep 100; echo late stopped')

    expect((await runs.post(run, 'give-back', { step: 'repair' }, who.emil)).status).toBe(409)
    for (let times = 0; times < 2; times++) expect((await runs.post(run, 'give-back', { step: 'repair' }, who.dora)).status).toBe(204)
    expect((await runs.ended(run)).state).toBe('done')
    expect((await acts(run)).at(-1)).toBe('run cat *.txt done')
    expect(told()[1]).toContain('one\ntwo\n')
    expect(told()[1]).toMatch(/^A person has worked on this workbench with their own hands while you waited, .* Look before you go on\.\nThis command began in \/work\/work, /)
    expect((await runs.events(run)).filter(({ type }) => type === 'workbench.taken' || type === 'workbench.given_back')).toMatchObject([{ person: who.dora.id }, { person: who.dora.id, because: 'person' }])
    // what a person does counts for nothing in the limits of the agent
    expect(await runs.bench(run)).toMatchObject({ commands: 2, acts: 4 })
    expect((await runs.post(run, 'take', { step: 'repair' }, who.dora)).body.error).toMatchObject({ reason: 'over' })
  })

  test.each(['run', 'area', 'agent'] as const)('a stop of the %s ends the command that is at work and its box. When it is lifted, another box goes on with the same folder', async (covers) => {
    desk.clerk(walk(few, shell('echo first > done.txt'), shell('echo second >> done.txt; sleep 100'), shell('cat done.txt')))
    const run = await runs.start({ number: `S-1-${covers}`, archive: few })
    await until('the long command is at work', () => isAtWork(run, 'sleep 100'))
    const stop = await call(program, who.olga, 'POST', `${AREA}/stops`, { covers, ...(covers !== 'area' && { id: covers === 'run' ? run : 'data-clerk' }), form: 'pause', reason: 'I look at it first' })
    expect(stop.status).toBeLessThan(300)
    await until('it waits, and no box is left', async () => (await runs.bench(run)).state === 'waits' && desk.benches.count() === 0, 20_000)
    expect(await acts(run)).toEqual(['run echo first > done.txt done', 'run echo second >> done.txt; sleep 100 stopped'])
    expect((await runs.bench(run)).memory).toBeNull()
    const { body } = await call(program, who.olga, 'GET', `${AREA}/stops`)
    expect((await call(program, who.olga, 'DELETE', `${AREA}/stops/${body.stops[0].stopId}`, { reason: 'It is right' })).status).toBeLessThan(300)
    expect((await runs.ended(run)).state).toBe('done')
    expect(told().at(-1)).toContain('first\nsecond\n')
    expect(await runs.bench(run)).toMatchObject({ state: 'over', times: 2, commands: 3 })
    expect(desk.benches.count()).toBe(0)
  })

  test('stopped while the model thinks: nothing that it answers then is done, and it goes on when somebody lets it', async () => {
    let thinks = 0
    let mayAnswer = false
    desk.clerk(walk(few, shell('echo first > done.txt'), async () => {
      thinks++
      while (!mayAnswer) await Bun.sleep(20)
      return shell('echo second >> done.txt; cat done.txt')
    }))
    const run = await runs.start({ number: 'S-3', archive: few })
    await until('the model thinks', () => thinks > 0)
    expect((await call(program, who.olga, 'POST', `${AREA}/stops`, { covers: 'run', id: run, form: 'pause', reason: 'I look at it first' })).status).toBeLessThan(300)
    mayAnswer = true
    await until('it waits, and no box is left', async () => (await runs.bench(run)).state === 'waits' && desk.benches.count() === 0, 20_000)
    expect(await acts(run)).toEqual(['run echo first > done.txt done'])
    const { body } = await call(program, who.olga, 'GET', `${AREA}/stops`)
    expect((await call(program, who.olga, 'DELETE', `${AREA}/stops/${body.stops.find((one: { id: string }) => one.id === run).stopId}`, { reason: 'It is right' })).status).toBeLessThan(300)
    expect((await runs.ended(run)).state).toBe('done')
    expect(told().at(-1)).toContain('first\nsecond\n')
  })

  test('whoever cancels the run ends the box with it', async () => {
    desk.clerk(walk(few, shell('sleep 100')))
    const run = await runs.start({ number: 'S-2', archive: few })
    await until('the command is at work', () => isAtWork(run, 'sleep 100'))
    expect((await call(program, who.olga, 'POST', `${AREA}/stops`, { covers: 'run', id: run, form: 'end', reason: 'It is not needed' })).status).toBeLessThan(300)
    await until('no box is left', () => desk.benches.count() === 0, 20_000)
    expect(await runs.bench(run)).toMatchObject({ state: 'over', running: [] })
    expect((await runs.events(run)).filter(({ type }) => type === 'workbench.ended')).toHaveLength(1)
  })

  test.each(['before the service hears of it', 'while it is made'])('canceled when its box is on its way, %s: nothing of it stays', async (when) => {
    const { keeper } = desk.benches
    const open = keeper.open.bind(keeper)
    const { promise: canceled, resolve: isCanceled } = Promise.withResolvers<void>()
    const made: Array<Promise<unknown>> = []
    let asks = 0
    keeper.open = async (asked, signal) => {
      asks++
      if (when === 'while it is made') made.push(open(asked))
      await canceled
      if (when !== 'while it is made') made.push(open(asked))
      signal!.throwIfAborted()
      return open(asked, signal)
    }
    try {
      desk.clerk(walk(few, shell('sleep 100')))
      const run = await runs.start({ number: `W-${when.length}`, archive: few })
      await until('its box is on its way', () => asks > 0 && (when !== 'while it is made' || desk.benches.count() === 1))
      expect((await call(program, who.olga, 'POST', `${AREA}/stops`, { covers: 'run', id: run, form: 'end', reason: 'It is not needed' })).status).toBeLessThan(300)
      await until('the workbench is over', async () => (await runs.bench(run)).state === 'over')
      isCanceled()
      await until('the box was made', () => made.length > 0)
      await Promise.all(made)
      await until('no box is left', () => desk.benches.count() === 0, 10_000)
    } finally {
      isCanceled()
      keeper.open = open
    }
  })

  test(`${STOPPED} steps that are stopped at a moment that nobody chose leave no box and no program behind`, async () => {
    desk.clerk(walk(few, shell('echo one > one.txt'), uses('start_in_background', { command: 'sleep 300' }), shell('sleep 0.3; echo two >> one.txt'), shell('sleep 300')))
    const ends = async (nth: number): Promise<void> => {
      const run = await runs.start({ number: `R-${nth}`, archive: await runs.give(`few-${nth}.zip`, zipOf(filesOfDelivery(3, {}))) })
      await Bun.sleep(Math.random() * 2_500)
      expect((await call(program, who.olga, 'POST', `${AREA}/stops`, { covers: 'run', id: run, form: 'end', reason: 'It is not needed' })).status).toBeLessThan(300)
      expect((await runs.ended(run)).state).toBe('canceled')
      expect((await runs.bench(run))?.state ?? 'over').toBe('over')
    }
    const left = Array.from({ length: STOPPED }, (_, nth) => nth)
    await Promise.all(Array.from({ length: 4 }, async () => { for (let nth = left.pop(); nth !== undefined; nth = left.pop()) await ends(nth) }))
    await until('no box is left', () => desk.benches.count() === 0, 20_000)
    // nothing that a command began is left on this machine either
    expect(Bun.spawnSync(['pgrep', '-f', '^sleep 300$']).stdout.toString()).toBe('')
  }, 300_000)

  test('the box ends in the middle: another one gets the folder as it was after the last finished command, and none of those runs again', async () => {
    let isCrashed = false
    desk.clerk(walk(few, shell('echo one >> count.txt && mkdir deep && cd deep'), shell('echo two >> ../count.txt'), () => {
      if (!isCrashed) desk.benches.crash()
      isCrashed = true
      return shell('pwd | xargs basename; cat ../count.txt')
    }))
    const run = await runs.start({ number: 'C-1', archive: few })
    expect((await runs.ended(run)).state).toBe('done')
    expect(told().at(-1)).toContain('deep\none\ntwo\n')
    expect(await runs.bench(run)).toMatchObject({ times: 2, commands: 3 })
  })

  test('the program loses the answer of a finished command, and the box with it: the answer comes again, and the command does not run again', async () => {
    const benches = program.runtime.workbenches as unknown as StoredWorkbenches
    const act = benches.act
    const twice: unknown[][] = []
    benches.act = async (call, signal) => {
      const did = await act.call(benches, call, signal)
      if (call.wanted.do !== 'run' || !call.wanted.command.includes('once.txt') || did.is !== 'over') return did
      desk.benches.crash()
      const again = await act.call(benches, call, signal)
      twice.push([did.text, again.is === 'over' && again.text])
      return again
    }
    try {
      desk.clerk(walk(few, shell('echo once >> once.txt; echo done'), shell('wc -l < once.txt')))
      const run = await runs.start({ number: 'C-3', archive: few })
      expect((await runs.ended(run)).state).toBe('done')
      expect(told()[1]).toMatch(/\n1\n/)
      expect(await acts(run)).toEqual(['run echo once >> once.txt; echo done done', 'run wc -l < once.txt done'])
      expect(twice.every(([first, second]) => first === second)).toBe(true)
      expect(twice.length).toBeGreaterThan(0)
    } finally {
      benches.act = act
    }
  })

  test('the box ends while a command is at work: the agent hears that nobody knows how far it came, and that the folder is the one of before', async () => {
    desk.clerk(walk(few, shell('echo one > count.txt'), shell('echo lost >> count.txt; touch /tmp/never; sleep 100'), shell('cat count.txt')))
    const run = await runs.start({ number: 'C-2', archive: few })
    await until('the long command is at work', () => isAtWork(run, 'sleep 100'))
    desk.benches.crash()
    expect((await runs.ended(run)).state).toBe('done')
    expect(await acts(run)).toEqual(['run echo one > count.txt done', 'run echo lost >> count.txt; touch /tmp/never; sleep 100 gone', 'run cat count.txt done'])
    expect(told()[1]).toMatch(/ended in the middle|did not come to its end/)
    expect(told()[2]).toContain('\none\n<')
  })

  test('a package that nobody named is asked for: with a yes it comes for this run, with a no the agent hears why', async () => {
    const page = JSON.stringify({ meta: { 'api-version': '1.1' }, name: 'tabulate', files: [] })
    desk.mirror.set('/tabulate/', page)
    const load = shell('curl -sS http://packages.box/pypi/simple/tabulate/')
    desk.clerk(walk(few, load, uses('ask_for_package', { from: 'pypi', name: 'Tabulate', why: 'The table looks better with it.' }), load, uses('ask_for_package', { from: 'pypi', name: 'evil', why: 'I want it.' })))
    const run = await runs.start({ number: 'P-1', archive: few })
    const asked = await runs.approval(run, who.dora)
    expect(asked.workbench).toEqual({ step: 'repair', from: 'pypi', name: 'Tabulate', why: 'The table looks better with it.' })
    expect(asked).toMatchObject({ state: 'open', action: 'workbench:repair', title: 'Repair the files: allow the package "Tabulate" from pypi', input: { from: 'pypi', name: 'Tabulate', why: 'The table looks better with it.' }, you: { may: true } })
    expect(told()[0]).toContain('tabulate')
    expect(desk.asked.filter((path) => path.includes('tabulate'))).toEqual([])
    // an operator may take it over and does not answer the question
    for (const [caller, mayDecide] of [[who.dora, true], [who.olga, false]] as const) expect(await runs.bench(run, caller)).toMatchObject({ state: 'asks', approval: asked.id, mayTake: true, mayDecide })
    // somebody looks at it with their own hands before they answer: it waits for the same answer afterwards
    expect((await runs.post(run, 'take', { step: 'repair' }, who.dora)).status).toBe(204)
    expect((await runs.post(run, 'hand', { step: 'repair', act: { do: 'run', command: 'ls given' } }, who.dora)).status).toBe(204)
    expect((await runs.post(run, 'give-back', { step: 'repair' }, who.dora)).status).toBe(204)
    expect(await runs.bench(run, who.dora)).toMatchObject({ state: 'asks', approval: asked.id })
    expect(await runs.decide(asked.id, who.olga, 'yes')).toMatchObject({ outcome: 'refused' })
    expect(await runs.decide(asked.id, who.dora, 'yes')).toMatchObject({ outcome: 'taken' })
    const second = await (async () => {
      let found: any
      await until('somebody is asked again', async () => (found = await runs.approval(run, who.dora)).id !== asked.id)
      return found
    })()
    expect(desk.asked).toContain('/tabulate/')
    expect(await runs.decide(second.id, who.dora, 'no', 'Nobody knows this one.')).toMatchObject({ outcome: 'taken' })
    expect((await runs.ended(run)).state).toBe('done')
    expect(told()[2]).toContain('"name":"tabulate"')
    expect(told()[3]).toContain('Nobody knows this one.')
    expect(await runs.bench(run)).toMatchObject({ allowed: [{ from: 'pypi', name: 'Tabulate' }], refused: 1 })
    // a page at a time, each goes on before the last act of the one before
    const whole = (await runs.acts(run)).map(({ number }) => number)
    const turned: number[] = []
    for (let before: number | undefined, more = true; more; before = turned.at(-1)) {
      const page = (await call(program, who.dora, 'GET', `${AREA}/runs/${run}/workbenches/acts?step=repair&limit=3${before === undefined ? '' : `&before=${before}`}`)).body
      turned.push(...page.acts.map(({ number }: { number: number }) => number))
      more = page.hasMore
    }
    expect(turned).toEqual(whole)
    expect(await acts(run)).toEqual([
      'run curl -sS http://packages.box/pypi/simple/tabulate/ done', 'ask_for_package Tabulate (pypi) asks', 'Dora run ls given done', 'ask_for_package Tabulate (pypi) done', 'run curl -sS http://packages.box/pypi/simple/tabulate/ done', 'ask_for_package evil (pypi) asks', 'ask_for_package evil (pypi) refused',
    ])
  })

  test('each role sees what it may, and nobody else hears that the run is there', async () => {
    const run = await runs.start({ number: 'W-1', archive: few })
    await runs.ended(run)
    const paths = ['', '/acts?step=repair', '/folder?step=repair', '/folder/file?step=repair&path=repair.py']
    const all = async (caller: TestCaller) => Promise.all(paths.map(async (path) => (await fetch(`${program.url}${AREA}/runs/${run}/workbenches${path}`, { headers: caller.headers })).status))
    expect(await all(who.olga)).toEqual([200, 200, 200, 200])
    expect(await all(who.anna)).toEqual([200, 200, 200, 200])
    expect(await all(who.dora)).toEqual([200, 200, 200, 200])
    for (const caller of [who.globex, who.nobody]) expect(await all(caller)).toEqual([404, 404, 404, 404])
    for (const path of ['take', 'give-back']) for (const caller of [who.globex, who.nobody]) expect((await runs.post(run, path, { step: 'repair' }, caller)).status).toBe(404)
    // a step without one, and a run without one
    expect((await call(program, who.olga, 'GET', `${AREA}/runs/${run}/workbenches/acts?step=ready`)).status).toBe(404)
    expect((await call(program, who.olga, 'GET', `${AREA}/runs/run-of-nobody/workbenches`)).status).toBe(404)
  })
})
