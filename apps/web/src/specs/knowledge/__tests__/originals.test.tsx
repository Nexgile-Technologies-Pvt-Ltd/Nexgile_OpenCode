/**
 * SRC-11 (#914): a source of which only the text and a link are kept. What the choice starts with and which limit counts then,
 * the numbers of the count, the line in the row of a source and who may change it, and the way to a file that is not here.
 * Choosing, changing and opening in a browser (focus, keyboard, axe) are tested by
 * `apps/web/e2e/specs/specs-knowledge-text-only.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type KnowledgeFile, type KnowledgeSourcePreview } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { originalsOf, overAs } from '../choose-model'
import { CountedFiles } from '../CountedFiles'
import { FileSource } from '../FileSource'
import { previewOffered } from '../KnowledgePreview'
import { OpenAtSource } from '../OpenAtSource'
import { SourceOriginals, type SourceOriginalsProps } from '../SourceOriginals'
import { changesSoon, filesDiffer, sourceProblem, type ConnectedSource } from '../sources-model'

const GB = 1024 ** 3
const SCRIPT = '<script>alert(1)</script>'
const URL = 'https://fabrikam.sharepoint.com/sites/shop/Rules.pdf'
type Over = KnowledgeSourcePreview['limits']['over']
const counted = (over: Over, more: Partial<KnowledgeSourcePreview> = {}) => ({ first: true, originals: 'copied', textOnly: true, limits: { files: 50_000, bytes: 20 * GB, over }, ...more }) as KnowledgeSourcePreview

describe('what is kept of a source that starts', () => {
  test('copies, unless their bytes do not fit; what the person chose counts more', () => {
    expect([null, 'files', 'bytes', 'storage'].map((over) => originalsOf(counted(over as Over), null))).toEqual(['copied', 'copied', 'at_source', 'at_source'])
    expect(originalsOf(counted('bytes'), 'copied')).toBe('copied')
    expect(originalsOf(counted(null), 'at_source')).toBe('at_source')
  })

  test('without the choice it is what the server says: switched off, and for a source that is synced already', () => {
    expect(originalsOf(counted('bytes', { textOnly: false }), 'at_source')).toBe('copied')
    expect(originalsOf(counted(null, { first: false, originals: 'at_source' }), 'copied')).toBe('at_source')
  })

  test('only the number of files can be too many when the bytes stay there', () => {
    expect((['files', 'bytes', 'storage', null] as Over[]).map((over) => overAs(counted(over), 'at_source'))).toEqual(['files', null, null, null])
    expect((['files', 'bytes', 'storage', null] as Over[]).map((over) => overAs(counted(over), 'copied'))).toEqual(['files', 'bytes', 'storage', null])
  })

  test('the numbers say what happens with the files', () => {
    const files = [{ type: 'application/pdf', files: 1300, bytes: 60 * GB, attached: false }]
    const shown = (originals: 'copied' | 'at_source') =>
      textOf(render(<CountedFiles preview={counted('bytes', { state: 'counted', files, leftOut: [], found: 1300, wouldHold: { files: 1300, bytes: 60 * GB }, gone: null, choice: { place: { names: ['Shop', 'Documents'], url: null, kind: 'library' } } } as never)} locale="en-GB" originals={originals} />))
    expect(shown('at_source')).toContain('1,300 files will be read for their text')
    expect(shown('at_source')).not.toContain('will be copied')
    expect(shown('copied')).toContain('1,300 files will be copied')
    expect(shown('copied')).toContain('One source can take 20 GB here, and this has 60 GB. Choose a smaller folder, or leave more out. Only their text would fit.')
    expect(shown('at_source')).not.toContain('One source can take')
  })
})

describe('the line of a source', () => {
  const source = (more: Partial<ConnectedSource> = {}) => ({ id: 's', kind: 'sharepoint', name: 'Team site', state: 'active', originals: 'at_source', size: { originals: 60 * GB, text: 5_242_880, stored: 0 }, ...more }) as ConnectedSource
  const line = (s: ConnectedSource, more: Partial<SourceOriginalsProps> = {}) => render(<SourceOriginals source={s} locale="en-GB" system="SharePoint" canChange on busy={false} onSet={() => undefined} {...more} />)
  const copied = source({ originals: 'copied', size: null })

  test('both sizes, and what is still being deleted', () => {
    expect(textOf(line(source()))).toContain('Only the text of these files is kept here. The files themselves stay in SharePoint. The text takes 5.0 MB here, the files take 60 GB in SharePoint.')
    expect(textOf(line(source()))).not.toContain('older copies')
    // a text is measured when its copy goes, so the sizes come after that
    const going = textOf(line(source({ size: { originals: 60 * GB, text: 0, stored: 3_145_728 } })))
    expect(going).toContain('3.0 MB of older copies are still being deleted.')
    expect(going).not.toContain('The text takes')
  })

  test('who may not know of every file reads no size, and who may not change it sees no button', () => {
    const html = line(source({ size: null }), { canChange: false })
    expect(textOf(html)).toBe('Only the text of these files is kept here. The files themselves stay in SharePoint.')
    expect(html).not.toContain('<button')
  })

  test('a source whose files are copied says nothing to who cannot change that', () => {
    expect(line(copied, { canChange: false })).toBe('')
    expect(line(copied)).toContain('data-knowledge-originals-change="at_source"')
    expect(textOf(line(copied))).toBe('Keep only the text')
  })

  test('switched off, a source can only go back to copies; a paused one stays as it is', () => {
    expect(line(copied, { on: false })).toBe('')
    expect(line(source(), { on: false })).toContain('data-knowledge-originals-change="copied"')
    expect(line(source({ state: 'paused' }))).not.toContain('<button')
  })

  test('the button names the source for who hears it, and a name is text', () => {
    expect(line(source())).toContain('aria-label="Copy the files again from Team site"')
    expect(line(source({ name: SCRIPT }))).not.toContain('<script>')
  })

  test('why it cannot go back to copies', () => {
    const refused = (status: number, code: string, details: unknown) => sourceProblem(new PlatformApiError({ status, code: code as never, message: 'said by the server', requestId: 'r', details })).key
    expect(refused(422, 'limit_reached', { limit: 'knowledge_source_bytes', max: 1 })).toBe('specs.knowledge.originals.errors.tooLarge')
    expect(refused(402, 'quota_exceeded', {})).toBe('specs.knowledge.originals.errors.storage')
  })
})

describe('the list of files below the sources', () => {
  const NOW = Date.parse('2026-12-23T14:00:00Z')
  const run = (id: string, finishedAt: string | null, state = 'done') => ({ id, finishedAt, state })
  const source = (more: Record<string, unknown> = {}, sync: Record<string, unknown> = {}) =>
    ({ id: 's', kind: 'sharepoint', state: 'active', originals: 'at_source', size: { originals: 10, text: 5, stored: 0 }, ...more, sync: { nextAt: new Date(NOW + 60_000).toISOString(), waitUntil: null, run: run('1', 'then'), ...sync } }) as unknown as ConnectedSource
  const before = source()

  test('is read again when a sync ended, also one that the page did not see begin, and when what is kept changed', () => {
    expect(filesDiffer(undefined, before)).toBe(false)
    expect(filesDiffer(before, source())).toBe(false)
    expect(filesDiffer(before, source({}, { run: run('2', null, 'copying') }))).toBe(false)
    expect(filesDiffer(before, source({}, { run: run('2', 'now') }))).toBe(true)
    expect(filesDiffer(source({}, { run: run('2', null, 'copying') }), source({}, { run: run('2', 'now') }))).toBe(true)
    expect(filesDiffer(before, source({ originals: 'copied', size: null }))).toBe(true)
    expect(filesDiffer(source({ size: { originals: 10, text: 5, stored: 7 } }), before)).toBe(true)
  })

  test('is read again when the rule of a source or a legal deletion took files away after the sync', () => {
    const gone = source({ fileCount: 6, withdrawnCount: 2, deleteAfterDays: 0 })
    const after = source({ fileCount: 4, withdrawnCount: 0, deleteAfterDays: 0 })
    expect([changesSoon(gone, NOW), changesSoon(after, NOW)]).toEqual([true, false])
    expect([filesDiffer(gone, after), filesDiffer(after, source({ fileCount: 4, withdrawnCount: 0, deleteAfterDays: 0 }))]).toEqual([true, false])
    // the days of the others are not over, and a source that is paused deletes nothing
    expect(changesSoon(source({ fileCount: 6, withdrawnCount: 2, deleteAfterDays: 7 }), NOW)).toBe(false)
    expect(changesSoon(source({ fileCount: 6, withdrawnCount: 2, deleteAfterDays: 0, state: 'paused' }), NOW)).toBe(false)
    // while a sync runs its end says it once, not each file
    expect(filesDiffer(after, source({ fileCount: 900, withdrawnCount: 0 }, { run: run('2', null, 'copying') }))).toBe(false)
  })

  test('the page looks again soon while a sync runs or just became due, and while copies are deleted', () => {
    const at = (ms: number) => new Date(NOW + ms).toISOString()
    expect(changesSoon(before, NOW)).toBe(false)
    expect(changesSoon(source({ size: { originals: 10, text: 5, stored: 7 } }), NOW)).toBe(true)
    expect(changesSoon(source({ size: { originals: 10, text: 5, stored: 7 }, state: 'paused' }), NOW)).toBe(false)
    expect([at(-1), at(-119_000), at(-121_000), null].map((nextAt) => changesSoon(source({}, { nextAt }), NOW))).toEqual([true, true, false, false])
    const running = { run: run('2', null, 'copying') }
    expect([null, at(60_000)].map((waitUntil) => changesSoon(source({}, { ...running, waitUntil }), NOW))).toEqual([true, false])
  })
})

describe('a file that is not here', () => {
  const file = (more: Partial<KnowledgeFile> = {}) => ({ name: 'Rules.pdf', status: 'ready', contentType: 'application/pdf', atSource: { url: URL }, attachedTo: null, source: { id: 's', kind: 'sharepoint', name: 'Team site', url: URL }, ...more }) as KnowledgeFile
  const open = (f: KnowledgeFile) => render(<OpenAtSource file={f} className="link" />)

  test('opens at its source, in a new tab, which is told nothing of this page', () => {
    const html = open(file())
    expect(textOf(html)).toBe('Open in SharePoint')
    expect(html).toContain(`href="${URL}"`)
    expect(html).toContain('target="_blank"')
    expect(html).toMatch(/rel="[^"]*noopener[^"]*noreferrer/)
    expect(html).toContain('aria-label="Open in SharePoint: Rules.pdf, in a new tab"')
  })

  test('one attached to an email leads to the email', () => {
    const attached = file({ source: null, attachedTo: { id: 'e', name: 'Offer.eml' } as never })
    expect(textOf(open(attached))).toBe('Open the file it is attached to')
    expect(open(attached)).toContain('aria-label="Open the file it is attached to: Offer.eml, with Rules.pdf, in a new tab"')
    expect(textOf(open(file({ source: null, attachedTo: { id: 'e', name: 'Offer.eml' } as never, atSource: { url: null } })))).toBe('The file is attached to Offer.eml, at its source.')
  })

  test('without an address, or with one that is no web page, the words say where it is', () => {
    for (const url of [null, 'javascript:alert(1)', 'http://intranet.local/a']) {
      const html = open(file({ atSource: { url } }))
      expect(html).not.toContain('<a')
      expect(textOf(html)).toBe('The file is at its source, which gave no address for it.')
    }
  })

  test('has no preview, and a file that is here has no such link', () => {
    expect(previewOffered(file())).toBe(false)
    const { atSource: _atSource, ...here } = file()
    expect(previewOffered(here)).toBe(true)
    expect(open(here as KnowledgeFile)).toBe('')
  })

  test('its row says that only the text is kept, and has one link to it', () => {
    const line = (openedElsewhere: boolean) => render(<FileSource name="Rules.pdf" source={{ id: 's', kind: 'sharepoint', name: 'Team site', url: URL, modifiedAt: null } as never} openedElsewhere={openedElsewhere} canManage locale="en-GB" />)
    expect(textOf(line(true))).toContain('Only its text is kept here.')
    expect(line(true)).not.toContain('<a')
    expect(line(false)).toContain(`href="${URL}"`)
  })
})
