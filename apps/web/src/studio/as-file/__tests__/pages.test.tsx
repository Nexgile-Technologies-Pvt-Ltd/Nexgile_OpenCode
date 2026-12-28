/** What the dialogs of a file say, without a browser (FLW-8). In the browser: apps/web/e2e/studio/take-in.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { TakenPackage } from '@nexgile/agent-spec/as-file'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { StudioProject } from '@nexgile/platform-client'
import { example } from '../../edit/__tests__/examples'
import { NoteLines } from '../../changes/NoteLines'
import { NoteText } from '../../notes/NoteText'
import { ProjectList } from '../../project/ProjectList'
import { judge } from '../reading'
import { TakeInFile } from '../TakeInFile'
import type { Found, TakingIn } from '../use-take-in'

setupI18n()
const html = (page: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{page}</I18nextProvider>)
const words = (page: ReactNode) => {
  const plain = html(page).replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll(/\s+/g, ' ').trim()
  expect(plain).not.toMatch(/\{\{|studio\.|undefined|\[object/)
  return plain
}
const nobody = () => { throw new Error('nobody asked') }
const page = (found: Found, more: Partial<TakingIn> = {}, disabled = false) => <TakeInFile of={{ found, choose: nobody, after: null, judged: null, isStopped: false, again: nobody, ...more }} disabled={disabled} />
const refund = example('refund')
const taken = (files: PackageFiles, more: Partial<TakenPackage> = {}): Found => ({ is: 'package', name: 'mine.zip', taken: { ok: true, kind: 'package', files, folder: '', left: [], renamed: [], hidden: 0, wasRelease: false, ...more } as TakenPackage })
const shown = (before: PackageFiles, files: PackageFiles, more: Partial<TakenPackage> = {}) => page(taken(files, more), { after: files, judged: judge(before, files, { cedar: null, apps: null }) })

describe('a file that somebody takes in', () => {
  test('before one is chosen: which kinds, how large, and that nothing is stored yet', () => {
    expect(words(page({ is: 'nothing' }))).toBe('Choose a file Or drop it here. A project as .zip or .tar.gz, a drawing of a procedure as .bpmn, decision tables as .dmn, at most 50.0 MB. It is read in this browser, and nothing is saved before you say so.')
  })

  test('what is beside the package: what stays out and why, other names, hidden files, and that it was a release', () => {
    const said = words(shown(new Map(), refund, {
      folder: 'refund-main', hidden: 1200, wasRelease: true, renamed: [{ from: 'workflows\\a.yaml', to: 'workflows/a.yaml' }],
      left: [{ path: 'run.sh', why: 'link' }, { path: 'notes.txt', why: 'no_part', message: 'A package has no file here.' }] as TakenPackage['left'],
    }))
    for (const part of ['From mine.zip', 'refund-main', '1,200', 'run.sh', 'notes.txt A package has no file here.', 'workflows\\a.yaml']) expect(said).toContain(part)
  })

  test('a project that is there: what goes away stands first, then what becomes different', () => {
    const gone = [...refund.keys()].find((path) => path.startsWith('tests/'))!
    const said = words(shown(refund, new Map([...refund].filter(([path]) => path !== gone))))
    expect(said.indexOf(gone)).toBeGreaterThan(said.indexOf('What becomes different'))
    expect(words(shown(refund, refund))).toContain('The file says the same as the newest version.')
    // For a new project there is nothing to compare with
    expect(words(shown(new Map(), refund))).not.toContain('What becomes different')
  })

  test('names of files and mistakes are texts, whatever stands in them', () => {
    const evil = '<script>alert(1)</script>.md'
    const said = html(shown(new Map(), refund, { left: [{ path: evil, why: 'no_part', message: '<b>no</b>' }] as TakenPackage['left'] }))
    expect(said).not.toContain('<script>')
    expect(said).not.toContain('<b>no')
  })

  test('a very long list is counted after its first names', () => {
    const left = Array.from({ length: 1234 }, (_, n) => ({ path: `x/${n}.bin`, why: 'outside' })) as TakenPackage['left']
    const said = words(shown(new Map(), refund, { left }))
    expect([said.includes('x/199.bin'), said.includes('x/200.bin'), said.includes('1,034 more')]).toEqual([true, false, true])
  })

  test('what cannot be read says why, and offers to try again only where that can help', () => {
    expect(html(page({ is: 'failed', name: 'a', why: 'unreadable', again: nobody }))).toContain('data-take-in-refused="unreadable"')
    expect(words(page({ is: 'failed', name: 'a', why: 'stopped', again: nobody }))).toContain('Try again')
    expect(words(page({ is: 'refused', name: 'a.pdf', refused: { ok: false, why: 'other', what: 'pdf' } }))).not.toContain('Try again')
  })
})

describe('notes beside a comparison', () => {
  const line = (more: object) => ({ what: 'written', id: 'a', workflow: 'refund', step: 'check', by: 'Olivia', text: 'Is this **right**?', ...more }) as never
  test('each kind has a sentence with who did it, where the note says it', () => {
    const said = words(<NoteLines titles={() => new Map([['check', 'Check the bill']])} notes={{ total: 6, changes: (['written', 'answered', 'closed', 'opened', 'changed', 'deleted'] as const).map((what) => line({ what, by: ['written', 'answered', 'closed'].includes(what) ? 'Olivia' : null })) }} />)
    expect([said.match(/Olivia/g)!.length, said.match(/Check the bill/g)!.length, said.match(/Is this right/g)!.length]).toEqual([3, 6, 6])
  })
  test('more than are shown are counted', () => {
    expect(words(<NoteLines titles={() => new Map([['check', 'Check the bill']])} notes={{ total: 1300, changes: [line({})] }} />)).toMatch(/1,299|1,300/)
  })
})

describe('the text of a note', () => {
  test('Markdown, and never a page, a picture or a script of somebody else', () => {
    const said = html(<NoteText text={'**Look** @[Olivia \\] Owner](user:0193f1a0-0000-7000-8000-000000000001)\n\n- one\n\n<img src=x onerror=alert(1)><script>alert(2)</script>\n\n![x](https://example.test/a.png)\n\n[here](javascript:alert(3))'} />)
    expect(said).toContain('<strong')
    expect(said).toContain('<li')
    for (const bad of ['<img', '<script', 'href="javascript', '<iframe']) expect(said).not.toContain(bad)
    expect(said).toContain('Olivia')
  })
})

describe('the list of projects', () => {
  const project = (more: Partial<StudioProject>) => ({ id: 'p', title: 'Refund', description: '', updatedAt: '2026-12-28T08:00:00.000Z', updatedBy: null, access: 'everyone', ...more }) as StudioProject
  const list = (more: Partial<StudioProject>) => words(<ProjectList projects={[project(more)]} orgSlug="acme" search="" onSearch={nobody} />)
  test('says how many notes are open, and nothing where there is none or the part is off', () => {
    expect([list({ openNotes: 1 }).includes('1 open note'), list({ openNotes: 1200 }).includes('1,200 open notes'), list({}).includes('note')]).toEqual([true, true, false])
  })
})
