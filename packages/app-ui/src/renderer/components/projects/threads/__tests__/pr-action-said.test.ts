/** A pull request button that the thread carries out says so: its card changes only once it is done (../thread-pr-action.ts). */
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { toast } from 'sonner'
import type { TFunction } from 'i18next'
import en from '@nexgile/shared/i18n/locales/en.json'
import { threadPrAction } from '../thread-pr-action'

const t = ((key: string) => (en as Record<string, string>)[key] ?? key) as unknown as TFunction
const had = Object.getOwnPropertyDescriptor(globalThis, 'window')
const info = spyOn(toast, 'info').mockImplementation(() => 1)

function host(result: { openUrl?: string; asked?: true }): void {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { electronAPI: { threads: { prAction: async () => result }, openUrl: async () => {} } } })
}

afterEach(() => {
  info.mockClear()
  if (had) Object.defineProperty(globalThis, 'window', had)
  else Reflect.deleteProperty(globalThis, 'window')
})

describe('threadPrAction', () => {
  test('Merge it that the thread does says that it was asked', async () => {
    host({ asked: true })
    await threadPrAction('merge_it', 'ws', 'ditto', 'thr_1', t)
    expect(info.mock.calls.map(c => c[0])).toEqual(['The thread was asked and is on it'])
  })

  test('one that is done at once, or only opens a page, says nothing', async () => {
    host({})
    await threadPrAction('merge_it', 'ws', 'ditto', 'thr_1', t)
    host({ openUrl: 'https://github.com/acme/api/pull/1' })
    await threadPrAction('review_pr', 'ws', 'ditto', 'thr_1', t)
    expect(info).not.toHaveBeenCalled()
  })
})
