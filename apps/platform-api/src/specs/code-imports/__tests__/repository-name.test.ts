import { describe, expect, test } from 'bun:test'
import { releaseFileName } from '../../programmes/export.ts'
import { repositoryName } from '../store.ts'

describe('names made from what a person typed', () => {
  test('a letter with an accent is the letter without it, never a gap in the word', () => {
    expect(repositoryName('Rückgaben Zürich', 'archive')).toBe('Ruckgaben-Zurich')
    expect(repositoryName('Rückgaben'.normalize('NFD'), 'archive')).toBe('Ruckgaben')
    expect(releaseFileName('ONE', 'Frühjahr 2027')).toBe('ONE-release-Fruhjahr-2027.csv')
  })

  test('the file of a release keeps a name in any script, and nothing that a path or a header takes', () => {
    expect(releaseFileName('D11', '第11次发布 D11 😀')).toBe('D11-release-第11次发布-D11.csv')
    expect(releaseFileName('D11', '한글 が')).toBe('D11-release-한글-が.csv')
    expect(releaseFileName('D11', '../"\r\n😀')).toBe('D11-release.csv')
    expect([...releaseFileName('D11', '发'.repeat(200))].length).toBe('D11-release-.csv'.length + 60)
  })

  test('nothing that a path takes: the word for its kind; markup and folders are hyphens', () => {
    expect([repositoryName('望遠鏡', 'archive'), repositoryName('🔭')]).toEqual(['code', 'database'])
    expect(repositoryName('../<b>Mailer</b>', 'archive')).toBe('b-Mailer-b')
  })
})
