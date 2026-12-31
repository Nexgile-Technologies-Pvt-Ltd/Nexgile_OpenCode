/** Names with `#`, `%`, spaces, umlauts, quotes and emoji, and a library with another name, in every action of SharePoint and the mail folders (ACT-3, #2137). */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { ADAM, microsoftWorld } from './microsoft-world.ts'

const w = microsoftWorld()
const site = 'https://fabrikam.sharepoint.com/sites/finance'
const LIBRARY = "Größe & Co's 100 % #1"
const [FOLDER, OTHER] = ["Müller's 50 % + #2 (neu)", 'Größe #3 & %20'] as const
const NAME = "Zoë's plan 100% #1 & größer 😀.txt"
const RENAMED = 'Ünï #7 50%25 =.txt'
let library = ''
beforeEach(async () => {
  await w.tell('site', { site: 'Finance', app: 'fullcontrol', owners: ['mia'], members: ['eddie'] })
  await w.tell('library', { in: `Finance/${LIBRARY}`, new: true })
  library = (await w.out('find-libraries', { site })).find(({ name }: any) => name === LIBRARY).library
})
const text = (outcome: any): string => new TextDecoder().decode(outcome.files[0].bytes)

describe('odd names', () => {
  test('a file and its folder, in each action', async () => {
    expect((await w.out('make-folder', { library, name: FOLDER })).name).toBe(FOLDER)
    await w.done('make-folder', { library, name: OTHER })
    const path = `${FOLDER}/${NAME}`
    const { file } = await w.out('put-file', { library, folder: FOLDER, content: w.file(NAME, 'one', 'text/plain') })
    // by its path and by its number
    for (const which of [path, file]) expect(text(await w.done('read-file', { library, file: which }))).toBe('one')
    expect((await w.out('find-files', { library, folder: FOLDER })).map(({ name }: any) => name)).toEqual([NAME])
    expect((await w.out('find-files', { library, words: '100% #1' })).map((one: any) => one.path)).toEqual([path])
    expect((await w.out('find-in-site', { site, words: 'größer', kind: 'file' })).map(({ name }: any) => name)).toEqual([NAME])
    // checked out by its path, changed, in again, and back to the first version
    await w.done('check-out-file', { library, file: path })
    await w.done('replace-file', { library, file: path, content: w.file(NAME, 'two', 'text/plain') })
    await w.done('check-in-file', { library, file: path, comment: "100 % #1 'ok' ü" })
    const versions = await w.out('list-versions', { library, file: path })
    expect(versions[0]).toMatchObject({ comment: "100 % #1 'ok' ü" })
    const first = versions.at(-1).version
    expect(text(await w.done('read-version', { library, file: path, version: first }))).toBe('one')
    await w.done('go-back-to-version', { library, file: path, version: first })
    expect(text(await w.done('read-file', { library, file: path }))).toBe('one')
    // a copy, another name, another folder
    expect(await w.out('copy-file', { library, file: path, toFolder: OTHER, name: RENAMED })).toMatchObject({ name: RENAMED })
    await w.done('rename-file', { library, file: path, name: RENAMED })
    await w.done('move-file', { library, file: `${FOLDER}/${RENAMED}`, to: OTHER, sameName: 'other_name' }).catch(() => w.done('move-file', { library, file: `${FOLDER}/${RENAMED}`, to: '' }))
    // into the bin and back
    const moved = (await w.out('find-files', { library, words: 'Ünï #7' })).find((one: any) => one.file === file)
    expect(moved).toBeDefined()
    await w.done('delete-file', { library, file })
    const [thrown] = await w.out('list-thrown-away', { site, words: '#7' })
    expect(thrown.name).toBe(moved.name)
    await w.done('bring-back-file', { site, thrown: thrown.thrown })
    expect((await w.out('find-files', { library, words: 'Ünï #7' })).map((one: any) => one.path)).toContain(moved.path)
  })
  test('rights of a library, a folder and a file, read, changed and put back', async () => {
    await w.done('make-folder', { library, name: FOLDER })
    const path = `${FOLDER}/${NAME}`
    await w.done('put-file', { library, folder: FOLDER, content: w.file(NAME, 'one', 'text/plain') })
    for (const at of [{ library }, { library, file: FOLDER }, { library, file: path }] as JsonObject[]) {
      const before = await w.out('read-who-may-open', at)
      await w.agreed('end-inherited-rights', at)
      const given = await w.agreed('give-right', { ...at, who: ADAM, may: 'read' })
      expect(JSON.stringify(await w.out('read-who-may-open', at))).toContain(ADAM)
      await w.agreed('put-rights-back', { ...at, before: given.before })
      await w.agreed('inherit-rights-again', at)
      expect(await w.out('read-who-may-open', at)).toEqual(before)
    }
  })
  test('a list, its column, its folder and the files at an entry', async () => {
    const name = "Größe & Co's 100 % #1 Liste"
    const { list, columns } = await w.out('make-list', { site, name, columns: [{ name: 'Größe in % #', kind: 'text' }, { name: "Zustand's", kind: 'choice', choices: ['50 % #1', "Müller's"] }] })
    expect((await w.out('find-lists', { site })).map((one: any) => one.name)).toContain(name)
    const [, size, state] = columns.map(({ field }: any) => field)
    const more = { [size]: '100 % #2', [state]: '50 % #1' }
    const { item } = await w.out('make-list-item', { list, more: { Title: NAME, ...more } })
    expect(await w.out('read-list-item', { list, item })).toMatchObject({ title: NAME })
    expect(Object.values(w.state().lists[name].items[0])).toEqual(expect.arrayContaining(Object.values(more)))
    expect(await w.out('find-list-items', { list, conditions: [{ field: state, is: 'same', value: '50 % #1' }] })).toHaveLength(1)
    await w.done('change-list-column', { list, column: 'Größe in % #', name: 'Länge #2 %' })
    await w.done('add-item-file', { list, item, content: w.file(NAME, 'hung', 'text/plain') })
    expect(text(await w.done('read-item-file', { list, item, name: NAME }))).toBe('hung')
    const gone = await w.out('delete-item-file', { list, item, name: NAME })
    await w.done('bring-back-file', { site: gone.site, thrown: gone.thrown })
    expect(await w.out('list-item-files', { list, item })).toEqual([{ name: NAME }])
    await w.done('change-list', { list, name: 'Ö 100 % #9' })
    const { thrown } = await w.out('delete-list', { list })
    await w.done('bring-back-file', { site, thrown })
    expect((await w.out('find-lists', { site })).map((one: any) => one.name)).toContain('Ö 100 % #9')
  })
  test('a page and a site below', async () => {
    const title = "Größe & Co's 100 % #1 <b>neu</b> 😀 שלום"
    const { page } = await w.out('make-page', { site, title, blocks: [{ kind: 'text', text: '50 % #2' }] })
    expect((await w.out('read-page', { site, page })).title).toBe(title)
    await w.done('publish-page', { site, page })
    expect((await w.out('list-pages', { site, words: '100 % #1' })).map((one: any) => one.title)).toEqual([title])
    const below = await w.out('make-site-below', { site, name: "Größe & Co's 100 % #1" })
    expect(await w.out('read-site', { site: below.site ?? below.link })).toMatchObject({ name: "Größe & Co's 100 % #1" })
  })
  test('folders of mails and the files in a mail', async () => {
    const { folder } = await w.out('make-mail-folder', { name: 'Müller 100 % #1 & "neu"' })
    const { immutable_id: mail } = await w.tell('mail', { to: 'mia', from: 'otto', subject: 'Größe 100 % #1', text: 'See the file', files: [{ name: NAME, text: 'hung' }] })
    await w.done('move-mail', { mail, folder })
    expect((await w.out('find-mails', { folder })).map((one: any) => one.subject)).toEqual(['Größe 100 % #1'])
    const saved = await w.done('save-attachments', { mails: [mail] })
    expect((saved as any).files.map((one: any) => one.name)).toEqual([NAME])
    await w.done('rename-mail-folder', { folder, name: 'Ünï #7 50%25' })
    const deleted = await w.out('delete-mail-folder', { folder })
    await w.done('bring-back-mail-folder', deleted)
    expect((await w.out('find-folders', {})).map((one: any) => one.name)).toContain('Ünï #7 50%25')
  })
})
