/** EVR-5: the language of the app for the service worker. */
import { describe, expect, test } from 'bun:test'
import { IDBFactory } from 'fake-indexeddb'
import { readWorkerLanguage, tellWorkerLanguage, WORKER_LANGUAGE_DATABASE } from '../worker-language'

describe('the language for the service worker', () => {
  test('is English until the page has said another one, and again when it says English', async () => {
    const factory = new IDBFactory()
    expect(await readWorkerLanguage(factory)).toBe('en')
    await tellWorkerLanguage('de', factory)
    await tellWorkerLanguage('ja', factory)
    expect(await readWorkerLanguage(factory)).toBe('ja')
    await tellWorkerLanguage('en', factory)
    expect(await readWorkerLanguage(factory)).toBe('en')
  })
  test('is English in a browser that keeps nothing, and nothing fails', async () => {
    const refuses = { open: () => { throw new Error('SecurityError') } } as unknown as IDBFactory
    await tellWorkerLanguage('de', refuses)
    expect(await readWorkerLanguage(refuses)).toBe('en')
    expect(await readWorkerLanguage(undefined)).toBe('en')
  })
  test('is English after a second when the browser does not answer', async () => {
    const never = { open: () => ({}) } as unknown as IDBFactory
    const start = performance.now()
    expect(await readWorkerLanguage(never)).toBe('en')
    expect(performance.now() - start).toBeLessThan(2500)
  })
  test('has a database that sign-out leaves alone', () => { expect(WORKER_LANGUAGE_DATABASE.startsWith('nexgile-spec-')).toBe(false) })
})
