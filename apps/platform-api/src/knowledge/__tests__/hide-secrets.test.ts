/**
 * DRD-9: what is hidden in a file (hide-secrets.ts) and when there is too much of it. The rules and the lines themselves are
 * tested in packages/shared/src/artifacts/__tests__/mask-secret-lines.test.ts. Key-shaped values are built from parts.
 */
import { describe, expect, test } from 'bun:test'
import { HIDDEN_SECRET_LINE } from '@nexgile/shared/artifacts/secret-patterns'
import { hiddenOfPages, ownPages, reportOfPages, type KnowledgePage } from '../file-pages.ts'
import { hiddenNote, parseHiddenLines } from '../hidden-lines.ts'
import { hideInFile, hideInText, keptPart, secretIn, secretInTyped, tooManyHidden } from '../hide-secrets.ts'
import type { ExtractResult } from '../extractor.ts'
import { leftOutNote, parseFilePart, resultOf, wholeFile, type FilePart } from '../file-parts.ts'

const AWS = ['AKIA', 'Z7QW3RTY', 'UIOP4ASD'].join('')
const prose = (n: number) => Array.from({ length: n }, (_, i) => `Step ${i + 1}: restart the service.`)
const read = (markdown: string, over: Partial<ExtractResult> = {}): ExtractResult => ({ markdown, report: [], converterVersion: 1, ...over })
const secrets = (n: number) => Array.from({ length: n }, () => `value: ${AWS}`)
const judged = (lines: string[], whole = true) => {
  const { text, hidden } = hideInText(lines.join('\n'))
  return tooManyHidden(text, hidden, whole)
}

describe('secretInTyped', () => {
  // a person can take it out, so what is only hidden in a file is refused in a note, a description and a corrected page
  test('a password next to its name counts, not only what has the shape of a key', () => {
    expect(secretInTyped(`One\nThe key is ${AWS}`)).toMatchObject({ line: 2 })
    expect(secretInTyped('- item two\n- Password: Hunter22-Coral!x')).toEqual({ rule: 'secret.named-password', line: 2 })
    expect(secretInTyped('The password has at least 12 characters.\nPassword: ask the shift lead')).toBeNull()
  })
})

describe('hideInFile', () => {
  test('a file without a secret is the same object, without a note', () => {
    const file = read(prose(3).join('\n'))
    expect(hideInFile(file)).toEqual({ read: file, hidden: [], refuse: null })
    expect(hideInFile(file).read).toBe(file)
  })

  test('the note comes first and names the line and what it looks like, never the value', () => {
    const { read: masked, hidden } = hideInFile(read([...prose(87), `The key is ${AWS}`, ...prose(12)].join('\n'), { report: [{ code: 'comments', count: 2, places: [] }] }))
    expect(hidden).toEqual([{ rules: ['secret.aws-access-key'], line: 88 }])
    expect(masked.report).toEqual([{ code: 'hidden_lines', count: 1, places: ['line 88: an AWS access key'] }, { code: 'comments', count: 2, places: [] }])
    expect(masked.markdown.split('\n')[87]).toBe(HIDDEN_SECRET_LINE)
    expect(JSON.stringify(masked)).not.toContain(AWS)
  })

  test('a password next to its name is hidden like a key: nobody finds it in the search', () => {
    const { read: masked, refuse } = hideInFile(read([...prose(60), 'User: bench', `Password: ${'Winter-2026'}-bench!`, ...prose(20)].join('\n')))
    expect(masked.markdown).not.toContain('Winter-2026')
    expect(masked.report[0]!.places).toEqual(['line 62: a password or a key next to its name'])
    expect(refuse).toBeNull()
  })

  test('pages and pictures stay where they are when lines above them change their length; a line of a PDF is named by its page', () => {
    const pages = ['one\n\n', `two\n${AWS} and a long line around it that is much longer than the words for it\nend of two\n\n`, 'three\n\n', `${AWS}\nfour`]
    const markdown = pages.join('')
    const starts = pages.map((_, i) => pages.slice(0, i).join('').length)
    const at = markdown.indexOf('three') + 2
    const { read: masked, hidden } = hideInFile(read(markdown, { filePages: { starts, scanned: [3] }, pictures: [{ number: 1, at, place: '' }] as unknown as ExtractResult['pictures'] }))
    expect(hidden).toEqual([{ rules: ['secret.aws-access-key'], line: 2, page: 2 }, { rules: ['secret.aws-access-key'], line: 1, page: 4 }])
    expect(masked.filePages!.starts.map((s) => masked.markdown.slice(s).split('\n')[0])).toEqual(['one', 'two', 'three', HIDDEN_SECRET_LINE])
    expect(masked.markdown.slice(masked.pictures![0]!.at)).toStartWith('ree')
    expect(masked.report[0]!.places).toEqual(['page 2, line 2: an AWS access key', 'page 4, line 1: an AWS access key'])
    expect(ownPages(masked.markdown, masked.filePages!, hidden).map((p) => p.hidden)).toEqual([[], [{ rules: ['secret.aws-access-key'], line: 2 }], [], [{ rules: ['secret.aws-access-key'], line: 1 }]])
  })

  test('the words of a picture on a hidden line stay, and its place is the one in the new text', () => {
    const line = `see [Picture 1: not read] with ${AWS} here`
    const markdown = `before\n${line}\nafter`
    const { read: masked } = hideInFile(read(markdown, { pictures: [{ number: 1, at: markdown.indexOf('[Picture 1'), place: '' }] as unknown as ExtractResult['pictures'] }))
    expect(masked.markdown).not.toContain(AWS)
    expect(masked.pictures).toHaveLength(1)
    expect(masked.markdown.slice(masked.pictures![0]!.at)).toStartWith('[Picture 1')
  })
})

describe('the name of a place', () => {
  test('a sheet or a heading with a secret is not named in a note, and the others are', () => {
    const report = [{ code: 'hidden_sheets' as const, count: 2, places: [`sheet "${AWS}"`, 'sheet "Costs"'] }]
    const pictures = [{ number: 1, at: 0, place: `on sheet ${AWS}` }, { number: 2, at: 22, place: 'on sheet Costs' }] as unknown as NonNullable<ExtractResult['pictures']>
    const { read: masked, hidden } = hideInFile(read('[Picture 1: not read]\n[Picture 2: not read]', { report, pictures }))
    expect(hidden).toEqual([])
    expect(masked.report).toEqual([{ code: 'hidden_sheets', count: 2, places: [HIDDEN_SECRET_LINE, 'sheet "Costs"'] }])
    expect(masked.pictures!.map((p) => p.place)).toEqual([HIDDEN_SECRET_LINE, 'on sheet Costs'])
  })

  test('a part that is missing is named after the heading before the one with a secret', () => {
    const token = ['gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('')
    const parts = [part(1, `# Access\n\n# ${token}\n`), { ...part(2, ''), left: 'timeout' as const }]
    expect(leftOutNote(parts, 'text/markdown', 2)?.places).toEqual(['part 2 of 2, after "Access"'])
    expect(leftOutNote([part(1, `# ${token}\n`), parts[1]!], 'text/markdown', 2)?.places).toEqual(['part 2 of 2'])
  })
})

const part = (number: number, markdown: string, over: Partial<FilePart> = {}): FilePart => ({ part: number, markdown, notes: [], pictures: [], characters: 100, personalData: [], ...over })

describe('a part of a long file', () => {
  const KEY = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `MIIEow${from + i}IBAAKCAQEA7Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0Lz9Xc8Vb7Nm6Qw5E`)
  const [BEGIN, END] = [['-----BEGIN ', 'PRIVATE KEY-----'].join(''), ['-----END ', 'PRIVATE KEY-----'].join('')]
  /** As the next run gets it from the database. */
  const again = (p: FilePart) => parseFilePart(p.part, JSON.parse(JSON.stringify(p)) as Record<string, unknown>)
  const whole = (parts: FilePart[], type: string) => hideInFile(resultOf(wholeFile(parts, type, parts.length), type, null, { isLocked: false }))

  test('is kept without its secrets, and the same when there is none', () => {
    const plain = part(1, 'Restart the service.')
    expect(keptPart(plain)).toEqual({ part: plain, refuse: null })
    const { part: kept, refuse } = keptPart(part(2, `see [Picture 1: not read]\nkey: ${AWS}\nend`, { notes: [{ code: 'pictures', count: 1, places: [`picture 1 on ${AWS}`] }], pictures: [{ number: 1, at: 4, place: `on ${AWS}` }] as unknown as FilePart['pictures'] }))
    expect(refuse).toBeNull()
    expect(kept).toMatchObject({ markdown: `see [Picture 1: not read]\n${HIDDEN_SECRET_LINE}\nend`, hidden: [{ rules: ['secret.aws-access-key'], line: 2 }], notes: [{ code: 'pictures', count: 1, places: [HIDDEN_SECRET_LINE] }] })
    expect(JSON.stringify(kept)).not.toContain(AWS)
    // a part that another run kept is not hidden twice, and its lines stay known
    expect(keptPart(again(kept)).part.hidden).toEqual(kept.hidden!)
  })

  test('the whole file says the same whether its parts were kept or not', () => {
    const parts = [part(1, `one\n${AWS}\n\n`), part(2, 'two\n\n'), part(3, `three\nfour ${AWS}`)]
    for (const type of ['application/pdf', 'text/markdown']) {
      const [fresh, resumed] = [whole(parts, type), whole([...parts.slice(0, 2).map((p) => again(keptPart(p).part)), parts[2]!], type)]
      expect(resumed.hidden).toEqual(fresh.hidden)
      expect(resumed.read.markdown).toBe(fresh.read.markdown)
      expect(resumed.read.report).toEqual(fresh.read.report)
      expect(resumed.read.filePages).toEqual(fresh.read.filePages!)
    }
    expect(whole(parts, 'application/pdf').hidden).toEqual([{ rules: ['secret.aws-access-key'], line: 2, page: 1 }, { rules: ['secret.aws-access-key'], line: 2, page: 3 }])
    expect(whole(parts, 'text/markdown').hidden.map((h) => h.line)).toEqual([2, 7])
  })

  test('a private key over two pages is hidden on both, also when the first was kept by an earlier run', () => {
    const parts = [part(1, `Access\n${[BEGIN, ...KEY(10, 20)].join('\n')}\n\n`), part(2, `${[...KEY(20, 30), END].join('\n')}\nRestart.`)]
    for (const first of [parts[0]!, again(keptPart(parts[0]!).part)]) {
      const { read: masked } = whole([first, parts[1]!], 'application/pdf')
      expect(masked.markdown).not.toMatch(/MIIEow|PRIVATE KEY/)
      expect(masked.markdown).toStartWith('Access\n')
      expect(masked.markdown).toEndWith('\nRestart.')
    }
  })
})

describe('too many', () => {
  test('exactly 20 places are hidden, 21 refuse the file at the first one', () => {
    expect(judged([...prose(600), ...secrets(20)])).toBeNull()
    expect(judged([...prose(600), ...secrets(21)])).toEqual({ rule: 'secret.aws-access-key', line: 601 })
    // the number counts also while pages wait
    expect(judged([...prose(1), ...secrets(20)], false)).toBeNull()
    expect(judged([...prose(1), ...secrets(21)], false)).not.toBeNull()
  })

  test('exactly 5 % of the lines with something on them are hidden, more refuse the file', () => {
    expect(judged([...prose(19), ...secrets(1)])).toBeNull()
    expect(judged([...prose(18), ...secrets(1)])).toEqual({ rule: 'secret.aws-access-key', line: 19 })
    // empty lines are no lines of text
    expect(judged([...prose(18).flatMap((l) => [l, '', '  ']), ...secrets(1)])).not.toBeNull()
    // and the part says nothing before the last page was read
    expect(judged(secrets(1), false)).toBeNull()
  })

  test('without a hidden line nothing is counted, also in an empty text', () => {
    expect(tooManyHidden('', [], true)).toBeNull()
    expect(secretIn('Nothing here')).toBeNull()
    expect(secretIn(`a\n${AWS}`)).toEqual({ rule: 'secret.aws-access-key', line: 2 })
  })
})

describe('the note of a file with scanned pages', () => {
  const HIDDEN = [{ rules: ['secret.aws-access-key'], line: 2 }]
  const page = (n: number, over: Partial<KnowledgePage>): KnowledgePage => ({ page: n, state: 'read', text: '', readText: null, confidence: 95, correctedText: null, ...over })
  const masked = `Access\n${HIDDEN_SECRET_LINE}`
  const report = (pages: KnowledgePage[]) => reportOfPages([], 'application/pdf', pages).filter((n) => n.code === 'hidden_lines')

  test('names the lines of pages with text, of scans and of both, and none of a page without one', () => {
    const pages = [page(1, { state: 'text', text: masked, hiddenLines: HIDDEN }), page(2, { readText: 'Nothing' }), page(3, { readText: masked, hiddenLines: [{ rules: ['secret.private-key'], line: 2, to: 28 }] })]
    expect(report(pages)).toEqual([{ code: 'hidden_lines', count: 2, places: ['page 1, line 2: an AWS access key', 'page 3, lines 2 to 28: a private key block'] }])
    expect(report([pages[1]!])).toEqual([])
  })

  test('a corrected page counts the lines a person left in it, where they are now', () => {
    expect(hiddenOfPages([page(4, { readText: masked, hiddenLines: HIDDEN, correctedText: `A new first line\nAccess\n${HIDDEN_SECRET_LINE}` })])).toEqual([{ rules: ['secret.aws-access-key'], line: 3, page: 4 }])
    expect(hiddenOfPages([page(4, { readText: masked, hiddenLines: HIDDEN, correctedText: 'Access' })])).toEqual([])
  })
})

test('the lines of a page come back from the database as they went in; anything else is none', () => {
  const lines = [{ rules: ['secret.private-key', 'secret.aws-access-key'], line: 4, to: 30 }, { rules: ['secret.aws-access-key'], line: 40 }]
  expect(parseHiddenLines(JSON.parse(JSON.stringify(lines)))).toEqual(lines)
  for (const other of [null, {}, 'x', [null], [{ rules: [], line: 1 }], [{ rules: [3], line: 1 }], [{ rules: ['a'] }]]) expect(parseHiddenLines(other)).toEqual([])
  expect(hiddenNote(lines).places).toEqual(['lines 4 to 30: a private key block and an AWS access key', 'line 40: an AWS access key'])
})
