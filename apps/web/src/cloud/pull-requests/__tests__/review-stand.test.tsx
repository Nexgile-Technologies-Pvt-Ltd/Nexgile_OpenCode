/** How the automatic review stands on the page of a pull request (#2296): nothing found, nothing read yet and left out are three different sentences, in the words of the host. */
import { describe, expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { answerOf, findingOf, PR_URL, reviewOf } from '../../review/__tests__/fixtures'
import type { Found } from '../findings'
import { hasReview, ReviewStand } from '../ReviewStand'

setupI18n()
const t = i18n.t.bind(i18n)
const stand = (over: Partial<Found>) =>
  renderToStaticMarkup(<I18nextProvider i18n={i18n}><ReviewStand found={{ answer: answerOf({ findings: [] }), open: [], url: PR_URL, again: async () => null, ...over }} /></I18nextProvider>).replace(/&#x27;/g, "'")
const BUTTON = 'data-review-again'

describe('how the review stands', () => {
  test('is there where a repository is reviewed, or a review was made before it was turned off', () => {
    expect(hasReview({ answer: null })).toBe(false)
    expect(hasReview({ answer: answerOf({ isOn: false, review: null, findings: [] }) })).toBe(false)
    expect(hasReview({ answer: answerOf({ isOn: true, review: null, findings: [] }) })).toBe(true)
    expect(hasReview({ answer: answerOf({ isOn: false }) })).toBe(true)
    expect(stand({ answer: null })).toBe('')
  })
  test('says that nothing was found only when it was read to the end', () => {
    const nothing = t('cloud.review.nothing')
    expect(stand({})).toContain(nothing)
    expect(stand({ open: [findingOf()] })).not.toContain(nothing)
    for (const review of [null, reviewOf({ status: 'queued' }), reviewOf({ status: 'running' }), reviewOf({ status: 'skipped', reason: 'pr_cost_limit' }), reviewOf({ status: 'failed', reason: null })]) {
      const html = stand({ answer: answerOf({ review, findings: [] }) })
      expect(html).not.toContain(nothing)
      expect(html).toMatch(/<p role="status"[^>]*>[^<]{10,}<\/p>/)
    }
    expect(stand({ answer: answerOf({ review: reviewOf({ status: 'skipped', reason: 'pr_cost_limit' }), findings: [] }) })).toContain(t('cloud.review.why.limitPullRequest'))
  })
  test('names the host, and speaks of a merge request where it is one', () => {
    const writes = answerOf({ review: reviewOf({ status: 'running', step: 'write' }), findings: [] })
    expect(stand({ answer: writes })).toContain(t('cloud.review.now.write', { host: 'GitHub' }))
    const url = 'https://gitlab.com/acme/shop/-/merge_requests/7'
    expect(stand({ answer: writes, url })).toContain(t('cloud.review.now.write', { host: 'GitLab' }))
    expect(stand({ answer: answerOf({ review: reviewOf({ status: 'skipped', reason: 'closed' }), findings: [] }), url })).toContain('merge request')
  })
  test('names the commit that was read, so that an older one is known as such', () => {
    const counts = { must: 0, should: 0, note: 0, files: 3, filesRead: 2 }
    const review = reviewOf({ headSha: '9f3ab21'.padEnd(40, '0'), counts: { ...reviewOf().counts!, ...counts } })
    expect(stand({ answer: answerOf({ review, findings: [] }) })).toContain(t('cloud.review.read', { count: 3, read: 2, commit: '9f3ab21' }))
  })
  test('offers another look to whoever may ask for it, and not while one is made', () => {
    expect(stand({})).toContain(BUTTON)
    expect(stand({})).toContain(t('cloud.review.again'))
    expect(stand({ answer: answerOf({ review: null, findings: [] }) })).toContain(t('cloud.review.now.button'))
    // a Viewer, and a pull request that is closed
    expect(stand({ again: null })).not.toContain(BUTTON)
    for (const status of ['queued', 'running'] as const) expect(stand({ answer: answerOf({ review: reviewOf({ status }), findings: [] }) })).not.toContain(BUTTON)
    expect(stand({ answer: answerOf({ isOn: false, findings: [] }) })).not.toContain(BUTTON)
  })
})
