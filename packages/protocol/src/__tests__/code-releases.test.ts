import { describe, expect, test } from 'bun:test'
import { checkCodeReleaseCompareRequest, checkCodeReleaseRequest, checkCodeReleaseSearchRequest, CODE_RELEASE_ERROR_MESSAGES, CODE_RELEASE_LIMITS, codeReleaseName, codeReleaseSuffix, isCodeReleaseRef, type CodeReleaseRef } from '../code-releases'
import { CODE_READING_LIMITS } from '../code-reading'

const session = 'chat:0190a000-0000-7000-8000-0000000000c1'
const tag = (name: string): CodeReleaseRef => ({ type: 'tag', name })
const branch = (name: string): CodeReleaseRef => ({ type: 'branch', name })
const ok = { repositoryId: 'r1', ref: tag('v5.0.3'), session }

describe('the code of a release (RPO-10)', () => {
  test('a ref is a name that Git gives a branch or a tag, or a commit', () => {
    for (const ref of [tag('v5.0.3'), tag('5'), branch('release/5.x'), branch('größe-7'), branch('feature/JIRA-12_x+y'), { type: 'commit', name: 'abcdef1' }, { type: 'commit', name: 'a'.repeat(40) }]) expect(isCodeReleaseRef(ref)).toBe(true)
    const bad = [
      null, 'v5', {}, { type: 'tag' }, { type: 'pull', name: '7' }, tag(''), tag('x'.repeat(256)), tag('-x'), tag('--upload-pack=x'), tag('a b'), tag('a\nb'), tag('a..b'), tag('a//b'), tag('/a'), tag('a/'), tag('a.'), tag('.a'), tag('a/.b'),
      tag('a.lock'), tag('a.lock/b'), tag('a@{1}'), tag('@'), tag('a~1'), tag('a^'), tag('a:b'), tag('a?'), tag('a*'), tag('a[b'), tag('a\\b'),
      { type: 'commit', name: 'abcdef' }, { type: 'commit', name: 'ABCDEF1' }, { type: 'commit', name: 'main' }, { type: 'commit', name: 'a'.repeat(65) },
    ]
    for (const ref of bad) expect(isCodeReleaseRef(ref)).toBe(false)
  })

  test('its folder has a plain name that no other ref has', () => {
    expect(codeReleaseName('acme/shop', tag('v5.0.3'))).toBe('acme/shop@v5.0.3')
    expect(codeReleaseSuffix({ type: 'commit', name: 'a'.repeat(40) })).toBe('aaaaaaaaaaaa')
    const refs = [branch('release/5'), branch('release-5'), tag('release/5'), tag('release-5'), branch('v5.0.3'), tag('v5.0.3'), tag('../x'), branch('ä'), branch('ö'), tag('x'.repeat(200)), tag('x'.repeat(201))]
    const names = refs.map(codeReleaseSuffix)
    expect(new Set(names).size).toBe(refs.length)
    for (const name of names) expect(name).toMatch(/^[A-Za-z0-9_][A-Za-z0-9._-]{0,59}$/)
    expect(codeReleaseSuffix(branch('release/5'))).toMatch(/^release-5-[0-9a-f]{8}$/)
  })

  test('a request names a repository, a ref and a chat or a job, and nothing else', () => {
    expect(checkCodeReleaseRequest({ ...ok, more: 1 })).toEqual(ok)
    for (const bad of [null, 'x', {}, { ...ok, repositoryId: '../x' }, { ...ok, ref: tag('-x') }, { ...ok, ref: 'v5' }, { ...ok, session: 'person:1' }]) expect(() => checkCodeReleaseRequest(bad)).toThrow(TypeError)
    expect(checkCodeReleaseSearchRequest({ ...ok, query: '東京' })).toEqual({ ...ok, query: '東京' })
    for (const query of ['', ' ', 7, 'x'.repeat(CODE_READING_LIMITS.searchQueryChars + 1)]) expect(() => checkCodeReleaseSearchRequest({ ...ok, query })).toThrow(TypeError)
  })

  test('a comparison names one release, another or the default branch, and files below the root', () => {
    const from = tag('v4')
    const asked = { repositoryId: 'r1', from, to: null, session }
    expect(checkCodeReleaseCompareRequest(asked)).toEqual({ ...asked, ofDefault: false, area: '', paths: [] })
    expect(checkCodeReleaseCompareRequest({ ...asked, to: tag('v5'), ofDefault: true, area: 'src/api/', paths: ['a.ts', 'a.ts', 'src/b c.ts'] })).toEqual({ ...asked, to: tag('v5'), ofDefault: true, area: 'src/api', paths: ['a.ts', 'src/b c.ts'] })
    const paths = (...p: unknown[]) => ({ ...asked, paths: p })
    for (const bad of [{ ...asked, to: undefined }, { ...asked, to: 'v5' }, { ...asked, from: undefined }, { ...asked, area: '../x' }, { ...asked, area: 7 }, paths('/etc/passwd'), paths('a/../../b'), paths('a//b'), paths(''), paths('a\nb'), paths(7), paths(...Array.from({ length: CODE_RELEASE_LIMITS.comparedPaths + 1 }, (_, i) => `f${i}`)), { ...asked, paths: 'a' }]) {
      expect(() => checkCodeReleaseCompareRequest(bad)).toThrow(TypeError)
    }
  })

  test('each failure has a sentence', () => {
    for (const message of Object.values(CODE_RELEASE_ERROR_MESSAGES)) expect(message).toMatch(/^[A-Z].*\.$/)
  })
})
