/** Files on the page of the documents: three at once, a wait when the service asks for one, another try, and nothing after the page is gone. */
import { bombFile, type MadeFile, zipFile } from '@nexgile/file-readers/testing/archive-file'
import { emlFile, msgFile } from '@nexgile/file-readers/testing/message-file'
import { describe, expect, test } from 'bun:test'
import type { DocumentTypes } from '../../assistant/attached'
import { decode } from '../iconv-lite'
import { MOST_FILES } from '../open-files'
import { EVERY_TYPE, ReadingStore, WITH_ARCHIVES } from '../reading-store'

const IDS = { orgId: 'o', projectId: 'p' }
const file = (name: string, text = 'A lamp.', type = '') => new File([text], name, { type })
type Answer = (name: string, signal: AbortSignal) => Promise<unknown>
const refused = (status: number, code: string, more: object = {}) => Object.assign(new Error(code), { status, code, ...more })
const wasRead = (name: string, title: string | null = null) => ({ name, title, text: 'A lamp.', pages: null, scanned: 0, unseen: 0 })
function begin(answer: Answer, types?: DocumentTypes) {
  const waits: number[] = []
  const calls: string[] = []
  const store = new ReadingStore({ call: (async (_: string, { query }: { query: { name: string } }, { signal }: { signal: AbortSignal }) => { calls.push(query.name); return await answer(query.name, signal) }) as never }, IDS, { wait: async (seconds) => void waits.push(seconds), ...(types && { types }) })
  const states = () => store.getSnapshot().map(({ name, state }) => `${name} ${state}`)
  const settled = async () => { for (let i = 0; i < 400 && store.getSnapshot().some(({ state }) => state === 'reading'); i++) await Bun.sleep(2) }
  return { store, waits, calls, states, settled }
}

describe('the files that a person gives', () => {
  test('are read three at a time, and each has a title', async () => {
    let now = 0, most = 0
    const { store, states, settled } = begin(async (name) => { most = Math.max(most, ++now); await Bun.sleep(3); now--; return wasRead(name, name === 'a.md' ? 'Returns' : null) })
    store.add(['a.md', 'b_c.pdf', 'd.txt', 'e.md', 'f.md', 'g.html', 'h.docx'].map((name) => file(name)))
    expect(states().every((said) => said.endsWith('reading'))).toBe(true)
    await settled()
    expect([most, store.getSnapshot().map(({ title }) => title)]).toEqual([3, ['Returns', 'b c', 'd', 'e', 'f', 'g', 'h']])
  })
  test('of a kind that nobody can read never leave the page', async () => {
    const { store, calls, states } = begin(async (name) => wasRead(name))
    store.add([file('photo.png', 'x', 'image/png'), file('old.doc'), file('empty.md', '')])
    expect(calls).toEqual([])
    expect(states().every((said) => said.endsWith('failed'))).toBe(true)
    for (const { problem, canRetry } of store.getSnapshot()) expect([problem!.key.startsWith('studio.documents.errors.'), canRetry]).toEqual([true, false])
  })
  test('wait by themselves when there are too many in a minute, and say it when it is longer', async () => {
    let refusals = 2
    const { store, waits, states, settled } = begin(async (name) => { if (refusals-- > 0) throw refused(429, 'rate_limited', { retryAfterSeconds: 7 }); return wasRead(name) })
    store.add([file('a.md')])
    await settled()
    expect([waits, states()]).toEqual([[7, 7], ['a.md ready']])
    const long = begin(async () => { throw refused(429, 'rate_limited', { retryAfterSeconds: 3_000 }) })
    long.store.add([file('a.md')])
    await long.settled()
    expect([long.waits, long.states(), long.store.getSnapshot()[0]!.canRetry]).toEqual([[], ['a.md failed'], true])
  })
  test('can be tried again when the service was the reason, and not when the file is', async () => {
    let isDown = true
    const { store, calls, states, settled } = begin(async (name) => { if (name === 'locked.pdf') throw refused(422, 'document_unreadable', { details: { reason: 'needs_password' } }); if (isDown) throw refused(503, 'internal'); return wasRead(name) })
    store.add([file('a.md'), file('locked.pdf')])
    await settled()
    const [one, other] = store.getSnapshot()
    expect(one!.canRetry).toBe(true)
    isDown = false
    store.again(one!.key)
    expect([other!.canRetry, other!.problem!.key]).toEqual([false, 'studio.documents.errors.needs_password'])
    store.again('unknown')
    await settled()
    expect([states()[0], calls.filter((name) => name === 'a.md').length]).toEqual(['a.md ready', 2])
  })
  test('are gone with the page: what is under way stops, and nothing comes later', async () => {
    const stopped: string[] = []
    const { store, calls, states } = begin((name, signal) => new Promise((_, stop) => signal.addEventListener('abort', () => { stopped.push(name); stop(signal.reason as Error) })))
    store.add(['a.md', 'b.md', 'c.md', 'd.md'].map((name) => file(name)))
    await Bun.sleep(5)
    store.remove(store.getSnapshot()[0]!.key)
    await Bun.sleep(5)
    expect([stopped, calls]).toEqual([['a.md'], ['a.md', 'b.md', 'c.md', 'd.md']])
    store.leave()
    await Bun.sleep(5)
    expect([stopped, states()]).toEqual([['a.md', 'b.md', 'c.md', 'd.md'], ['b.md reading', 'c.md reading', 'd.md reading']])
  })
})

test('files of an office and emails are read where the flag is on, and named with what is read where not (FIL-3)', async () => {
  const files = ['Fees.XLSX', 'slides.pptx', 'old.doc', 'mail.eml', 'prices.csv'].map((name) => file(name))
  const off = begin(async (name) => wasRead(name))
  off.store.add(files)
  expect([off.calls, new Set(off.store.getSnapshot().map(({ problem }) => problem?.key))]).toEqual([[], new Set(['studio.documents.errors.type'])])
  const on = begin(async (name) => wasRead(name), EVERY_TYPE)
  on.store.add([...files, file('film.mp4')])
  await on.settled()
  expect(on.calls.toSorted()).toEqual(['Fees.XLSX', 'mail.eml', 'old.doc', 'prices.csv', 'slides.pptx'])
  expect(on.store.getSnapshot().find(({ name }) => name === 'film.mp4')).toMatchObject({ state: 'failed', problem: { key: 'studio.documents.errors.typeOffice' } })
})

describe('an archive (FIL-3)', () => {
  const PHOTO = 'studio.documents.errors.picture'
  const zip = (files: MadeFile[], name = 'claim.zip') => new File([zipFile(files) as Uint8Array<ArrayBuffer>], name)
  const reader = async (name: string) => wasRead(name)
  const problems = (store: ReadingStore) => store.getSnapshot().map(({ name, problem }) => [name, problem?.key ?? null])

  test('its files take its place, each with its way in it, and what is not read says why', async () => {
    const { store, calls, settled } = begin(reader, WITH_ARCHIVES)
    const inner = zipFile([{ name: 'offer.docx', bytes: 'b' }])
    store.add([file('a.md'), zip([{ name: 'letters/offer.docx', bytes: 'a' }, { name: 'photo.jpg', bytes: 'x' }, { name: 'secret.pdf', bytes: 'x', hasPassword: true }, { name: 'more.zip', bytes: inner }, { name: 'empty.txt', bytes: '' }, { name: 'plan.vsdx', bytes: inner }]), file('z.md')])
    expect(store.getSnapshot().map(({ name }) => name)).toEqual(['a.md', 'claim.zip', 'z.md'])
    await settled()
    expect(problems(store)).toEqual([
      ['a.md', null], ['claim.zip/letters/offer.docx', null], ['claim.zip/photo.jpg', PHOTO], ['claim.zip/secret.pdf', 'studio.documents.errors.needs_password'], ['claim.zip/more.zip/offer.docx', null],
      ['claim.zip/empty.txt', 'studio.documents.errors.no_text'], ['claim.zip/plan.vsdx', 'studio.documents.errors.typeOffice'], ['z.md', null],
    ])
    // the service hears the name of the file, and two with one name stay two documents
    expect(calls.toSorted()).toEqual(['a.md', 'offer.docx', 'offer.docx', 'z.md'])
    expect(store.getSnapshot().filter(({ state }) => state === 'ready').map(({ title }) => title)).toEqual(['a', 'offer', 'offer', 'z'])
    expect(store.getSnapshot().every(({ canRetry }) => !canRetry)).toBe(true)
  })

  test('of which nothing is opened says it in one sentence, and nothing of it is sent', async () => {
    const { store, calls, settled } = begin(reader, WITH_ARCHIVES)
    const text = (name: string): MadeFile => ({ name, bytes: 'x' })
    const nested = zipFile([{ name: 'b.zip', bytes: zipFile([text('c.txt')]) }])
    store.add([
      zip([text('../a.txt'), text('b.txt')]), new File([bombFile(20, 60_000_000) as Uint8Array<ArrayBuffer>], 'bomb.zip'), zip([{ name: 'a.zip', bytes: nested }]), zip([]), file('no.zip', 'no archive'),
      zip(Array.from({ length: MOST_FILES + 1 }, (_, index) => text(`${index}.txt`))),
    ])
    await settled()
    expect(store.getSnapshot().map(({ problem }) => problem?.key.replace('studio.documents.errors.', ''))).toEqual(['archive_names', 'archive_size', 'archive_depth', 'archive_empty', 'archive_damaged', 'archive_many'])
    expect(calls).toEqual([])
  })

  test('with exactly as many files as are opened is read', async () => {
    const { store, calls, settled } = begin(reader, WITH_ARCHIVES)
    store.add([zip(Array.from({ length: MOST_FILES }, (_, index) => ({ name: `${index}.txt`, bytes: 'x' })))])
    await settled()
    expect([calls.length, store.getSnapshot().length]).toEqual([MOST_FILES, MOST_FILES])
  })

  test('that was taken out while it was opened adds nothing', async () => {
    const { store, calls, states } = begin(reader, WITH_ARCHIVES)
    store.add([zip([{ name: 'a.txt', bytes: 'x' }]), file('z.md')])
    store.remove(store.getSnapshot()[0]!.key)
    await Bun.sleep(30)
    expect([calls, states()]).toEqual([['z.md'], ['z.md ready']])
  })

  test('is no document where the switch is off', () => {
    const { store } = begin(reader)
    store.add([zip([{ name: 'a.txt', bytes: 'x' }])])
    expect(problems(store)).toEqual([['claim.zip', 'studio.documents.errors.type']])
  })
})

describe('an email with files (FIL-3)', () => {
  const NOTES = [{ code: 'attachments_left_out', count: 2 }, { code: 'encoding_guessed', count: 1 }]
  const reader = async (name: string) => ({ ...wasRead(name), ...(/\.(eml|msg)$/.test(name) && { text: '# Claim\n\n- Attached: offer.docx; photo.jpg\n\nSee the files.', notes: NOTES }) })
  const attachments = [{ name: 'offer.docx', bytes: 'a' }, { name: 'photo.jpg', bytes: 'x' }]
  test.each([['mail.eml', emlFile, true], ['mail.msg', msgFile, true], ['mail.msg', msgFile, false]] as const)('%s: they stand behind it, and it says no more that they were left out', async (name, made, isNoted) => {
    const { store, calls, settled } = begin(async (of) => ({ ...(await reader(of)), ...(of === name && !isNoted && { notes: NOTES.slice(1) }) }), WITH_ARCHIVES)
    store.add([new File([made({ subject: 'Claim', text: 'See the files.', attachments }) as Uint8Array<ArrayBuffer>], name), file('z.md')])
    await settled()
    expect(store.getSnapshot().map((one) => [one.name, one.state, one.read?.notes?.map(({ code }) => code) ?? null])).toEqual([[name, 'ready', ['encoding_guessed']], [`${name}/offer.docx`, 'ready', null], [`${name}/photo.jpg`, 'failed', null], ['z.md', 'ready', null]])
    expect(calls.toSorted()).toEqual([name, 'offer.docx', 'z.md'].toSorted())
  })

  test('in an archive: its files are there once', async () => {
    const { store, settled } = begin(reader, WITH_ARCHIVES)
    store.add([new File([zipFile([{ name: 'mail.eml', bytes: emlFile({ subject: 'Claim', text: 'See the files.', attachments }) }]) as Uint8Array<ArrayBuffer>], 'claim.zip')])
    await settled()
    expect(store.getSnapshot().map((one) => [one.name, one.read?.notes?.length ?? 0])).toEqual([['claim.zip/mail.eml', 1], ['claim.zip/mail.eml/offer.docx', 0], ['claim.zip/mail.eml/photo.jpg', 0]])
  })

  test('an archive on it that can do harm says why it was not opened, and the other files are read', async () => {
    const { store, calls, settled } = begin(reader, WITH_ARCHIVES)
    const logs = zipFile([{ name: 'a.zip', bytes: zipFile([{ name: 'b.zip', bytes: zipFile([{ name: 'c.txt', bytes: 'x' }]) }]) }])
    store.add([new File([emlFile({ subject: 'Claim', text: 'See the files.', attachments: [{ name: 'logs.zip', bytes: logs }, { name: 'out.zip', bytes: zipFile([{ name: '../a.txt', bytes: 'x' }]) }, ...attachments] }) as Uint8Array<ArrayBuffer>], 'mail.eml')])
    await settled()
    expect(store.getSnapshot().map(({ name, state, problem }) => [name, state, problem?.key.replace('studio.documents.errors.', '') ?? null])).toEqual([
      ['mail.eml', 'ready', null], ['mail.eml/logs.zip', 'failed', 'archive_depth'], ['mail.eml/out.zip', 'failed', 'archive_names'], ['mail.eml/offer.docx', 'ready', null], ['mail.eml/photo.jpg', 'failed', 'picture'],
    ])
    expect(calls.toSorted()).toEqual(['mail.eml', 'offer.docx'])
  })

  test('that cannot be opened here says it, when the service has found that files are attached', async () => {
    const { store, settled } = begin(reader, WITH_ARCHIVES)
    store.add([file('mail.msg', 'no message of Outlook')])
    await settled()
    expect(store.getSnapshot().map(({ state, read, problem }) => [state, read?.notes ?? problem!.key])).toEqual([['ready', NOTES], ['failed', 'studio.documents.errors.attached']])
    const without = begin(async (name) => wasRead(name), WITH_ARCHIVES)
    without.store.add([file('mail.msg', 'no message of Outlook'), new File([emlFile({ subject: 'Hello', text: 'No file.' }) as Uint8Array<ArrayBuffer>], 'hello.eml')])
    await without.settled()
    expect(without.states()).toEqual(['mail.msg ready', 'hello.eml ready'])
  })
})

test.each(['files_attached', 'attachments_left_out'])('a PDF with files says that they are not there (%s), also in an archive', async (code) => {
  const notes = [{ code, count: 2 }, { code: 'comments', count: 1 }]
  const { store, settled } = begin(async (name) => ({ ...wasRead(name), ...(name === 'tender.pdf' && { notes }) }), WITH_ARCHIVES)
  store.add([file('tender.pdf'), new File([zipFile([{ name: 'tender.pdf', bytes: '%PDF-1.7' }]) as Uint8Array<ArrayBuffer>], 'all.zip'), file('plain.pdf')])
  await settled()
  expect(store.getSnapshot().map(({ name, read, problem }) => [name, read?.notes?.map((note) => note.code) ?? problem?.key ?? null])).toEqual([
    ['tender.pdf', ['comments']], ['tender.pdf', 'studio.documents.errors.attached'], ['all.zip/tender.pdf', ['comments']], ['all.zip/tender.pdf', 'studio.documents.errors.attached'], ['plain.pdf', null],
  ])
})

test('the reader of Outlook finds in a browser what it asks of a package for Node', () => {
  expect([decode(new Uint8Array([0x47, 0xfc, 0x6e]), 'windows-1252'), decode(new Uint8Array([0x83, 0x65]), 'shift_jis')]).toEqual(['Gün', 'テ'])
})
