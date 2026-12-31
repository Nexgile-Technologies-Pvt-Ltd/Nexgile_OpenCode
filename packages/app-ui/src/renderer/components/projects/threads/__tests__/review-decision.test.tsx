/** What follows from the changes, on a phone (EVR-2): Merge it only for a pull request that can be merged, and always a way back to the thread. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import i18next from 'i18next'
import { I18nextProvider } from 'react-i18next'
import en from '@nexgile/shared/i18n/locales/en.json'
import type { ThreadPr, ThreadRecord } from '@nexgile/shared/threads/types'
import { ReviewDecision } from '../ReviewDecision'

const i18n = i18next.createInstance()
await i18n.init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false } })

const shown = (pr?: Partial<ThreadPr>) => renderToStaticMarkup(
  <I18nextProvider i18n={i18n}>
    <ReviewDecision
      thread={{ id: 'thr_1', sessionId: 's1', branch: 'b', pushed: true, lastReport: { report: { outcome: 'finished' } }, ...(pr && { pr: { number: 7, url: 'https://github.com/acme/shop/pull/7', state: 'open', ...pr } }) } as ThreadRecord}
      onMerge={async () => {}}
      onAskForChange={() => {}}
    />
  </I18nextProvider>,
)

describe('the lower end of Review changes on a phone', () => {
  test('an open pull request: how it stands, Merge it, Ask for a change', () => {
    const html = shown()
    expect(shown({})).toContain('data-pr-action="merge_it"')
    expect(shown({})).toMatch(/#7 · Open/)
    expect(html).not.toContain('merge_it')
    expect(html).toContain('review-ask-for-change')
  })

  test('nothing to merge: a draft, a conflict, a merged one', () => {
    for (const pr of [{ state: 'draft' }, { mergeable: 'conflicting' }, { state: 'merged' }, { state: 'closed' }] as Partial<ThreadPr>[]) {
      const html = shown(pr)
      expect(html).not.toContain('merge_it')
      expect(html).toContain('review-ask-for-change')
    }
  })
})
