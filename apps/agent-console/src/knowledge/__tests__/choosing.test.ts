/** Which files come out of a folder, and what their documents are called. The browser's own way of opening a folder is in e2e/knowledge-bases.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { documentName, fromDrop, fromInput } from '../choosing.ts'

const file = (name: string, path = ''): File => Object.defineProperty(new File(['x'], name), 'webkitRelativePath', { value: path })
const names = ({ chosen }: { chosen: Array<{ name: string }> }) => chosen.map(({ name }) => name)

describe('the name of a document', () => {
  test('is the path in the folder, so two files with the same name are two documents', () => {
    const { chosen } = fromInput([file('Hotels.pdf', 'Travel/2026/Hotels.pdf'), file('Hotels.pdf', 'Travel/2025/Hotels.pdf')])
    expect(chosen.map(({ name }) => name)).toEqual(['Travel/2025/Hotels.pdf', 'Travel/2026/Hotels.pdf'])
    expect(names(fromInput([file('Hotels.pdf')]))).toEqual(['Hotels.pdf'])
  })

  test('is the same one from every computer, and has nothing in it that nobody sees', () => {
    expect(documentName('Rückgabe.md'.normalize('NFD'))).toBe('Rückgabe.md')
    expect(documentName(' Rules /  Late\norders\u0007.pdf ')).toBe('Rules/Late orders .pdf')
    expect(documentName('/a//b/')).toBe('a/b')
    expect(documentName('مرحبا <b>🧾</b>.pdf')).toBe('مرحبا <b>🧾</b>.pdf')
  })

  test('is cut in its middle when it is too long, and two long ones never become the same', () => {
    const long = (end: string) => `Folder/${'🧾 rather long '.repeat(60)}${end}.pdf`
    const [one, two] = [documentName(long('one')), documentName(long('one').replace('rather', 'really'))]
    for (const name of [one, two]) {
      expect(name.length).toBeLessThanOrEqual(500)
      expect(name.isWellFormed()).toBe(true)
      expect(name).toStartWith('Folder/🧾 r')
      expect(name).toEndWith('one.pdf')
    }
    expect(one).not.toBe(two)
    expect(documentName(long('one'))).toBe(one)
    // the middle alone is another one
    const middle = (sign: string) => documentName(`${'a'.repeat(300)}${sign}${'b'.repeat(400)}`)
    expect(middle('x')).not.toBe(middle('y'))
    expect(documentName('a'.repeat(500))).toBe('a'.repeat(500))
  })
})

describe('a folder', () => {
  test('leaves out what the computer puts there for itself, and nothing that somebody has chosen as a file', () => {
    const inFolder = ['Rules/.DS_Store', 'Rules/Thumbs.db', 'Rules/~$Late.docx', 'Rules/.git/config', 'Rules/__MACOSX/a.pdf', 'Rules/Desktop.ini', 'Rules/Late.docx', 'Rules/v.2/a.b.pdf']
    const found = fromInput(inFolder.map((path) => file(path.split('/').at(-1)!, path)))
    expect([names(found), found.leftOut, found.lost]).toEqual([['Rules/Late.docx', 'Rules/v.2/a.b.pdf'], 6, 0])
    expect(names(fromInput([file('.env.md')]))).toEqual(['.env.md'])
  })

  type Made = { name: string; inside?: Made[]; isLost?: boolean }
  const entry = ({ name, inside, isLost }: Made, above = ''): FileSystemEntry => {
    const fullPath = `${above}/${name}`
    if (!inside) return { name, fullPath, isFile: true, isDirectory: false, file: (done: (file: File) => void, no: (error: Error) => void) => (isLost ? no(new Error('gone')) : done(file(name))) } as unknown as FileSystemEntry
    return {
      name, fullPath, isFile: false, isDirectory: true,
      createReader() {
        const rest = inside.map((one) => entry(one, fullPath))
        // a browser gives a hundred at most
        return { readEntries: (done: (some: FileSystemEntry[]) => void) => done(rest.splice(0, 100)) }
      },
    } as unknown as FileSystemEntry
  }
  const item = (made: Made): DataTransferItem => ({ kind: 'file', webkitGetAsEntry: () => entry(made), getAsFile: () => null }) as unknown as DataTransferItem

  test('that is dropped is opened to its last file, also with more than a hundred in one, and what cannot be opened is counted', async () => {
    const many = Array.from({ length: 250 }, (_, at) => ({ name: `rule-${String(at).padStart(3, '0')}.md` }))
    const found = await fromDrop([item({ name: 'Rules', inside: [{ name: '2026', inside: many }, { name: '.DS_Store' }, { name: 'gone.pdf', isLost: true }, { name: 'empty', inside: [] }] }), item({ name: 'One.pdf' }), { kind: 'string' } as DataTransferItem])
    expect([found.chosen.length, found.leftOut, found.lost]).toEqual([251, 1, 1])
    expect(names(found).slice(0, 2)).toEqual(['One.pdf', 'Rules/2026/rule-000.md'])
    expect(names(found).at(-1)).toBe('Rules/2026/rule-249.md')
  })

  test('a file that lies on no disk comes too, and the folder beside it is opened', async () => {
    const found = await fromDrop([{ ...item({ name: 'Picture.png', isLost: true }), getAsFile: () => file('Picture.png') }, { ...item({ name: 'Rules', inside: [{ name: 'a.pdf' }] }), getAsFile: () => file('Rules') }])
    expect([names(found), found.lost]).toEqual([['Picture.png', 'Rules/a.pdf'], 0])
  })

  test('a browser that opens no folders still gives the files', async () => {
    expect(names(await fromDrop([{ kind: 'file', getAsFile: () => file('One.pdf') } as unknown as DataTransferItem]))).toEqual(['One.pdf'])
  })
})
