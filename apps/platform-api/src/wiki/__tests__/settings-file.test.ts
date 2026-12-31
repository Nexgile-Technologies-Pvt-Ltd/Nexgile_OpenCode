import { describe, expect, test } from 'bun:test'
import { matcherOf, readWikiFile } from '../settings-file.ts'

describe('.nexgile/wiki.yaml', () => {
  test('everything that it can say', () => {
    const { settings, file } = readWikiFile(
      ['audience: New colleagues', 'language: de', 'leave_out: [legacy/, "*.sql"]', 'folder: docs/our-wiki/', 'pages:', '  - overview', '  - flows', '  - title: Wie Preise entstehen', '    about: Die Regeln für Rabatte', '    files: [packages/pricing/]'].join('\n'),
    )
    expect(settings).toEqual({
      audience: 'New colleagues',
      language: 'de',
      leftOut: ['legacy/', '*.sql'],
      folder: 'docs/our-wiki',
      pages: [{ usual: 'overview' }, { usual: 'flows' }, { own: { title: 'Wie Preise entstehen', about: 'Die Regeln für Rabatte', files: ['packages/pricing/'] } }],
    })
    expect(file).toEqual({ says: ['audience', 'language', 'leftOut', 'pages', 'folder'], audience: 'New colleagues', language: 'de', leftOut: ['legacy/', '*.sql'], mistakes: [] })
  })

  test('an empty file says nothing', () => {
    expect(readWikiFile('')).toEqual({ settings: {}, file: { says: [], mistakes: [] } })
    expect(readWikiFile('# later\n')).toEqual({ settings: {}, file: { says: [], mistakes: [] } })
  })

  test('each mistake is said with its line, and the rest holds', () => {
    const { settings, file } = readWikiFile(
      ['audience: [a]', 'language: klingon-language', 'leave_out: [../secret, ok/]', 'folder: ../../etc', 'colour: red', 'pages:', '  - history', '  - about: no title', '  - title: A', '  - title: a', '  - title: B', '    size: 3'].join('\n'),
    )
    expect(settings).toEqual({ leftOut: ['ok/'], pages: [{ own: { title: 'A', about: '', files: [] } }, { own: { title: 'B', about: '', files: [] } }] })
    expect(file.mistakes.map((words) => words.slice(0, words.indexOf(':')))).toEqual(['Line 1', 'Line 2', 'Line 3', 'Line 4', 'Line 5', 'Line 7', 'Line 8', 'Line 10', 'Line 12'])
  })

  test('what is no YAML, no map, or a trick', () => {
    expect(readWikiFile('a: [').file.mistakes[0]).toStartWith('Line ')
    expect(readWikiFile('- a').file.mistakes).toHaveLength(1)
    const bomb = ['a: &a [x,x,x,x,x,x,x,x,x]', 'b: &b [*a,*a,*a,*a,*a,*a,*a,*a]', 'leave_out: [*b,*b,*b,*b,*b,*b]'].join('\n')
    const started = performance.now()
    expect(readWikiFile(bomb).settings.leftOut).toEqual([])
    expect(performance.now() - started).toBeLessThan(500)
  })
})

describe('what is left out', () => {
  test('as .gitignore has it', () => {
    const isOut = matcherOf(['legacy/', '*.sql', 'docs/old', '!keep.sql', 'src/*/gen/'])
    expect(['legacy/a.ts', 'x/legacy/b/c.ts', 'db/1.sql', 'docs/old/a.md', 'src/a/gen/x.ts'].map(isOut)).toEqual([true, true, true, true, true])
    expect(['legacy', 'src/legacy.ts', 'db/keep.sql', 'x/docs/old/a.md', 'src/gen/x.ts', 'src/a.ts'].map(isOut)).toEqual([false, false, false, false, false, false])
    expect(matcherOf([])('a')).toBe(false)
  })

  test('a pattern with many stars takes no time', () => {
    const isOut = matcherOf([`${'*a'.repeat(100)}b`, 'a/**/b/**/c/**/d'])
    const started = performance.now()
    isOut('a'.repeat(5_000))
    isOut(`a/${'b/c/'.repeat(1_000)}x`)
    expect(performance.now() - started).toBeLessThan(500)
  })
})
