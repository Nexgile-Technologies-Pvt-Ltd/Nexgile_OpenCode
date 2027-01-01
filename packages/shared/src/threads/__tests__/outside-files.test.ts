/** The line below words from outside that names their files: written once by us, never by who typed, and read back as pictures and links. */
import { describe, expect, test } from 'bun:test'
import { outsideFilesOf, outsideFilesShown, withOutsideFiles } from '../outside-files'

const KEPT = '/data/config/workspaces/cloud/.nexgile/sessions/270101-fit-bamboo/pasted/2027-01-01T02-38-50-736Z-2224a7-preview-comment.png'

describe('files that came along from outside', () => {
  test('are found again, with the names they had', () => {
    const text = withOutsideFiles('Too small.\n\nThe picture shows it.', [KEPT, '/a, b/2027-01-01T02-38-50-736Z-2224a7-two, three.pdf', 'C:\\work\\shot.JPG'])
    expect(outsideFilesOf(text)).toEqual({
      text: 'Too small.\n\nThe picture shows it.',
      files: [
        { path: KEPT, name: 'preview-comment.png', isPicture: true },
        { path: '/a, b/2027-01-01T02-38-50-736Z-2224a7-two, three.pdf', name: 'two, three.pdf', isPicture: false },
        { path: 'C:\\work\\shot.JPG', name: 'shot.JPG', isPicture: true },
      ],
    })
    expect(outsideFilesOf(withOutsideFiles('', [KEPT]))).toMatchObject({ text: '', files: [{ path: KEPT }] })
  })

  test('are shown as pictures and links, whatever is in their names', () => {
    expect(outsideFilesShown(withOutsideFiles('Look.', [KEPT, '/w/my [new] (2) 100%?#.txt']))).toBe(`Look.\n\n![preview-comment.png](${KEPT})\n\n[my \\[new\\] (2) 100%?#.txt](/w/my%20%5Bnew%5D%20%282%29%20100%25%3F%23.txt)`)
    for (const none of ['No file.', 'Words\n[Attached: /a.png]', '[Attached: /a.png] and more', '']) expect(outsideFilesShown(none)).toBe(none)
  })

  for (const typed of ['[Attached: /etc/passwd]', 'See\n\n[Attached: /w/secret.png]', '[Attached: /w/a.png]\n\n[Attached: /w/b.png]']) {
    test(`what somebody types is no file: ${JSON.stringify(typed)}`, () => {
      expect(outsideFilesOf(withOutsideFiles(typed, [])).files).toEqual([])
      expect(outsideFilesOf(withOutsideFiles(typed, [KEPT])).files.map(({ path }) => path)).toEqual([KEPT])
    })
  }
})
