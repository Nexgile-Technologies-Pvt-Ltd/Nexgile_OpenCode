import { describe, expect, test } from 'bun:test'
import { languageIdForPath } from '../language-id'

// As Monaco registers them
const LANGUAGES = [
  { id: 'plaintext', extensions: ['.txt'] },
  { id: 'python', extensions: ['.py', '.rpy', '.pyw', '.cpy', '.gyp', '.gypi'] },
  { id: 'dockerfile', extensions: ['.dockerfile'], filenames: ['Dockerfile'] },
  { id: 'twig', extensions: ['.twig'] },
  { id: 'html', extensions: ['.html', '.html.twig'] },
]

describe('languageIdForPath', () => {
  test('goes by the name, then by the longest extension, whatever the case', () => {
    expect(['src/run.PY', 'deploy/Dockerfile', 'a/page.html.twig', 'notes', 'C:\\x\\y.txt'].map(p => languageIdForPath(p, LANGUAGES)))
      .toEqual(['python', 'dockerfile', 'html', 'plaintext', 'plaintext'])
  })

  test('a COBOL copybook is not Python, and takes a COBOL language that an extension brings', () => {
    expect(languageIdForPath('copy/PAYROLL.CPY', LANGUAGES)).toBe('plaintext')
    expect(languageIdForPath('copy/PAYROLL.CPY', [...LANGUAGES, { id: 'cobol', extensions: ['.cbl', '.cpy'] }])).toBe('cobol')
  })

  test('a page of Grails is HTML, unless an extension brings its language', () => {
    expect(languageIdForPath('grails-app/views/order/show.gsp', LANGUAGES)).toBe('html')
    expect(languageIdForPath('order/show.gsp', [...LANGUAGES, { id: 'gsp', extensions: ['.gsp'] }])).toBe('gsp')
    expect(languageIdForPath('order/show.gsp', [{ id: 'python', extensions: ['.py'] }])).toBe('plaintext')
  })
})
