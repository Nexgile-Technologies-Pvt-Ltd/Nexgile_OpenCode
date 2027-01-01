/** "A document was changed" and "A task is due today": once for each, whenever somebody looks. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { docsWorld } from './google-docs-world.ts'
import { APP, EDDIE } from './google-world.ts'

const w = docsWorld()
const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** Looks as the Runtime does it: again ten minutes back each time, and what has started a run once does not start another one. */
function watch(start: 'document-changed' | 'task-due', chosen: JsonObject, every = MINUTE) {
  const seen = new Set<string>()
  const began = w.now().getTime()
  let last = began
  return {
    async after(ms: number): Promise<any[]> {
      const told: any[] = []
      for (let at = 0; at < ms; at += every) {
        w.later(every)
        const since = new Date(Math.max(began, last - 10 * MINUTE))
        const found = await w.connector.happened({ areaId: 'office', connection: 'desk', app: APP, start, version: '1', since, until: w.now(), chosen } as never)
        if (!found.ok) throw new Error(`${found.code}: ${found.message}`)
        last = w.now().getTime()
        for (const { name, output } of found.entries) if (!seen.has(name)) { seen.add(name); told.push(output) }
      }
      return told
    },
    /** Nobody has looked for so long. */
    async pause(ms: number): Promise<any[]> { w.later(ms - every); return this.after(every) },
    async refused(words: RegExp) {
      const found = await w.connector.happened({ areaId: 'office', connection: 'desk', app: APP, start, version: '1', since: new Date(last), until: w.now(), chosen } as never)
      expect(found).toMatchObject({ ok: false, message: expect.stringMatching(words) })
    },
  }
}
const typed = (document: string, text: string, by = 'eddie') => w.tell('type_in_document', { document, text, by })

describe('a document was changed', () => {
  test('once, when nobody has typed for two minutes', async () => {
    const document = await w.shared('Hello.')
    const looks = watch('document-changed', { document })
    expect(await looks.after(5 * MINUTE)).toEqual([])
    for (let i = 0; i < 6; i++) { await typed(document, ` ${i}`); expect(await looks.after(MINUTE)).toEqual([]) }
    const told = await looks.after(20 * MINUTE)
    expect(told).toEqual([{ document, name: 'Contract', folder: expect.any(String), changedAt: '2027-03-22T09:10:00Z', changedBy: expect.stringMatching(/Eddie/), link: `https://docs.google.com/document/d/${document}/edit` }])
    await typed(document, ' again')
    expect(await looks.after(20 * MINUTE)).toHaveLength(1)
  })
  test('after so long a pause as somebody has chosen, and at once', async () => {
    const document = await w.shared('Hello.')
    const [slow, fast] = [watch('document-changed', { document, quiet: 5 }), watch('document-changed', { document, quiet: 0 })]
    w.later(MINUTE)
    await typed(document, ' x')
    expect(await fast.after(MINUTE)).toHaveLength(1)
    expect(await slow.after(3 * MINUTE)).toEqual([])
    expect(await slow.after(3 * MINUTE)).toHaveLength(1)
  })
  test('not by the account of the connection itself, unless somebody wants it, and never lost behind it', async () => {
    const document = await w.shared('Hello.')
    const [others, all] = [watch('document-changed', { document }), watch('document-changed', { document, own: true })]
    w.later(MINUTE)
    await w.done('insert-text', { document, text: 'By the agent.' })
    expect(await others.after(10 * MINUTE)).toEqual([])
    expect(await all.after(MINUTE)).toHaveLength(1)
    // Eddie types, and the agent writes a moment later
    await typed(document, ' By Eddie.')
    w.later(20_000)
    await w.done('insert-text', { document, text: 'By the agent again.' })
    expect(await others.after(10 * MINUTE)).toMatchObject([{ changedBy: expect.stringMatching(/Eddie/) }])
  })
  test('of any document of a folder, a new one too, and no other file', async () => {
    const folder = (await w.tell('file', { in: 'mia', name: 'Minutes', type: 'folder' })).id
    await w.tell('share_file', { file: folder, with: 'eddie', role: 'writer' })
    const first = (await w.tell('file', { in: 'mia/Minutes', name: 'Monday', type: 'document', text: 'x' })).id
    const looks = watch('document-changed', { folder: `https://drive.google.com/drive/folders/${folder}` })
    expect(await looks.after(10 * MINUTE)).toEqual([])
    await typed(first, ' y')
    await w.tell('file', { in: 'mia/Minutes', name: 'Tuesday', type: 'document', text: 'x', by: 'eddie' })
    await w.tell('file', { in: 'mia/Minutes', name: 'a.pdf', text: 'x', by: 'eddie' })
    await w.tell('file', { in: 'mia', name: 'Elsewhere', type: 'document', text: 'x', by: 'eddie' })
    const told = await looks.after(10 * MINUTE)
    expect(told.map(({ name, folder: at }) => [name, at]).sort()).toEqual([['Monday', folder], ['Tuesday', folder]])
  })
  test('while nobody has looked for a day', async () => {
    const document = await w.shared('Hello.')
    const looks = watch('document-changed', { document })
    await looks.after(MINUTE)
    await typed(document, ' x')
    expect(await looks.pause(24 * HOUR)).toHaveLength(1)
    expect(await looks.after(15 * MINUTE)).toEqual([])
  })
  test('says what is wrong with its settings', async () => {
    const document = await w.shared('Hello.')
    await watch('document-changed', {}).refused(/Name one document in "document", or a folder/)
    await watch('document-changed', { document, folder: document }).refused(/not both/)
    const pdf = (await w.tell('file', { in: 'mia', name: 'a.pdf', text: 'x' })).id
    await watch('document-changed', { document: pdf }).refused(/"a.pdf" is no document/)
    await watch('document-changed', { folder: 'x y' }).refused(/number of a folder/)
  })
})

describe('a task is due today', () => {
  const at = async (time: string) => w.later(new Date(time).getTime() - w.now().getTime())
  test('once, when its day begins where the people are', async () => {
    await w.tell('task', { title: 'Call Kim', due: '2027-03-23', notes: 'Soon' })
    await w.tell('task', { title: 'Later', due: '2027-03-25' })
    await w.tell('task', { title: 'Done', due: '2027-03-23', done: true })
    await w.tell('task', { title: 'No day' })
    await at('2027-03-22T20:00:00Z')
    const looks = watch('task-due', { zone: 'Europe/Berlin' }, 5 * MINUTE)
    // midnight there is 23:00 in UTC
    expect(await looks.after(3 * HOUR - 5 * MINUTE)).toEqual([])
    expect(await looks.after(10 * MINUTE)).toMatchObject([{ title: 'Call Kim', note: 'Soon', due: '2027-03-23', isDone: false, at: '2027-03-22T23:00:00Z' }])
    expect(await looks.after(12 * HOUR)).toEqual([])
  })
  test('not before the hour that somebody has chosen, also on the days when the clocks change', async () => {
    for (const due of ['2027-03-27', '2027-03-28', '2027-03-29']) await w.tell('task', { title: due, due })
    await at('2027-03-26T12:00:00Z')
    const looks = watch('task-due', { zone: 'Europe/Berlin', from: '08:00' }, 15 * MINUTE)
    // the clocks go forward on the 28th at 2 in the morning
    expect((await looks.after(4 * 24 * HOUR)).map(({ title, at: when }) => [title, when])).toEqual([['2027-03-27', '2027-03-27T07:00:00Z'], ['2027-03-28', '2027-03-28T06:00:00Z'], ['2027-03-29', '2027-03-29T06:00:00Z']])
  }, 30_000)
  test('when somebody gives it this day in the course of it, and anew with another day', async () => {
    await at('2027-03-23T10:00:00Z')
    const looks = watch('task-due', {}, 5 * MINUTE)
    expect(await looks.after(HOUR)).toEqual([])
    const { task } = await w.out('make-task', { title: 'Now', due: '2027-03-23' })
    expect(await looks.after(HOUR)).toMatchObject([{ title: 'Now', at: '2027-03-23T11:00:00Z' }])
    await w.done('change-task', { task, due: '2027-03-24' })
    expect(await looks.after(12 * HOUR - 5 * MINUTE)).toEqual([])
    expect(await looks.after(2 * HOUR)).toMatchObject([{ title: 'Now', due: '2027-03-24', at: '2027-03-24T00:00:00Z' }])
  }, 30_000)
  test('of one list or of all, of the person who is named', async () => {
    await w.tell('task', { title: 'In Offers', list: 'Offers', due: '2027-03-23' })
    await w.tell('task', { title: 'In mine', due: '2027-03-23' })
    await w.tell('task', { title: 'Of Eddie', due: '2027-03-23', person: 'eddie' })
    await at('2027-03-22T23:50:00Z')
    const each = [watch('task-due', { list: 'Offers' }, 5 * MINUTE), watch('task-due', {}, 5 * MINUTE), watch('task-due', { person: EDDIE }, 5 * MINUTE)]
    const start = w.now().getTime()
    const told: string[][] = []
    for (const looks of each) { w.later(start - w.now().getTime()); told.push((await looks.after(20 * MINUTE)).map(({ title }) => title).sort()) }
    expect(told).toEqual([['In Offers'], ['In mine', 'In Offers'].sort(), ['Of Eddie']])
  })
  test('for the days on which nobody has looked', async () => {
    for (const due of ['2027-03-23', '2027-03-24', '2027-03-25']) await w.tell('task', { title: due, due })
    const looks = watch('task-due', {}, 5 * MINUTE)
    await looks.after(5 * MINUTE)
    expect((await looks.pause(3 * 24 * HOUR)).map(({ title }) => title)).toEqual(['2027-03-23', '2027-03-24', '2027-03-25'])
  })
  test('says what is wrong with its settings', async () => {
    await watch('task-due', { zone: 'Mars/Base' }).refused(/time zone|Mars/)
    await watch('task-due', { from: '25:00' }).refused(/from|25:00/)
    await watch('task-due', { list: 'Nowhere' }).refused(/no list "Nowhere"/)
  })
})
