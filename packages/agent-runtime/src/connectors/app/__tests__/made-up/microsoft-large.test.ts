/** Very large libraries, files and lists at the made-up SharePoint (ACT-3, #2137): a library with 100,000 files, a file of 2 GB, and a list with 30,000 entries. */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { microsoftWorld } from './microsoft-world.ts'

const w = microsoftWorld()
const site = 'https://fabrikam.sharepoint.com/sites/finance'
const contracts = async (): Promise<string> => (await w.out('find-libraries', { site })).find(({ name }: any) => name === 'Contracts').library
/** What a question gives, how long it takes, and how often the system was asked. */
async function measured(action: string, input: JsonObject) {
  w.asked.length = 0
  const from = performance.now()
  const outcome = await w.done(action, input)
  return { outcome, output: outcome.output as any, ms: performance.now() - from, calls: w.asked.length }
}

describe('a library with 100,000 files', () => {
  test('one is found by its name with at most three requests and within three seconds, and then read', async () => {
    const library = await contracts()
    await w.tell('library', { in: 'Finance/Contracts', holds: 100_000 })
    for (const words of ['Report 098765', '"Report 098765.txt"']) {
      const { output, ms, calls } = await measured('find-in-site', { site, words, kind: 'file' })
      expect(output).toHaveLength(1)
      expect(output[0]).toMatchObject({ kind: 'file', name: 'Report 098765.txt', library })
      expect(calls).toBeLessThanOrEqual(3)
      expect(ms).toBeLessThan(3_000)
      const read = await measured('read-file', { library, file: output[0].file })
      expect(new TextDecoder().decode((read.outcome as any).files[0].bytes)).toBe('A report')
    }
    // whoever knows where it lies needs no search
    expect((await measured('read-file', { library, file: 'Archive/Report 000007.txt' })).output).toMatchObject({ name: 'Report 000007.txt' })
    // without the search all names are read, and that ends with a word about it
    const { outcome, calls } = await measured('find-files', { library, words: 'Report 098765' })
    expect(calls).toBeLessThanOrEqual(25)
    expect(((outcome as any).notes ?? []).join(' ')).toMatch(/more than 5000 things, and not all were looked through.*"find-in-site"/)
  }, 60_000)
})

describe('a file of 2 GB', () => {
  test('is moved, copied, renamed, checked out and shown with its rights, and never comes into a case', async () => {
    await w.tell('site', { site: 'Finance', app: 'fullcontrol', owners: ['olivia', 'mia'] })
    const library = await contracts()
    const { id: file } = await w.tell('file', { in: 'Finance/Contracts', path: 'Recording.mp4', text: 'x', by: 'mia', seems: 2 * 1024 ** 3 })
    const at = { library, file }
    expect(await w.out('find-files', { library })).toContainEqual(expect.objectContaining({ name: 'Recording.mp4', size: 2 * 1024 ** 3 }))
    for (const [action, more] of [['read-file', {}], ['read-version', { version: '1.0' }]] as Array<[string, JsonObject]>) {
      w.asked.length = 0
      expect(await w.ask(action, { ...at, ...more })).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringMatching(/2048 MB.*at most 100 MB/) })
      expect(w.asked.filter((one) => one.includes('content') || one.includes('/files/'))).toEqual([])
    }
    await w.done('make-folder', { library, name: 'Films' })
    await w.done('move-file', { ...at, to: 'Films' })
    await w.done('rename-file', { ...at, name: 'Interview.mp4' })
    await w.done('check-out-file', at)
    await w.done('check-in-file', { ...at, comment: 'Seen' })
    await w.refused('copy-file', { ...at, name: 'Copy' }, /ends with ".mp4", and "Copy" does not/)
    expect(await w.out('copy-file', { ...at, name: 'Copy.mp4' })).toMatchObject({ name: 'Copy.mp4' })
    expect(await w.out('list-versions', at)).not.toHaveLength(0)
    expect((await w.done('read-who-may-open', at)).kind).toBe('done')
  })
})

describe('a list with 30,000 entries', () => {
  const list = `${site}/Lists/Large`
  beforeEach(async () => {
    await w.tell('site', { site: 'Finance', app: 'manage', owners: ['mia'] })
    await w.tell('list', { site: 'Finance', name: 'Large', columns: { Country: 'text, indexed', City: 'text', State: 'choice: Open, Paid, Late', Note: 'text' }, items: Array.from({ length: 30_000 }, (_, at) => ({ Title: `S${at}`, Country: at % 1000 === 0 ? 'NO' : 'DE', City: `C${at % 7}`, State: at % 10 === 0 ? 'Late' : 'Open' })) })
  })

  test('a question about a column with an index is answered, and one without says what to do', async () => {
    const { output, ms } = await measured('find-list-items', { list, conditions: [{ field: 'Country', is: 'same', value: 'NO' }] })
    expect(output).toHaveLength(30)
    expect(ms).toBeLessThan(3_000)
    await w.refused('find-list-items', { list, conditions: [{ field: 'City', is: 'same', value: 'C3' }] }, /more than 5,000 entries.*"City" has none\. Ask for "Country" alone\..*"Indexed columns"/)
    // one more goes in, and is changed and deleted, however many there are
    const { item } = await w.out('make-list-item', { list, more: { Title: 'new', State: 'Open' } })
    await w.done('change-list-item', { list, item, more: { State: 'Paid' } })
    await w.done('delete-list-item', { list, item })
  }, 60_000)
  test('what hangs on a column is counted over all of them', async () => {
    const outcome = await w.done('change-list-column', { list, column: 'State', choices: ['Open', 'Paid'] })
    expect((outcome as any).notes.join(' ')).toMatch(/3,?000/)
    await w.refused('delete-list-column', { list, column: 'City' }, /Something stands in the column "City"/)
    await w.done('delete-list-column', { list, column: 'Note' })
  }, 60_000)
  test('whoever deletes it sees how many there are, and all of them come back', async () => {
    const { thrown } = await w.out('delete-list', { list })
    expect((await w.ask('find-list-items', { list })).kind).toBe('refused')
    await w.done('bring-back-file', { site, thrown })
    expect(await w.out('find-list-items', { list, conditions: [{ field: 'Country', is: 'same', value: 'NO' }] })).toHaveLength(30)
  }, 60_000)
})
