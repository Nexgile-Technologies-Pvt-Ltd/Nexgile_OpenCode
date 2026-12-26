/** #1319: a version's own address, and how the page follows it. */
import { afterEach, describe, expect, test } from 'bun:test'
import { docVersionOf } from '../../paths'
import { followVersionLink, versionLink } from '../linked-version'
import { resetVersionStores, setVersionView, versionViewOf } from '../store'
import { DOC } from './fixtures'

const V1 = '00000000-0000-4000-8000-0000000000c1'
const V2 = '00000000-0000-4000-8000-0000000000c2'

afterEach(() => resetVersionStores())

describe('the address', () => {
  test("a spec's document by its kind, also from the spec's own address; any other document by the page's", () => {
    const at = (pathname: string) => versionLink({ origin: 'https://app.test', pathname }, 'requirements', V1)
    expect(at('/o/acme-dev/specs/NEX/s/demo')).toBe(`https://app.test/o/acme-dev/specs/NEX/s/demo/requirements?docVersion=${V1}`)
    expect(at('/o/acme-dev/specs/NEX/s/demo/requirements')).toBe(`https://app.test/o/acme-dev/specs/NEX/s/demo/requirements?docVersion=${V1}`)
    expect(at('/o/acme-dev/specs/NEX/features/sign-in')).toBe(`https://app.test/o/acme-dev/specs/NEX/features/sign-in?docVersion=${V1}`)
    expect(docVersionOf(new URL(at('/o/acme-dev/specs/NEX/s/demo')).search)).toBe(V1)
  })

  test('only an id is one', () => {
    expect(docVersionOf(`?thread=t&docVersion=${V1.toUpperCase()}`)).toBe(V1)
    for (const search of ['', '?docVersion=', '?docVersion=../x', '?docVersion=7', `?version=${V1}`]) expect(docVersionOf(search)).toBeNull()
  })
})

describe('the page', () => {
  test('shows the version of its address, and drops it from the address once something else is looked at', () => {
    for (const next of [{ kind: 'live' }, { kind: 'preview', versionId: V2 }, { kind: 'compare', from: V1, to: 'current' }] as const) {
      let left = 0
      followVersionLink(DOC, `?docVersion=${V1}`, () => left++)
      expect(versionViewOf(DOC)).toEqual({ kind: 'preview', versionId: V1 })
      // the row of the same version, and another document's view, change nothing
      setVersionView(DOC, { kind: 'preview', versionId: V1 })
      setVersionView('another', { kind: 'live' })
      expect(left).toBe(0)
      setVersionView(DOC, next)
      setVersionView(DOC, { kind: 'live' })
      expect(left).toBe(1)
    }
  })

  test('without one, what is shown stays; and leaving the page is not looking at something else', () => {
    setVersionView(DOC, { kind: 'preview', versionId: V2 })
    followVersionLink(DOC, '?thread=t', () => expect.unreachable())()
    expect(versionViewOf(DOC)).toEqual({ kind: 'preview', versionId: V2 })
    const stop = followVersionLink(DOC, `?docVersion=${V1}`, () => expect.unreachable())
    stop()
    setVersionView(DOC, { kind: 'live' })
  })
})
