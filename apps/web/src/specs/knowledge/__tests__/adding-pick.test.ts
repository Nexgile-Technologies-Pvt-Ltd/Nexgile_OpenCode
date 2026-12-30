/** EAS-4: what is made of a choice or a drop, folders with everything in them too. */
import { describe, expect, test } from 'bun:test'
import { filesOfDrop, filesOfField, folderNameOf } from '../adding/pick'

const file = (path: string): File => {
  const name = path.split('/').at(-1)!
  return Object.assign(new File(['x'], name), path.includes('/') ? { webkitRelativePath: path } : {})
}
const said = ({ files, hidden }: { files: Array<{ file: { name: string }; path: readonly string[] | null }>; hidden: number }) => [files.map((f) => (f.path === null ? f.file.name : [...f.path, f.file.name].join('/'))), hidden]

/** A tree as a browser gives it: files are their names, folders their content; a folder tells at most a hundred at a time. */
type Tree = { [name: string]: Tree | null }
function entryOf(name: string, tree: Tree | null): FileSystemEntry {
  if (tree === null) return { name, isDirectory: false, isFile: true, file: (done: (f: File) => void) => done(new File(['x'], name)) } as unknown as FileSystemEntry
  return {
    name, isDirectory: true, isFile: false,
    createReader: () => {
      const left = Object.entries(tree).map(([child, inside]) => entryOf(child, inside))
      return { readEntries: (done: (some: FileSystemEntry[]) => void) => done(left.splice(0, 100)) }
    },
  } as unknown as FileSystemEntry
}
const dropped = (tree: Tree) => {
  const items = Object.entries(tree).map(([name, inside]) => ({ kind: 'file', webkitGetAsEntry: () => entryOf(name, inside) }))
  return { files: Object.keys(tree).map((name) => new File(['x'], name)), items }
}

describe('files of a field', () => {
  test('chosen one by one keep their order and have no folder', () => {
    expect(said(filesOfField([file('b.md'), file('a.md'), file('.hidden.md')]))).toEqual([['b.md', 'a.md', '.hidden.md'], 0])
  })
  test('of a folder: each with its folders, by name, without what the system keeps for itself', () => {
    const list = ['Old/b10.md', 'Old/b2.md', 'Old/.DS_Store', 'Old/Rules/a.md', 'Old/Thumbs.db', 'Old/desktop.ini', 'Old/.git/config', 'Old/~$letter.docx', 'Old/__MACOSX/x.md']
    expect(said(filesOfField(list.map(file)))).toEqual([['Old/b2.md', 'Old/b10.md', 'Old/Rules/a.md'], 6])
  })
})

describe('what was dropped', () => {
  test('files alone are the files', () => {
    expect(said(filesOfDrop(dropped({ 'b.md': null, 'a.md': null })) as never)).toEqual([['b.md', 'a.md'], 0])
  })
  test('a folder with 250 files in one folder and more below it is read to its end', async () => {
    const inside: Tree = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`f${i}.md`, null]))
    const pick = await filesOfDrop(dropped({ 'by itself.md': null, Old: { ...inside, '.DS_Store': null, Deep: { Deeper: { 'z.md': null } }, Empty: {} } }))
    expect(pick.files).toHaveLength(252)
    expect(pick.hidden).toBe(1)
    expect(pick.files.find((f) => f.file.name === 'z.md')!.path).toEqual(['Old', 'Deep', 'Deeper'])
    expect(pick.files.find((f) => f.file.name === 'by itself.md')!.path).toBeNull()
  })
  test('an empty folder is nothing', async () => {
    expect(said(await filesOfDrop(dropped({ Empty: { Inside: {} } })) as never)).toEqual([[], 0])
  })
})

test('the name of a folder is one that a folder here may have', () => {
  expect(folderNameOf('Regeln')).toBe('Regeln')
  expect(folderNameOf('  a\\b\u0007c ')).toBe('a-b c')
  expect(folderNameOf('Übersicht')).toBe('Übersicht'.normalize('NFC'))
  expect(folderNameOf('\u202Egnp.exe')).toBe('gnp.exe')
  expect(folderNameOf('..')).toBe('-')
  expect(folderNameOf('   ')).toBe('-')
  expect(folderNameOf('x'.repeat(500)).length).toBeLessThanOrEqual(120)
})
