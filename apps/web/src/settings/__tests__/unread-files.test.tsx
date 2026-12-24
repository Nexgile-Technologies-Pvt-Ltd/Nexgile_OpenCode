/**
 * SRC-7 (#910): the settings page "Files nobody can read" (`pages/UnreadFilesPage.tsx`): the numbers, each source with the place its
 * files are on, each reason with what opens the files, and what it says when there are none. Showing the names, the roles
 * and the keyboard need a page: `e2e/specs/specs-knowledge-unread.e2e.ts` walks through them.
 */
import { describe, expect, test } from 'bun:test'
import { I18nextProvider } from 'react-i18next'
import { KnowledgeUnreadFiles } from '@nexgile/platform-client'
import { personalSpaceI18n } from '../../shell/space-wording'
import { i18n, render, textOf } from '../../specs/__tests__/fixtures'
import { UnreadFiles } from '../pages/UnreadFilesPage'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ORG = { orgId: id(1), slug: 'acme dev' }
const page = (found: Partial<KnowledgeUnreadFiles> = {}) => <UnreadFiles org={ORG} found={KnowledgeUnreadFiles.parse({ files: 0, sourceCount: 0, sources: [], ...found })} />
const source = (over: Partial<KnowledgeUnreadFiles['sources'][number]> = {}): KnowledgeUnreadFiles['sources'][number] => ({
  id: id(2), name: 'Handbook', kind: 'sharepoint', project: { id: id(3), key: 'SHOP', name: 'Web shop' }, files: 1_204, reasons: [{ reason: 'only_anyone_link', files: 1_200 }, { reason: 'company_unread', files: 3 }, { reason: 'something_new', files: 1 }], ...over,
})

describe('the page', () => {
  test('says how many files there are, and of each source where they are, why, and what opens them', () => {
    const html = render(page({ files: 1_204, sourceCount: 1, sources: [source()] }))
    const text = textOf(html)
    expect(text).toContain('1,204 files in 1 source')
    expect(text).toContain('SharePoint, in the project Web shop')
    expect(text).toContain('1,200 files: Shared only by a link that anyone can use.')
    expect(text).toContain('Share it there with people or groups. It opens here within a day.')
    expect(text).toContain('3 files: Shared with the whole company, and we are not told who that is.')
    expect(text).toContain('the right User.Read.All')
    expect(text).toContain("1 file: We can't tell who has access at the source.")
    expect(html).toContain('href="/o/acme%20dev/specs/SHOP/knowledge#sources" class')
    expect(html).toContain('aria-label="Change who can read them: files of Handbook"')
    // each button says which files it shows, and nothing is read before somebody asks
    expect([...html.matchAll(/aria-expanded="false"[^>]*aria-label="([^"]+)"/g)].map((m) => m[1])).toEqual([
      'Show these files of Handbook: Shared only by a link that anyone can use. That is no list of people.', 'Show these files of Handbook: Shared with the whole company, and we are not told who that is.', 'Show these files of Handbook: We can&#x27;t tell who has access at the source.',
    ])
    expect(html).not.toContain('data-knowledge-closed-list')
    expect(text).not.toContain('sources with the most')
  })

  test("a source of the organisation's own files, one of a system without a name here, and names that are no markup", () => {
    const html = render(page({ files: 2, sourceCount: 2, sources: [source({ project: null, files: 1, reasons: [{ reason: 'no_right', files: 1 }] }), source({ id: id(4), name: '<script>alert(1)</script>', kind: 'something_new', project: null, files: 1, reasons: [{ reason: 'no_right', files: 1 }] })] }))
    expect(html).toContain('href="/o/acme%20dev/settings/knowledge#sources"')
    expect(textOf(html)).toContain('SharePoint, in the knowledge of the organisation')
    expect(textOf(html)).toMatch(/2 files in 2 sources/)
    expect(html).not.toContain('<script>')
  })

  test('of more than 100 sources, that these are the ones with the most', () => {
    const sources = Array.from({ length: 100 }, (_, n) => source({ id: id(100 + n), files: 1, reasons: [{ reason: 'no_right', files: 1 }] }))
    expect(textOf(render(page({ files: 130, sourceCount: 130, sources })))).toContain('130 files in 130 sources These are the 100 sources with the most such files.')
  })

  test('nothing is closed to everybody; a space of one person says it to that person', () => {
    expect(textOf(render(page()))).toContain('Every file that was copied from a document system has somebody here who can read it.')
    const alone = (el: React.ReactNode) => textOf(render(<I18nextProvider i18n={personalSpaceI18n(i18n)}>{el}</I18nextProvider>))
    expect(alone(page())).toContain('You can read every file that was copied from a document system.')
    const words = alone(page({ files: 1, sourceCount: 1, sources: [source({ project: null, files: 1, reasons: [{ reason: 'nobody_here', files: 1 }] })] }))
    expect(words).toContain('in your own knowledge')
    expect(words).toContain('Nobody with your confirmed address has access at the source.')
    expect(words).not.toContain('Invite')
  })
})
