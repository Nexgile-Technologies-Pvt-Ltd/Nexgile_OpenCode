/** Changes of mails and files (ACT-3, #2137), with a line that breaks at each of their requests. */
import { OTTO, ADAM, EDDIE, microsoftWorld } from './microsoft-world.ts'
import { type OnceCase, onceEach } from './microsoft-once.ts'

const w = microsoftWorld()
const site = 'https://fabrikam.sharepoint.com/sites/finance'
const mail = async (more: object = {}): Promise<string> => (await w.tell('mail', { to: 'mia', from: OTTO, subject: 'Offer', text: 'Here it is.', cc: ['eddie'], files: [{ name: 'offer.txt', text: 'A' }], ...more })).immutable_id
const folder = async (name = 'Offers'): Promise<string> => (await w.out('make-mail-folder', { name })).folder
const begin = async (): Promise<string> => {
  await w.tell('site', { site: 'Finance', app: 'write' })
  return (await w.out('find-libraries', { site }))[0].library
}
const file = async (path = 'A/Offer.txt', text = 'One'): Promise<{ library: string; file: string }> => {
  const library = await begin()
  return { library, file: (await w.tell('file', { in: 'Finance', path, text, by: 'adam' })).id }
}
const twice = async () => {
  const its = await file()
  await w.tell('file', { in: 'Finance', path: 'A/Offer.txt', text: 'Two', by: 'eddie' })
  return { ...its, version: '1.0' }
}
const contents = async (_: unknown, { file: id, library }: any) => (await w.done('read-file', { file: id, library }) as any).files.map(({ bytes }: any) => new TextDecoder().decode(bytes))

const CASES: OnceCase[] = [
  ['answer-all', 'one answer to everybody', async () => ({ mail: await mail(), to: [OTTO], cc: [EDDIE], text: 'Yes', files: [w.file('a.pdf', 'a')] })],
  ['forward-mail', 'with its files', async () => ({ mail: await mail(), to: [ADAM], text: 'Look' })],
  ['copy-mail', 'one copy', async () => ({ mail: await mail(), folder: await folder() })],
  ['delete-mail', 'into the bin', async () => ({ mail: await mail() })],
  ['make-mail-folder', 'one folder', async () => ({ name: 'Offers', in: await folder('Work') })],
  ['rename-mail-folder', 'and what it was called', async () => ({ folder: await folder(), name: 'Old offers' })],
  ['rename-mail-folder-back', 'the name of before', async () => { const its = await folder(); await w.out('rename-mail-folder', { folder: its, name: 'New' }); return { folder: its, before: 'Offers' } }],
  ['delete-mail-folder', 'with where it was', async () => ({ folder: await folder() })],
  ['bring-back-mail-folder', 'where it was', async () => { const gone = await w.out('delete-mail-folder', { folder: await folder() }); return { folder: gone.folder, from: gone.from } }],
  ['rename-file', 'and what it was called', async () => ({ ...(await file()), name: 'Order.txt' })],
  ['rename-file-back', 'the name of before', async () => { const its = await file(); await w.out('rename-file', { ...its, name: 'Order.txt' }); return { ...its, before: 'Offer.txt' } }],
  ['move-file', 'and where it was', async () => { const its = await file(); await w.tell('file', { in: 'Finance', path: 'B/x.txt', text: 'x' }); return { ...its, toFolder: 'B' } }],
  ['move-file-back', 'where it was', async () => { const its = await file(); await w.tell('file', { in: 'Finance', path: 'B/x.txt', text: 'x' }); const { movedFrom } = await w.out('move-file', { ...its, toFolder: 'B' }); return { ...its, movedFrom } }],
  ['copy-file', 'one copy', async () => { const its = await file(); await w.tell('file', { in: 'Finance', path: 'B/x.txt', text: 'x' }); return { ...its, toFolder: 'B' } }],
  ['copy-file', 'one copy beside it, with another name', async () => ({ ...(await file()), name: 'Second.txt' })],
  ['check-out-file', 'by us', file],
  ['check-in-file', 'one version with its comment', async () => { const its = await file(); await w.out('check-out-file', its); return { ...its, comment: 'Done' } }],
  ['undo-check-out', 'as before', async () => { const its = await file(); await w.out('check-out-file', its); return its }],
  ['go-back-to-version', 'one more version with the text of then', twice, contents],
  ['leave-older-version', 'the text that was there before', async () => { const its = await twice(); const gone = await w.out('go-back-to-version', its); return { file: its.file, library: its.library, version: gone.version } }, contents],
  ['bring-back-file', 'out of the bin', async () => { const its = await file(); await w.out('delete-file', its); return { site, thrown: (await w.out('list-thrown-away', { site }))[0].thrown } }],
]
onceEach(w, CASES)
