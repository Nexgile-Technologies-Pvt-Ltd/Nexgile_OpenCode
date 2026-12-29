/** Which files of a paste somebody copied, and which are only a picture of the text beside them (copied-files.ts). */
import { describe, expect, test } from 'bun:test'
import { copiedFiles, htmlHasText } from '../copied-files'

const clipboard = (names: string[], data: Record<string, string> = {}) => ({ files: names.map((name) => new File(['x'], name)) as unknown as FileList, getData: (type: string) => data[type] ?? '' })
const names = (...given: Parameters<typeof clipboard>) => copiedFiles(clipboard(...given)).map(({ name }) => name)

describe('copiedFiles', () => {
  test('a screenshot and a picture of a web page are files, also with the address of the picture beside it', () => {
    expect(names(['image.png'])).toEqual(['image.png'])
    expect(names(['image.png'], { 'text/html': '<meta charset="utf-8"><img src="https://shop.test/plan.png" alt="A plan">' })).toEqual(['image.png'])
    expect(names(['image.png'], { 'text/plain': 'https://shop.test/plan.png', 'text/html': '<img src="https://shop.test/plan.png">' })).toEqual(['image.png'])
  })

  test('text of a word processor and cells of a spreadsheet are text: their picture is no file that somebody copied', () => {
    expect(names(['image.png'], { 'text/plain': 'Amount\t20\r\n', 'text/html': '<table><tr><td>Amount</td><td>20</td></tr></table>' })).toEqual([])
    expect(names(['image.png'], { 'text/plain': 'https://shop.test/\r\n', 'text/html': '<table><tr><td>https://shop.test/</td></tr></table>' })).toEqual([])
    expect(names(['image.png'], { 'text/plain': 'A sentence.' })).toEqual([])
    expect(names(['image.png'], { 'text/html': '<p>A sentence.</p>' })).toEqual([])
  })

  test('files of the file manager come with their names, paths or addresses as text', () => {
    // é as one sign and as two, which a Mac writes
    expect(names(['Plan e\u0301.pdf', 'b.png'], { 'text/plain': 'Plan \u00e9.pdf\rb.png' })).toHaveLength(2)
    expect(names(['a b.png'], { 'text/plain': '/home/mara/Pictures/a b.png' })).toEqual(['a b.png'])
    expect(names(['a b.png'], { 'text/plain': 'file:///home/mara/Pictures/a%20b.png\n' })).toEqual(['a b.png'])
    expect(names(['a%.png'], { 'text/plain': 'C:\\Pictures\\a%.png' })).toEqual(['a%.png'])
    expect(names(['a.png'], { 'text/plain': 'a.png\nand a line about it' })).toEqual([])
    expect(names(['b.png'], { 'text/plain': 'file:///home/%E0%A4%A.png' })).toEqual([])
  })

  test('nothing copied is nothing', () => {
    expect(copiedFiles(null)).toEqual([])
    expect(names([], { 'text/plain': 'a' })).toEqual([])
  })
})

test('htmlHasText: a picture, a style or a comment is no text', () => {
  expect(htmlHasText('<style>td{}</style><!-- note --><img alt="A plan">&nbsp;')).toBe(false)
  expect(htmlHasText('<b>1</b>')).toBe(true)
})
