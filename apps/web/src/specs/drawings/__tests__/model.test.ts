/** KNW-5: what the address says of a drawing, its criteria and comments, a page of one's own, and the sentence of each refusal. */
import { describe, expect, test } from 'bun:test'
import { PICTURE } from '@nexgile/file-readers/testing/saved-tables'
import { DRAWINGS_LIMITS, PlatformApiError, type DrawingComment, type DrawingVersion } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import { criteriaOf, drawingProblem, drawingViewOf, drawnOf, firstSizeOf, kindOfPage, nameOfFile, numberedComments, PAGE_FAULT_KEYS, pageFault, pageToSave, pinsOf, readPage, searchOfView, shownVersion, START_VIEW, type PageFault } from '../model'

describe('the address', () => {
  test('says the version, the size, the criterion and the slide, and nothing of what is so anyway', () => {
    expect(searchOfView(START_VIEW)).toBe('')
    const view = { version: 2, size: 'tablet' as const, criterion: '4.1', slide: 3 }
    expect(searchOfView(view)).toBe('?version=2&size=tablet&criterion=4.1&slide=3')
    expect(drawingViewOf(searchOfView(view))).toEqual(view)
    // what else stands there stays, and what is no longer said goes
    expect(searchOfView({ ...START_VIEW, size: 'computer' }, '?drawing=x&version=4&sheet=item:SHOP-1')).toBe('?drawing=x&sheet=item%3ASHOP-1&size=computer')
  })
  test('with nonsense in it is the start', () => {
    for (const search of ['', '?version=0', '?version=-1', '?version=1e3', '?version=x', '?size=watch', '?size=toString', '?size=__proto__', '?criterion=<img>', '?criterion=', `?criterion=${'1'.repeat(41)}`, '?slide=0', '?slide=21', '?slide=2.5']) {
      expect(drawingViewOf(search)).toEqual(START_VIEW)
    }
  })
})

const version = (number: number, marks: string[] = []) => ({ number, marks }) as unknown as DrawingVersion
test('the version of the address when it is there, else the newest', () => {
  const drawing = { versions: [version(3), version(2), version(1)] }
  expect([null, 2, 9].map((asked) => shownVersion(drawing, asked).number)).toEqual([3, 2, 3])
})

test('a design of a requirement opens as on a phone, and pictures that show no criterion have the room of a computer', () => {
  expect(firstSizeOf({ requirement: '3' }, version(1, ['3.1']))).toBe('phone')
  expect(firstSizeOf({ requirement: '3' }, version(1))).toBe('phone')
  // a page of one's own about no requirement, with parts that name one
  expect(firstSizeOf({ requirement: null }, version(1, ['3.1']))).toBe('phone')
  expect(firstSizeOf({ requirement: null }, version(1))).toBe('computer')
})

test('what it draws: nothing, a document, or a requirement of it', () => {
  const document = { id: 'd', kind: 'requirements' as const, name: null, title: 'Sign-in', specSlug: 'sign-in' } as never
  expect([drawnOf({ document: null, requirement: null }), drawnOf({ document, requirement: null }), drawnOf({ document, requirement: '4' })]).toEqual([null, 'Sign-in', 'Sign-in 4'])
})

test('the criteria that its parts carry and those that none does, in the order of the requirement; slides owe none', () => {
  const criteria = [{ id: '4.1', text: 'a' }, { id: '4.2', text: 'b' }, { id: '4.3', text: 'c' }]
  const ids = (kind: 'clickable' | 'slides', marks: string[]) => {
    const { shown, missing } = criteriaOf({ kind, criteria }, version(1, marks))
    return [shown.map((c) => c.id), missing.map((c) => c.id)]
  }
  // one that the text has no more is no criterion
  expect(ids('clickable', ['4.3', '9.9', '4.1'])).toEqual([['4.1', '4.3'], ['4.2']])
  expect(ids('slides', ['4.1'])).toEqual([[], []])
})

const comment = (id: string, over: Partial<DrawingComment> = {}) => ({ id, body: id, place: { x: 0.1, y: 0.2, words: '', criterion: null, slide: null }, doneAt: null, ...over }) as DrawingComment
test('a comment keeps its number, and only open ones at a place, or the chosen one, stand in the drawing', () => {
  const comments = numberedComments([comment('a'), comment('b', { doneAt: '2026-12-28T09:00:00.000Z' }), comment('c', { place: null }), comment('d')])
  expect(comments.map((c) => c.number)).toEqual([1, 2, 3, 4])
  const numbers = (chosen: string | null) => pinsOf(comments, (c) => `No ${c.number}`, chosen).map((pin) => [pin.number, pin.label, pin.isOpen])
  expect(numbers(null)).toEqual([[1, 'No 1', true], [4, 'No 4', true]])
  expect(numbers('b')).toEqual([[1, 'No 1', true], [2, 'No 2', false], [4, 'No 4', true]])
  // about all of it: there is no place to show
  expect(numbers('c')).toHaveLength(2)
})

describe('a page of one’s own', () => {
  test('what can be said before it is sent', () => {
    expect([['a.html', 10], ['A.HTM', 1], ['a.html', 0], ['a.pdf', 10], ['html', 10], ['a.html', DRAWINGS_LIMITS.htmlBytes], ['a.html', DRAWINGS_LIMITS.htmlBytes + 1]].map(([name, size]) => pageFault({ name: String(name), size: Number(size) })))
      .toEqual([null, null, 'empty', 'type', 'type', null, 'tooLarge'])
  })
  test('its text, its name and its kind', async () => {
    const page = (bytes: BlobPart, name = 'a.html') => new File([bytes], name)
    expect(await readPage(page('<p>Größe</p>'))).toEqual({ html: '<p>Größe</p>' })
    const read = await Promise.all([page(PICTURE), page(' \n'), page(''), page('x', 'a.pdf'), Object.assign(page('x'), { arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotReadableError')) })].map(readPage))
    expect(read).toEqual(['notText', 'empty', 'empty', 'type', 'gone'])
    for (const fault of read) expect(en(PAGE_FAULT_KEYS[fault as PageFault])).toMatch(/^[A-Z].*\.$/)
    expect([nameOfFile('sign_in  page.HTML'), nameOfFile('.html'), nameOfFile(`${'x'.repeat(300)}.html`).length, nameOfFile(`${'x'.repeat(199)}😀.html`)]).toEqual(['sign in page', '', 200, 'x'.repeat(199)])
    expect([kindOfPage('<section data-slide>a</section>'), kindOfPage('<p>a</p>'), kindOfPage('<section data-slide data-criterion="1.1">a</section>')]).toEqual(['slides', 'clickable', 'clickable'])
  })
  // #2498: on a computer of one's own nobody says any more how the letters are written
  test('saved as a file it shows its letters in every browser, and comes back as it was', async () => {
    const [own, old, plain, none] = ['<meta charset="utf-8"><p>Größe</p>', '<meta charset="windows-1252"><p>Größe</p>', '<p>Size</p>', `${'<!-- x -->'.repeat(200)}<meta charset=utf-8><p>Größe</p>`]
    expect([own, old, plain, none].map((html) => pageToSave(html!) === html)).toEqual([true, false, true, false])
    for (const html of [own, old, plain, none]) expect(await readPage(new File([pageToSave(html!)], 'a.html'))).toEqual({ html: html! })
  })
})

describe('refusals', () => {
  const failed = (status: number, code: string, details?: Record<string, unknown>) => new PlatformApiError({ status, code: code as never, message: 'x', requestId: 'r', ...(details ? { details } : {}) })
  const words = (error: unknown) => {
    const { key, values, stale } = drawingProblem(error)
    return [en(key, values), stale === true]
  }
  test('each has a sentence of its own', () => {
    const all = [
      failed(403, 'feature_disabled'), failed(413, 'payload_too_large'), failed(400, 'validation_failed', { reason: 'too_large' }), failed(400, 'validation_failed', { reason: 'empty' }), failed(400, 'validation_failed', { reason: 'not_html' }),
      failed(400, 'validation_failed', { reason: 'secret', rule: 'x' }), failed(400, 'validation_failed', { reason: 'no_slides' }), failed(400, 'validation_failed', { reason: 'too_many_slides' }), failed(409, 'conflict', { reason: 'newer_version' }),
      failed(422, 'limit_reached', { limit: 'drawings_per_project', max: 200 }), failed(422, 'limit_reached', { limit: 'drawing_versions', max: 50 }), failed(422, 'limit_reached', { limit: 'drawing_comments', max: 200 }),
    ].map(words)
    for (const [sentence] of all) expect(sentence).toMatch(/^[A-Z“].*[.]$/)
    expect(all.map(([sentence]) => sentence).filter((sentence) => /\{\{|specs\./.test(String(sentence)))).toEqual([])
    // the first two mean the same
    expect(new Set(all.map(([sentence]) => sentence)).size).toBe(all.length - 1)
    expect(all.filter(([, stale]) => stale)).toHaveLength(2)
    expect(all[9]![0]).toContain('200')
  })
  test('one that went away, or that the person may not do any more, is read again; another is said as everywhere', () => {
    expect(words(failed(404, 'not_found'))[1]).toBe(true)
    expect(words(failed(403, 'forbidden'))[1]).toBe(true)
    expect(words(new TypeError('Failed to fetch'))[1]).toBe(false)
    expect(drawingProblem(failed(400, 'validation_failed', { reason: 'toString' })).key).not.toContain('drawings.upload')
  })
  test('the faults of a file have words', () => {
    for (const key of Object.values(PAGE_FAULT_KEYS)) expect(en(key, { max: 2 })).not.toBe(key)
  })
})
