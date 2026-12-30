/** SharePoint beside its files: a folder with its versions and its rights, a page, a site below, and a list with its columns (ACT-3, #2137). */
import { about, type Here, lacks, type Round } from '../round.ts'
import { always, has, TEXT } from './help.ts'

/** Everything goes into the bin of the site, where an administrator can empty it. */
export const SITES_BACK: Round['back'] = {
  'copy-file': ({ file, library }) => ['delete-file', { file, library }],
  'make-site-below': ({ site }) => ['delete-site-below', { site }],
  'make-page': ({ page }, { site }) => ['delete-page', { site, page }],
  'make-list': ({ list }) => ['delete-list', { list }],
}
/** `made`: what it is there for. Without that, nobody waits for it. */
const hasFile = (made: unknown, words: string) => about(made, (all: any[]) => all.some(({ name }) => name === words))

export async function sitesRound(here: Here, libraries: readonly any[]): Promise<void> {
  const { read, make, change, before, start, part, pick, given, name, mark, at, file, isProgram, skip } = here
  const site = given('site')
  const { library } = pick(libraries, always, 'a library on this site')
  // the search of Microsoft and its list of the newest files are for people
  if (isProgram) skip(['list-recent-files', 'find-in-site'], 'person_needed')
  // an answer without anything in it looks different: https://learn.microsoft.com/en-us/graph/api/resources/searchhitscontainer
  else await read('find-in-site', { site, words: `${mark} qzxv` }, { has: (all: any[]) => all.length === 0 })

  const { file: folder } = await make('make-folder', { name: name('files with versions'), library })
  const { file: other } = await make('make-folder', { name: name('another folder'), library })
  await part(async () => {
    const chosen = { library, folder, own: true }
    await before('file-came', chosen)
    const { file: put } = await make('put-file', { content: file(`${mark}, 3.txt`, TEXT, name('a file')), folder, library })
    const its = { file: put, library }
    await start('file-came', chosen, { file: put, isNew: true }, { within: '10m' })
    const renamed = await change('rename-file', { ...its, name: `${mark}, 4.txt` })
    await change('rename-file-back', { ...its, before: renamed.before }, { has: { name: `${mark}, 3.txt` } })
    const moved = await change('move-file', { ...its, toFolder: other })
    await read('read-file-facts', its, { has: { folder: other } })
    await change('move-file-back', { ...its, movedFrom: moved.movedFrom }, { has: { folder } })
    await make('copy-file', { ...its, toFolder: other, name: `${mark}, 5.txt` })

    await change('check-out-file', its)
    await change('replace-file', { ...its, content: file(`${mark}, 3.txt`, TEXT, name('another text')) })
    await change('check-in-file', { ...its, comment: name('a comment') })
    await change('check-out-file', its)
    await change('undo-check-out', its)
    const versions = await read('list-versions', its, { has: (all: any[]) => all.length > 1 && all[0].isNow })
    const { version } = pick([...versions].reverse(), always, 'an older version of this file')
    await read('read-version', { ...its, version }, { holds: name('a file') })
    const went = await change('go-back-to-version', { ...its, version })
    await read('read-file', its, { holds: name('a file') })
    await change('leave-older-version', { ...its, version: went.version })
    if (!isProgram) await read('list-recent-files', { site, since: at(-60) }, { within: '10m', has: hasFile(put, `${mark}, 3.txt`) })
  })
  await part(async () => {
    const its = { file: folder, library }
    await read('read-who-may-open', its, { has: { isInherited: true } })
    await change('end-inherited-rights', its, { has: { isInherited: false } })
    await change('give-right', { ...its, who: given('colleague'), may: 'read' }, { has: { people: (all: any[]) => all.some(({ may, mail }) => may === 'read' && String(mail).toLowerCase() === String(given('colleague')).toLowerCase()) } })
    const taken = await change('take-right-away', { ...its, who: given('colleague') })
    await change('put-rights-back', { ...its, before: taken.before })
    await change('inherit-rights-again', its, { has: { isInherited: true } })
  })
  await part(async () => {
    const { file: put } = await make('put-file', { content: file(`${mark}, 6.txt`, TEXT, name('one that comes back')), folder, library })
    await change('delete-file', { file: put, library })
    const { thrown } = pick(await read('list-thrown-away', { site, words: `${mark}, 6` }, { within: '1m', has: hasFile(put, `${mark}, 6.txt`) }), always, 'this file in the bin')
    await change('bring-back-file', { site, thrown }, { has: { name: `${mark}, 6.txt` } })
  })

  await part(async () => {
    const its = await read('read-site', { site })
    await read('find-sites', { words: its.name })
    await read('list-content-kinds', { site })
    await read('list-sites-below', { site })
    const { site: below } = await make('make-site-below', { site, name: name('a site') })
    await read('list-sites-below', { site }, { within: '1m', has: has('site', below) })
    if (!isProgram) await read('find-in-site', { site, words: mark }, { within: '30m', has: about(below, (all: any[]) => all.length > 0) })
  })
  await part(async () => {
    const { page } = await make('make-page', { site, title: name('a page'), blocks: [{ kind: 'heading', text: 'Travel' }, { kind: 'text', text: name('a text & more <b>') }, { kind: 'table', rows: [['Night', '120']] }] })
    const its = { site, page }
    await read('read-page', its, { has: { title: name('a page'), isPublished: false, blocks: (all: any[]) => all.some(({ text }) => String(text).includes(name('a text & more <b>'))) } })
    const changed = await change('change-page', { ...its, title: name('a changed page'), blocks: [{ kind: 'text', text: 'At the end.' }], where: 'after' })
    await change('put-page-back', { ...its, before: changed.before, version: changed.version }, { has: { title: name('a page') } })
    await change('publish-page', its, { has: { isPublished: true } })
    await read('list-pages', { site, words: mark }, { within: '1m', has: has('page', page) })
    await change('unpublish-page', its)
  })

  await part(async () => {
    // whoever cannot reach SharePoint's own interface could make a list and not take it away again
    const there = await read('list-folders-in-list', { list: pick(await read('find-lists', { site }), always, 'a list on this site').list })
    const { list } = await make('make-list', { site, name: name('a list'), about: lacks(there) === null ? 'A check.' : there, columns: [{ name: 'Amount', kind: 'number' }] })
    const { column } = await change('add-list-column', { list, name: 'State', kind: 'choice', choices: ['Open', 'Paid'] })
    await read('list-columns', { list }, { has: has('column', column) })
    const columned = await change('change-list-column', { list, column, name: 'Condition', choices: ['Open', 'Paid', 'Refused'] })
    await change('put-list-column-back', { list, column, before: columned.before }, { has: { name: 'State' } })
    await change('delete-list-column', { list, column })
    const chosen = { list, own: true }
    await before('list-item-came', chosen)
    const { item } = await change('make-list-item', { list, more: { Title: name('an entry with a file') } })
    await start('list-item-came', chosen, { item }, { within: '10m' })
    await change('add-item-file', { list, item, content: file(`${mark}.txt`, TEXT, name('a file at an entry')) })
    await read('list-item-files', { list, item }, { has: hasFile(item, `${mark}.txt`) })
    await read('read-item-file', { list, item, name: `${mark}.txt` }, { holds: name('a file at an entry') })
    await change('delete-item-file', { list, item, name: `${mark}.txt` })
    const renamed = await change('change-list', { list, name: name('a changed list') })
    await change('put-list-back', { list, before: renamed.before }, { has: { name: name('a list') } })
  })
}
