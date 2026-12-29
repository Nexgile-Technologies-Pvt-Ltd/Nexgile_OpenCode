import { afterEach, beforeEach, expect, test } from 'bun:test'
import { hasWordsToLose, keepsWords, mayReloadFor, newBuild, siteNow } from '../new-build'

const site = (entry: string) => `<!doctype html><html><head><link rel="modulepreload" href="/assets/router-1.js">
<script>window.x = 1</script><script type="module" crossorigin src="${entry}"></script></head><body></body></html>`
const OWN = '/assets/index-A.js'
const real = { sessionStorage: globalThis.sessionStorage, document: globalThis.document }
const put = (name: keyof typeof real, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })

beforeEach(() => {
  const kept = new Map<string, string>()
  put('sessionStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) })
  put('document', { querySelectorAll: () => [] })
})
afterEach(() => {
  put('sessionStorage', real.sessionStorage)
  put('document', real.document)
})

test('another build is there only when the site begins with another script', async () => {
  expect(await newBuild(OWN, async () => site('/assets/index-B.js'))).toBe('/assets/index-B.js')
  expect(await newBuild(OWN, async () => site(OWN))).toBeNull()
  expect(await newBuild('/@vite/client', async () => '<script type="module" src="/@vite/client"></script><script type="module" src="/src/main.tsx"></script>')).toBeNull()
})

test('no answer, another page in its place, or a page that does not know its own script: nobody is told of a new build', async () => {
  expect(await newBuild(OWN, async () => { throw new TypeError('Failed to fetch') })).toBeNull()
  expect(await newBuild(OWN, async () => '')).toBeNull()
  expect(await newBuild(OWN, async () => '<h1>Down for maintenance</h1><script src="/other.js"></script>')).toBeNull()
  expect(await newBuild(null, async () => site('/assets/index-B.js'))).toBeNull()
})

test('a site that answers with the same script is told apart from one that does not answer', async () => {
  expect(await siteNow(OWN, async () => site(OWN))).toEqual({ is: 'same', entry: OWN })
  expect(await siteNow(OWN, async () => site('/assets/index-B.js'))).toEqual({ is: 'new', entry: '/assets/index-B.js' })
  for (const read of [async () => '', async () => '<h1>Down for maintenance</h1>', async () => { throw new TypeError('Load failed') }]) expect(await siteNow(OWN, read)).toEqual({ is: 'away' })
  expect(await siteNow(null, async () => site(OWN))).toEqual({ is: 'away' })
})

test('the app is loaded again once for each build', () => {
  expect(mayReloadFor('/assets/index-B.js')).toBe(true)
  expect(mayReloadFor('/assets/index-B.js')).toBe(false)
  expect(mayReloadFor('/assets/index-C.js')).toBe(true)
})

test('never by itself where the browser keeps nothing: it could go on for ever', () => {
  put('sessionStorage', { getItem: () => { throw new Error('denied') } })
  expect(mayReloadFor('/assets/index-B.js')).toBe(false)
})

test('what is kept over the load is not lost; what one of the keepers could not keep is', () => {
  const asked: string[] = []
  expect(hasWordsToLose()).toBe(false)
  const stopFirst = keepsWords(() => { asked.push('first'); return false })
  const stopSecond = keepsWords(() => { asked.push('second'); return true })
  expect(hasWordsToLose()).toBe(true)
  expect(asked).toEqual(['first', 'second'])
  stopFirst()
  expect(hasWordsToLose()).toBe(false)
  stopSecond()
})
