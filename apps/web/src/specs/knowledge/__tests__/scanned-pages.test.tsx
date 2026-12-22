/**
 * DRD-5.3 on the web: the text of a scanned page beside the page, for people who may correct it and for those who read;
 * where a page stands (read, hard to read, corrected, without text), the list that leads to the others, what is shown
 * when two people correct a page at once, and which files have all that.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type KnowledgeReadingNoteCode, type KnowledgeScan, type KnowledgeScanText } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { hasScans } from '../KnowledgePreview'
import { knowledgeProblem, stillReading } from '../model'
import { readingNoteKeys } from '../ReadingNotes'
import { nextHardPage, ScanText, type ScanTextProps } from '../ScannedPages'

const none = () => undefined
const scan = (page: number, over: Partial<KnowledgeScan> = {}): KnowledgeScan => ({ page, state: 'read', hardToRead: false, corrected: false, ...over })
const PAGES = [scan(2), scan(4, { hardToRead: true }), scan(7, { corrected: true }), scan(9, { state: 'failed' }), scan(11, { state: 'waiting' }), scan(12, { hardToRead: true }), scan(301, { state: 'left_out' })]
const scans = { version: 1, pages: PAGES }
const shown = (page: number, over: Partial<KnowledgeScanText> = {}): KnowledgeScanText => ({
  version: 1,
  page: PAGES.find((p) => p.page === page)!,
  text: 'The fee is 40 euros',
  readText: 'The fee is 40 euros',
  revision: 0,
  correctedBy: null,
  correctedAt: null,
  ...over,
})
const theirs = shown(7, { text: 'The fee is 10 euros', revision: 1, correctedBy: 'mia', correctedAt: '2026-12-22T09:30:00.000Z' })
const view = (page: number, over: Partial<ScanTextProps> = {}) =>
  render(
    <ScanText
      isImage={false}
      page={page}
      scans={scans}
      shown={scans.pages.some((p) => p.page === page) ? shown(page) : null}
      draft={null}
      theirs={null}
      canManage
      busy={false}
      saved={false}
      problem={null}
      locale="en"
      person={(id) => (id === 'mia' ? 'Mia Member' : 'Deleted user')}
      onPage={none}
      onDraft={none}
      onSave={none}
      onTakeBack={none}
      {...over}
    />,
  )

describe('the text of a scanned page', () => {
  test('says where it is from, and can be corrected', () => {
    const html = view(2)
    expect(textOf(html)).toContain('Text of page 2 A computer read this from the picture.')
    expect(html).toMatch(/tabindex="0" data-knowledge-scan-text="">The fee is 40 euros</)
    expect(html).toContain('role="group" aria-label="Text of page 2"')
    expect(textOf(html)).toEndWith('Correct the text')
    expect(textOf(view(4))).toContain('This was hard to read, and words are likely wrong.')
  })

  test('the list names every scanned page with what is known of it, and leads to the next hard one', () => {
    const html = view(4)
    expect([...html.matchAll(/<option[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual([
      'Page 2',
      'Page 4: hard to read',
      'Page 7: corrected',
      'Page 9: without text',
      'Page 11: still being read',
      'Page 12: hard to read',
      'Page 301: without text',
    ])
    expect(textOf(html)).toContain('Next page that was hard to read: 12')
    expect([nextHardPage(scans, 1), nextHardPage(scans, 4), nextHardPage(scans, 12), nextHardPage({ version: 1, pages: [scan(4, { hardToRead: true })] }, 4)]).toEqual([4, 12, 4, null])
  })

  test('a page of text between the scans says that it is none', () => {
    const html = view(3)
    expect(textOf(html)).toContain('This page is not a scan. The file holds its text.')
    expect(textOf(html)).toContain('Go to a page')
    expect(html).not.toContain('data-knowledge-scan-correct')
  })

  test('a corrected page names who did it, and what was read can come back', () => {
    const html = view(7, { shown: theirs })
    expect(textOf(html)).toMatch(/Corrected by Mia Member, .*2026/)
    expect(textOf(html)).toEndWith('Correct the text Use the text that was read')
    expect(textOf(view(7, { shown: { ...theirs, correctedBy: null } }))).toContain('Corrected by Deleted user')
  })

  test('a page without text can be typed, whatever the reason', () => {
    for (const [page, why] of [[9, 'This could not be read.'], [11, 'This is still being read.'], [301, 'the file has more scanned pages than are read']] as const) {
      const html = textOf(view(page, { shown: shown(page, { text: null, readText: null }) }))
      expect(html).toContain(why)
      expect(html).toEndWith('Type the text')
    }
    expect(textOf(view(2, { shown: shown(2, { text: '', readText: '' }) }))).toContain('No text.')
  })

  test('people who only read see the text without a button', () => {
    for (const html of [view(4, { canManage: false }), view(7, { canManage: false, shown: theirs })]) {
      expect(html).toContain('data-knowledge-scan-text')
      expect(html).not.toMatch(/data-knowledge-scan-(correct|take-back|save)|<textarea/)
    }
  })

  test('an image is one page, without a list', () => {
    const html = view(2, { isImage: true, scans: { version: 1, pages: [scan(2)] } })
    expect(textOf(html)).toStartWith('Text in this image A computer read this')
    expect(html).not.toContain('<select')
  })
})

describe('correcting', () => {
  test('the form holds the text, and says when it is too long', () => {
    const html = view(4, { draft: 'The fee is 10 euros' })
    expect(html).toMatch(/<label for="([^"]+)-text"[^>]*>Corrected text<.*<textarea id="\1-text"/)
    expect(html).toContain('>The fee is 10 euros</textarea>')
    expect(html).not.toContain('data-knowledge-scan-text=""')
    expect(textOf(html)).toEndWith('Save the text Cancel')
    const long = view(4, { draft: 'x'.repeat(100_001) })
    expect(textOf(long)).toContain('A page can have at most 100,000 characters.')
    expect(long).toMatch(/disabled="" data-knowledge-scan-save/)
  })

  test('two people at once: the second sees the first one\'s text beside the own, and nothing is replaced yet', () => {
    const html = view(7, { shown: theirs, theirs, draft: 'The fee is 14 euros' })
    expect(html).toContain('role="alert" data-knowledge-scan-theirs=""')
    expect(textOf(html)).toMatch(/Mia Member corrected this page while you were writing \(.*2026.*\)\. Their text: The fee is 10 euros Your text/)
    expect(html).toContain('>The fee is 14 euros</textarea>')
    expect(textOf(html)).toEndWith('Replace it with my text Keep their text')
    const back = shown(4, { revision: 2 })
    expect(textOf(view(4, { shown: back, theirs: back, draft: 'Mine' }))).toContain('Somebody took back the correction of this page')
  })

  test('stored: search finds it soon; refused: the reason in words', () => {
    expect(textOf(view(7, { shown: theirs, saved: true }))).toContain(en('specs.knowledge.pictures.onItsWay'))
    const problem = (status: number, code: string, details: Record<string, unknown> = {}) => knowledgeProblem(new PlatformApiError({ status, code, message: '', requestId: null, details } as never))
    expect(textOf(view(4, { draft: 'x', problem: problem(422, 'secret_in_page') }))).toContain('These words look like they hold a password or a key.')
    expect(textOf(view(4, { draft: 'x', problem: problem(409, 'conflict', { reason: 'file_changed' }) }))).toContain('This file changed meanwhile.')
  })
})

describe('which files have scanned pages', () => {
  const file = (...codes: KnowledgeReadingNoteCode[]) => ({ readingReport: codes.map((code) => ({ code, count: 1, places: [] })) })

  test('those whose notes name some; a scan that nobody reads, with the switch off, keeps its warning alone', () => {
    for (const code of ['waiting_pages', 'recognised_pages', 'unsure_pages', 'unread_pages', 'corrected_pages'] as const) expect(hasScans(file('pictures', code))).toBe(true)
    expect(hasScans(file('no_text', 'pictures'))).toBe(false)
    expect(hasScans(file())).toBe(false)
    expect([stillReading(file('waiting_pages', 'no_text')), stillReading(file('recognised_pages'))]).toEqual([true, false])
  })

  test('each new note has words of its own', () => {
    const words = (['waiting_pages', 'corrected_pages', 'corrections_dropped'] as const).map((code) => en(readingNoteKeys(code).said))
    expect(new Set(words).size).toBe(3)
    expect(words[2]).toContain('read anew')
  })
})
