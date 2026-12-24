import { describe, expect, test } from 'bun:test'
import { releaseFileName } from '../../programmes/export.ts'
import { repositoryName } from '../store.ts'

describe('names made from what a person typed', () => {
  test('a letter with an accent is the letter without it, never a gap in the word', () => {
    expect(repositoryName('Rückgaben Zürich', 'archive')).toBe('Ruckgaben-Zurich')
    expect(repositoryName('Rückgaben'.normalize('NFD'), 'archive')).toBe('Ruckgaben')
    expect(releaseFileName('ONE', 'Frühjahr 2027')).toBe('ONE-release-Fruhjahr-2027.csv')
  })

  test('nothing that a path takes: the word for its kind; markup and folders are hyphens', () => {
    expect([repositoryName('望遠鏡', 'archive'), repositoryName('🔭')]).toEqual(['code', 'database'])
    expect(repositoryName('../<b>Mailer</b>', 'archive')).toBe('b-Mailer-b')
  })
})
