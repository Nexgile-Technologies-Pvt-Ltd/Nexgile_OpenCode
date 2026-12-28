/** Files in a form (FIL-1) as HTML, for each state. In the browser: apps/web/e2e/studio/try-files.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { STUDIO_TRY_FILE_LIMITS } from '@nexgile/platform-client'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { MODEL } from '../../try/__tests__/made-up'
import { tryFileWords } from '../errors'
import { FilesField } from '../FilesField'
import type { ProjectFile, Takes } from '../given'
import { HandedIn } from '../HandedIn'
import { deskOf, KeptFiles, type FileDesk } from '../kept-files'
import { kindsWords, problemWords, takesWords } from '../words'

setupI18n()
const t = i18n.t.bind(i18n)
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')
/** Every text of the page is a text, and none is the name of one. */
const whole = (page: string) => {
  expect(words(page)).not.toMatch(/\{\{|studio\.files|undefined|\[object|NaN/)
  return page
}
const MB = 1024 * 1024
const KEPT = { id: '00000000-0000-4000-8000-0000000000f1', name: 'damage <b>.jpg', type: 'image/jpeg', bytes: 2 * MB, addedAt: '2027-03-01T08:00:00.000Z', addedBy: { id: IDS.user, name: 'Olivia Owner' }, goneAt: '2027-03-31T08:00:00.000Z' }
const LETTER = { ...KEPT, id: '00000000-0000-4000-8000-0000000000f2', name: 'letter.pdf', addedBy: null }
const keeps = async (answer: Answer = { status: 200, body: { files: [KEPT, LETTER] } }) => {
  const kept = new KeptFiles(createWebPlatformClient({ onUnauthorized: () => {}, fetch: fakeFetch(() => answer).fetch }), { orgId: IDS.acme, projectId: IDS.created })
  await kept.read()
  return kept
}
const OF_PROJECT: ProjectFile[] = [
  { key: 'a', from: 'tests', title: 'A broken lamp', file: { name: 'order.pdf', text: 'Two lamps.' } }, { key: 'b', from: 'tests', title: 'A photo', file: { name: 'lamp.png' } }, { key: 'documents/policy', from: 'documents', title: 'Our policy', file: { name: 'policy.md', text: 'Within 30 days.' } },
]
const TAKES: Takes = { most: 1, types: ['application/pdf'], maxBytes: MB }
const desk = (kept: KeptFiles | null): FileDesk => ({ kept, ofProject: () => OF_PROJECT })
const show = (more: Partial<ComponentProps<typeof FilesField>> = {}) => whole(html(<FilesField desk={desk(null)} field="case.letter" title="Letter" takes={TAKES} value={[]} onChange={() => {}} disabled={false} {...more} />))

describe('a field that takes files', () => {
  test('says what it takes, and offers what fits: files of the tests, documents, one that somebody writes, and one from the computer', async () => {
    const page = show({ desk: desk(await keeps()) })
    for (const part of ['A PDF, up to 1.0 MB.', 'order.pdf (A broken lamp)', 'policy.pdf (Our policy)', 'Write one', 'From this computer', `keeps it for ${STUDIO_TRY_FILE_LIMITS.days} days`, 'Take none that is about a real person.']) expect(words(page), part).toContain(part)
    // each below what it is: of the tests, a document, and one that somebody handed in
    const groups = (of: string) => [...of.matchAll(/<optgroup label="([^"]*)">(.*?)<\/optgroup>/g)].map(([, label, all]) => [label, ...[...all!.matchAll(/<option value="([^"]*)"/g)].map(([, value]) => value)])
    expect(groups(page)).toEqual([[t('studio.files.ofTests'), 'project:a'], [t('studio.files.ofDocuments'), 'project:documents/policy']])
    expect(groups(show({ desk: desk(await keeps()), takes: { ...TAKES, types: null, maxBytes: 5 * MB } }))).toEqual([
      [t('studio.files.ofTests'), 'project:a', 'project:b'], [t('studio.files.ofDocuments'), 'project:documents/policy'], [t('studio.files.handedIn'), `kept:${KEPT.id}`, `kept:${LETTER.id}`],
    ])
    // nothing is chosen yet, so there is no list of it
    expect(page).not.toContain('<ul')
    // a picture is no PDF, and the letter that was handed in is too large for this field
    for (const other of ['lamp.png', 'damage', 'letter.pdf']) expect(words(page), other).not.toContain(other)
    expect(words(show({ desk: desk(await keeps()), takes: { ...TAKES, types: null, maxBytes: 5 * MB } }))).toMatch(/lamp\.png \(A photo\) .*damage <b>\.jpg \(2.0 MB, .*letter\.pdf \(2.0 MB, /)
    expect(page).toContain('accept="application/pdf"')
    expect(page).not.toContain('multiple')
  })
  test('of a test of the package takes nothing from a computer', () => {
    const page = show()
    expect(page).toContain('data-write-file')
    for (const part of ['data-send-file', 'data-pick-file']) expect(page).not.toContain(part)
    expect(words(page)).not.toContain('real person')
  })
  test('without anything in the project has no list to choose from', () => {
    expect(show({ desk: deskOf(null, { ...MODEL, tests: {}, documents: {} }) })).not.toContain('data-from-project')
  })
  test('with a file that is made up, one from a computer and one of an earlier try, each named as what it is', async () => {
    const page = show({ desk: desk(await keeps()), takes: { most: 4, types: null, maxBytes: 5 * MB }, value: [{ name: 'order.pdf', text: 'Two lamps.' }, { name: 'lamp.png' }, { name: LETTER.name, file: LETTER.id }, { name: 'first.jpg', number: 'fil_1' }] })
    expect([...page.matchAll(/data-given-kind="([^"]+)"/g)].map(([, kind]) => kind)).toEqual(['made-up', 'made-up', 'kept', 'earlier'])
    for (const part of ['from a computer, 2.0 MB', 'from the earlier try', 'made up', 'Nobody can read a text in it']) expect(words(page), part).toContain(part)
    // it is full, and the text is only that of a made-up one
    expect(page).not.toContain('data-give=')
    expect(page.match(/data-remove-file/g)).toHaveLength(4)
    const rows = page.split(/(?=<li [^>]*data-given=)/).slice(1).map((row) => ['data-change-file', 'aria-expanded="false"', 'data-no-text', '2.0 MB'].map((part) => row.includes(part)))
    expect(rows).toEqual([[true, true, false, false], [true, true, true, false], [false, false, false, true], [false, false, false, false]])
    // each of them is closed: its name and its text stand there when somebody opens it
    expect(page).not.toMatch(/<textarea|<input[^>]*-name"/)
    expect(page).toContain('aria-label="Take out order.pdf"')
  })
  test('has room for more in a list, and takes several at once', async () => {
    const page = show({ desk: desk(await keeps()), takes: { most: 4, types: null, maxBytes: 5 * MB }, value: [{ name: LETTER.name, file: LETTER.id }] })
    expect(words(page)).toContain('Any file, up to 5.0 MB. At most 4 files.')
    expect(page).toContain('multiple=""')
    // the one that is in the list already is not offered again
    expect(page.match(/<option value="kept:[^>]*>([^<]*)</g)!.join()).not.toContain('letter.pdf')
  })
  test('says at its file what is wrong: gone, too large, and of another kind', async () => {
    const wrong = async (value: ComponentProps<typeof FilesField>['value']) => { const page = show({ desk: desk(await keeps()), value }); return [/data-file-problem="([^"]+)"/.exec(page)?.[1], words(page)] }
    const [gone, inWords] = await wrong([{ name: 'old.pdf', file: IDS.beta }])
    expect([gone, inWords]).toEqual(['gone', expect.stringContaining(`old.pdf is not here any more. Studio keeps a file for ${STUDIO_TRY_FILE_LIMITS.days} days.`)])
    expect(await wrong([{ name: 'letter.pdf', file: LETTER.id }])).toEqual(['too_large', expect.stringContaining('letter.pdf has 2.0 MB. This field takes at most 1.0 MB.')])
    expect(await wrong([{ name: 'lamp.png' }])).toEqual(['kind', expect.stringContaining('lamp.png does not fit. This field takes a PDF.')])
  })
  test('that nobody can change now only shows its files', () => {
    const page = show({ value: [{ name: 'order.pdf', text: 'Two lamps.' }], disabled: true })
    expect(page).toContain('order.pdf')
    for (const part of ['<button', '<select', 'data-give=']) expect(page).not.toContain(part)
  })
  test('whose list could not be read says so, and everything else can still be chosen', async () => {
    const page = show({ desk: desk(await keeps(errorAnswer(503, 'unavailable'))) })
    expect(words(page)).toContain('could not be read. Reload the page')
    expect(page).toContain('data-from-project="2"')
  })
  test('is marked when a start did not go because of it', () => {
    expect(show({ isWrong: true })).toContain('data-wrong=""')
    expect(show()).not.toContain('data-wrong')
  })
})

describe('the files that Studio keeps', () => {
  test('stand there with their size, who handed them in and when they go, and the name is only a name', async () => {
    const page = whole(html(<HandedIn kept={await keeps()} />))
    expect(page).toContain('data-handed-in="2"')
    for (const part of ['2 files handed in for tries', 'damage <b>.jpg', '2.0 MB, handed in by Olivia Owner, deleted on', 'only a Runtime that works on such a try gets them']) expect(words(page), part).toContain(part)
    expect(page).not.toContain('damage <b>')
    expect(page).toContain('aria-label="Delete letter.pdf"')
  })
  test('are not mentioned when there are none', async () => {
    expect(html(<HandedIn kept={await keeps({ status: 200, body: { files: [] } })} />)).toBe('')
    expect(html(<HandedIn kept={await keeps(errorAnswer(503, 'unavailable'))} />)).toBe('')
  })
})

describe('the words', () => {
  test('for what a field takes', () => {
    expect(kindsWords(t, ['application/pdf', 'image/*', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])).toBe('a PDF, a picture, or a Word file')
    expect(takesWords(t, { most: 1, types: null, maxBytes: Infinity })).toBe('Any file.')
    expect(takesWords(t, { most: 3, types: ['image/*'], maxBytes: 2 * MB })).toBe('A picture, up to 2.0 MB. At most 3 files.')
    expect(takesWords(t, { most: 1, types: ['application/x-odd'], maxBytes: 1_000 })).toBe('Application/x-odd, up to 1,000 bytes.')
  })
  test('for a program in a field that names no kinds', () => {
    expect(problemWords(t, { why: 'kind', name: 'macro.docm', takes: { ...TAKES, types: null } })).toBe('macro.docm is a program, and this field takes none.')
    expect(problemWords(t, { text: 'As the package says.' })).toBe('As the package says.')
  })
  test('for every reason why Studio does not take a file, or cannot read it', () => {
    const say = (status: number, code: string, details?: object) => tryFileWords(t, { status, code, details })
    const all = [
      say(422, 'limit_reached', { limit: 'studio_try_files' }), say(422, 'limit_reached', { limit: 'studio_try_file_bytes' }), say(422, 'limit_reached', { limit: 'studio_try_file_chars' }), say(413, 'payload_too_large'),
      say(400, 'validation_failed'), say(422, 'document_unreadable', { reason: 'needs_password' }), say(422, 'document_unreadable', { reason: 'damaged' }), say(404, 'not_found'), say(500, 'internal'),
    ]
    expect(new Set(all).size).toBe(all.length)
    for (const text of all) expect(text).not.toMatch(/studio\.|\{\{|undefined/)
    expect(all[0]).toContain(`has ${STUDIO_TRY_FILE_LIMITS.files} files for its tries already`)
    expect(all[5]).toContain('has a password')
  })
})
