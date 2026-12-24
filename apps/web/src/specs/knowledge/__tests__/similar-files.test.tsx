/**
 * REG-2 on the web: the line above the files, the dialog with the groups, which buttons a person gets for a file (from
 * what they may change and where the file belongs), the question about a file that came later, the words on a file that
 * was replaced, in the list and in the search, and the comparison of two texts.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type KnowledgeCopies, type KnowledgeCopy, type KnowledgeCopyGroup, type KnowledgeHit, type PlatformClient, type PlatformErrorCode, type VersionCompareHunk } from '@nexgile/platform-client'
import { ORG_ID, PROJECT_ID, render, textOf } from '../../__tests__/fixtures'
import { openingMode } from '../../versions/compare-model'
import { CompareBody } from '../../versions/CompareView'
import { alsoChanged, chosenOf, mayKeepAll, mayKeepBoth, mayUndo, olderFirst, questionsOf, replacedIf } from '../copies-model'
import { SearchHits } from '../KnowledgePanel'
import { knowledgeProblem } from '../model'
import { CopyGroup, CopyQuestionLine, ReplacedLine, SimilarFilesDialog, SimilarFilesLine } from '../SimilarFiles'

const none = () => undefined
const copy = (id: string, over: Partial<KnowledgeCopy> = {}): KnowledgeCopy => ({
  id, projectId: PROJECT_ID, name: `Policy ${id}.docx`, contentType: 'application/pdf', sizeBytes: 2048, changedAt: '2026-12-03T11:00:00.000Z',
  agreement: 72, replacedBy: null, joined: false, canReplace: true, ...over,
})
const group = (files: KnowledgeCopy[], total = files.length): KnowledgeCopyGroup => ({ files, total })
const copies = (groups: KnowledgeCopyGroup[], over: Partial<KnowledgeCopies> = {}): KnowledgeCopies => ({ groups, total: groups.length, open: groups.length, waiting: 0, ...over })
const by = (id: string) => ({ id, name: `Policy ${id}.docx` })

const undecided = group([copy('c', { agreement: null }), copy('b'), copy('a')])
const decided = group([copy('c', { agreement: null }), copy('b', { replacedBy: by('c') }), copy('a', { replacedBy: by('c') })])
const later = group([copy('c', { agreement: null }), copy('d', { joined: true }), copy('b', { replacedBy: by('c') })])

const shown = (g: KnowledgeCopyGroup, projectId: string | null = PROJECT_ID) => render(<CopyGroup group={g} projectId={projectId} locale="en" busy={false} onDecide={none} onCompare={none} />)
/** The buttons of one file of the group, by their marks. */
const buttons = (html: string, id: string) => {
  const from = html.indexOf(`data-knowledge-copy="${id}"`)
  const next = html.indexOf('data-knowledge-copy="', from + 1)
  return [...html.slice(from, next < 0 ? undefined : next).matchAll(/data-knowledge-copy-(compare|too|choose)=/g)].map((m) => m[1])
}

describe('what a person may say of a group', () => {
  test('a file counts instead of those they may change', () => {
    expect(replacedIf(undecided, undecided.files[0]!)).toEqual(['b', 'a'])
    expect(replacedIf(decided, decided.files[1]!)).toEqual(['c', 'a'])
    // it counts already
    expect(replacedIf(decided, decided.files[0]!)).toEqual([])
    const reader = group(undecided.files.map((f) => ({ ...f, canReplace: false })))
    expect(replacedIf(reader, reader.files[0]!)).toEqual([])
    // a file they may not change was replaced: they cannot take that back
    const other = group([copy('c', { agreement: null }), copy('b', { replacedBy: by('c'), canReplace: false })])
    expect(replacedIf(other, other.files[1]!)).toEqual([])
  })

  test("a project's file replaces files of its project; the organisation's replaces any", () => {
    const mixed = group([copy('o', { projectId: null, agreement: null }), copy('p'), copy('q')])
    expect(replacedIf(mixed, mixed.files[0]!)).toEqual(['p', 'q'])
    expect(replacedIf(mixed, mixed.files[1]!)).toEqual(['q'])
  })

  test('undo, "they all count" and "both count"', () => {
    expect(chosenOf(undecided)).toBeNull()
    expect(chosenOf(decided)?.id).toBe('c')
    expect([mayKeepAll(undecided), mayKeepAll(decided), mayUndo(undecided), mayUndo(decided)]).toEqual([true, false, false, true])
    expect(mayUndo(group(decided.files.map((f) => ({ ...f, canReplace: f.id !== 'a' }))))).toBe(false)
    expect(later.files.map((f) => mayKeepBoth(later, f))).toEqual([false, true, false])
  })

  test('two files are compared from the older to the newer one, whichever was pressed', () => {
    const old = copy('old', { changedAt: '2026-01-03T00:00:00.000Z' })
    const now = copy('now')
    expect([olderFirst(old, now), olderFirst(now, old)].map((pair) => pair.map((f) => f.id))).toEqual([['old', 'now'], ['old', 'now']])
    // added together: the names say which one is older
    const [y2024, y2025] = [copy('b', { name: 'Refund policy 2024.md' }), copy('a', { name: 'Refund policy 2025.md' })]
    expect([olderFirst(y2024, y2025), olderFirst(y2025, y2024)].map((pair) => pair.map((f) => f.name))).toEqual([['Refund policy 2024.md', 'Refund policy 2025.md'], ['Refund policy 2024.md', 'Refund policy 2025.md']])
  })

  test('a file replaced by one that was replaced itself: the row of the one that counts now is read again', () => {
    const files = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    expect(alsoChanged(files, { replacedBy: { id: 'b', name: 'pricing 2027.md' } })).toEqual([{ id: 'b' }])
    expect(alsoChanged(files, { replacedBy: null })).toEqual([])
  })

  test('only a file that came after the choice is asked about, and only to people who may answer', () => {
    expect([...questionsOf(copies([undecided, decided, later])).values()].map((q) => [q.file.id, q.chosen.id])).toEqual([['d', 'c']])
    expect(questionsOf(copies([group(later.files.map((f) => ({ ...f, canReplace: false })))])).size).toBe(0)
    expect(questionsOf(null).size).toBe(0)
  })
})

describe('the groups on the page', () => {
  test('the line above the files says how many wait for a decision, and stays away when there are none', () => {
    const line = (c: KnowledgeCopies | null) => render(<SimilarFilesLine copies={c} onOpen={none} />)
    expect(textOf(line(copies([undecided, later], { open: 2 })))).toBe('2 groups of files whose texts say nearly the same Show similar files')
    expect(textOf(line(copies([undecided])))).toStartWith('1 group of files')
    expect(textOf(line(copies([decided], { open: 0 })))).toStartWith('1 group of similar files, and it is decided which one counts')
    expect(line(copies([]))).toBe('')
    expect(line(null)).toBe('')
  })

  test('a group nobody decided about: name, date, size, agreement, and the choices', () => {
    const html = shown(undecided)
    const words = textOf(html)
    expect(words).toStartWith('Policy c.docx and 2 similar files They all count')
    expect(words).toContain('Policy b.docx Dec 3, 2026')
    expect(words).toContain('2.0 KB · 72% the same as Policy c.docx Compare This one counts')
    expect(html).not.toContain('data-knowledge-copies-undo')
    expect(html).not.toContain('data-knowledge-copy-counts')
    expect(['a', 'b', 'c'].map((id) => buttons(html, id))).toEqual([['compare', 'choose'], ['compare', 'choose'], ['choose']])
    // each button says which file it is about
    expect(html).toContain('aria-label="This one counts: Policy b.docx"')
    expect(html).toContain('aria-label="Compare Policy b.docx with Policy c.docx"')
  })

  test('after the choice: what counts, what was replaced, and Undo', () => {
    const html = shown(decided)
    expect(textOf(html)).toContain('Policy c.docx Counts')
    expect(textOf(html)).toContain('Policy b.docx Replaced by Policy c.docx')
    expect(html).toContain('aria-label="Undo: Policy c.docx counts"')
    expect(html).not.toContain('data-knowledge-copies-all')
    expect(buttons(html, 'c')).toEqual([])
    expect(buttons(html, 'b')).toEqual(['compare', 'choose'])
    expect(buttons(shown(later), 'd')).toEqual(['compare', 'too', 'choose'])
  })

  test('people who only read see the group and may compare', () => {
    const html = shown(group(undecided.files.map((f) => ({ ...f, canReplace: false }))))
    expect(['a', 'b', 'c'].map((id) => buttons(html, id))).toEqual([['compare'], ['compare'], []])
    expect(textOf(html)).not.toContain('They all count')
  })

  test("on a project's page the organisation's files say so, and a long group how much of it is shown", () => {
    const mixed = group([copy('o', { projectId: null, agreement: null }), copy('p')], 60)
    expect(textOf(shown(mixed))).toContain('Shared by all projects')
    expect(textOf(shown(mixed))).toContain('The first 2 of 60 files are shown.')
    expect(textOf(shown(mixed, null))).not.toContain('Shared by all projects')
  })

  test('the dialog: what the choice does, what is still compared, and nothing found', () => {
    const client = { call: () => new Promise(() => undefined) } as unknown as Pick<PlatformClient, 'call'>
    const dialog = (data: KnowledgeCopies, comparing: { from: KnowledgeCopy; to: KnowledgeCopy } | null = null) =>
      render(<SimilarFilesDialog client={client} orgId={ORG_ID} projectId={PROJECT_ID} copies={data} locale="en" decide={async () => undefined} problemOf={knowledgeProblem} onClose={none} comparing={comparing} Frame={({ description, children, actions }) => <div>{description}{children}{actions}</div>} />)
    expect(textOf(dialog(copies([undecided], { waiting: 4 })))).toContain('AI agents read only that one. The other files stay where they are. 4 files are still to be compared with the others. Policy c.docx and 2 similar files')
    expect(textOf(dialog(copies([])))).toContain('No files say nearly the same.')
    expect(textOf(dialog(copies([undecided], { total: 120 })))).toContain('The first 1 of 120 groups are shown.')
    expect(dialog(copies([later]), { from: later.files[1]!, to: later.files[0]! })).toContain('Comparing…')
  })
})

describe('on the rows and in the search', () => {
  test('a replaced file names the one that counts; people who may change it let it count again', () => {
    const line = (canManage: boolean) => render(<ReplacedLine file={{ name: 'Policy a.docx', replacedBy: by('c') }} canManage={canManage} busy={false} onCountAgain={none} />)
    expect(textOf(line(true))).toBe('Replaced by Policy c.docx Let it count again')
    expect(line(true)).toContain('aria-label="Let it count again: Policy a.docx"')
    expect(textOf(line(false))).toBe('Replaced by Policy c.docx')
    expect(render(<ReplacedLine file={{ name: 'Policy a.docx', replacedBy: null }} canManage busy={false} onCountAgain={none} />)).toBe('')
  })

  test('a file that came later asks whether it replaces the one that counts', () => {
    const html = render(<CopyQuestionLine question={{ group: later, file: later.files[1]!, chosen: later.files[0]! }} busy={false} onAnswer={none} onCompare={none} />)
    expect(textOf(html)).toBe('This looks like a newer copy of Policy c.docx. Does it replace it? Compare No, both count Yes, it replaces it')
    expect(html).toContain('role="group"')
  })

  test('a hit in a replaced file says so', () => {
    const hit = (over: Partial<KnowledgeHit>): KnowledgeHit => ({ fileId: 'a', name: 'Policy a.docx', version: 1, projectId: PROJECT_ID, folderPath: [], headingPath: [], snippet: '40 euros', score: 1, ...over }) as KnowledgeHit
    const html = render(<SearchHits hits={[hit({ fileId: 'c', name: 'Policy c.docx' }), hit({ replacedBy: by('c') })]} query="allowance" />)
    expect(textOf(html)).toContain('Policy a.docx Replaced by Policy c.docx')
    expect(html.match(/data-knowledge-hit-replaced/g)).toHaveLength(1)
  })
})

describe('the comparison and the errors', () => {
  const HUNK: VersionCompareHunk = {
    from: { startLine: 3, lineCount: 1, blocks: ['The allowance is 40 euros.'] },
    to: { startLine: 3, lineCount: 1, blocks: ['The allowance is 52 euros.'] },
    lines: [{ kind: 'removed', text: 'The allowance is 40 euros.', oldNo: 3 }, { kind: 'added', text: 'The allowance is 52 euros.', newNo: 3 }],
  }

  test("two files are compared in the view of a document's versions, under their names", () => {
    const html = render(
      <CompareBody
        compare={{ hunks: [HUNK], stats: { addedLines: 0, removedLines: 0, changedLines: 1, changedBlocks: 1 } }}
        names={{ from: 'Policy a.docx', to: 'Policy c.docx' }}
        files
        backLabel="Back to the similar files"
        onBack={none}
      />,
    )
    expect(textOf(html)).toContain('Policy a.docx compared with Policy c.docx')
    expect(textOf(html)).toContain('Removed is what only Policy a.docx says. Added is what only Policy c.docx says.')
    expect(textOf(html)).toContain('Changed: 1.')
    expect(textOf(html)).toContain('Back to the similar files')
  })

  test('two files that say the same are called files, and two versions of one are not told apart as files', () => {
    const body = (files: boolean, hunks: VersionCompareHunk[]) => textOf(render(<CompareBody compare={{ hunks, stats: { addedLines: 0, removedLines: 0, changedLines: hunks.length, changedBlocks: hunks.length } }} names={{ from: 'A', to: 'B' }} files={files} onBack={none} />))
    expect(body(true, [])).toContain('The two files have the same text.')
    expect(body(true, [])).not.toContain('Removed is')
    expect(body(false, [])).toContain('The two versions have the same text.')
    expect(body(false, [HUNK])).not.toContain('Removed is')
  })

  test('a file with a long block of lines opens line by line: its block would be shown as removed and added again', () => {
    const step = (n: number) => `Step ${n}: look at light ${n}.`
    const runbook = (changed: string): string => [step(1), changed, ...Array.from({ length: 12 }, (_, i) => step(i + 3))].join('\n')
    const long: VersionCompareHunk = {
      from: { startLine: 1, lineCount: 14, blocks: [runbook(step(2))] },
      to: { startLine: 1, lineCount: 14, blocks: [runbook('Step 2: call the shift lead.')] },
      lines: [
        { kind: 'same', text: step(1), oldNo: 1, newNo: 1 },
        { kind: 'removed', text: step(2), oldNo: 2 },
        { kind: 'added', text: 'Step 2: call the shift lead.', newNo: 2 },
        ...Array.from({ length: 12 }, (_, i) => ({ kind: 'same' as const, text: step(i + 3), oldNo: i + 3, newNo: i + 3 })),
      ],
    }
    expect(openingMode([HUNK, long])).toBe('lines')
    expect(openingMode([HUNK])).toBe('rendered')
    expect(openingMode([])).toBe('rendered')
  })

  test('the words for what the server refuses', () => {
    const refused = (code: PlatformErrorCode, details: Record<string, unknown>) => knowledgeProblem(new PlatformApiError({ status: 409, code, message: 'x', details })).key
    expect(refused('conflict', { reason: 'nothing_to_undo' })).toBe('specs.knowledge.copies.errors.nothingToUndo')
    expect(refused('conflict', { reason: 'other_place' })).toBe('specs.knowledge.copies.errors.otherPlace')
    expect(refused('conflict', { reason: 'not_found_by_search' })).toBe('specs.knowledge.copies.errors.notFound')
    expect(refused('feature_disabled', { flag: 'specs.knowledge_copies' })).toBe('specs.knowledge.copies.errors.disabled')
  })
})
