/**
 * When something goes wrong between the browser and Studio (#1587): which key a repeated press goes out with, what a page says while the
 * service is away, and what counts as deleted. The rest: apps/web/e2e/studio/lost-answers.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { Problem } from '../changes/parts'
import { makeOnce } from '../once'
import { Problem as MapProblem } from '../ontology/parts'
import { studioProblem, untilGone } from '../studio-errors'

setupI18n()
const lost = { code: 'network', message: 'fetch failed' }

describe('the same press again', () => {
  /** Notes the keys, and loses the answers for as long as `isAway`. */
  const service = () => {
    const seen: string[] = []
    const state = { seen, isAway: true, send: async (key: string) => { seen.push(key); if (state.isAway) throw lost; return 'done' } }
    return state
  }

  test('goes out with the same key until an answer has arrived, and then with a new one', async () => {
    const [once, one] = [makeOnce(), service()]
    await expect(once({ do: 'approve', words: 'Fine.' }, one.send)).rejects.toBe(lost)
    await expect(once({ do: 'approve', words: 'Fine.' }, one.send)).rejects.toBe(lost)
    one.isAway = false
    expect(await once({ do: 'approve', words: 'Fine.' }, one.send)).toBe('done')
    expect(new Set(one.seen).size).toBe(1)
    await once({ do: 'approve', words: 'Fine.' }, one.send)
    expect(new Set(one.seen).size).toBe(2)
  })

  test('something else has a key of its own, and the first one keeps its own meanwhile', async () => {
    const [once, one] = [makeOnce(), service()]
    for (const words of ['Fine.', 'Not yet.', 'Fine.', 'Not yet.']) await once({ words }, one.send).catch(() => {})
    const [a, b, c, d] = one.seen
    expect([a === c, b === d, a === b]).toEqual([true, true, false])
  })

  test('each page and each form has its own', async () => {
    const one = service()
    for (const once of [makeOnce(), makeOnce()]) await once('sign', one.send).catch(() => {})
    expect(new Set(one.seen).size).toBe(2)
  })
})

test('a service that is away, starts again or has too much to do is named as that', () => {
  const key = (error: object) => studioProblem(error).key
  // from the service, and from what stands before it, which sends a page of HTML
  for (const error of [{ code: 'unavailable', status: 503 }, { code: 'internal', status: 502 }, { code: 'internal', status: 503 }, { code: 'internal', status: 504 }]) expect(key(error)).toBe('studio.errors.unavailable')
  for (const code of ['network', 'timeout']) expect(key({ code })).toBe('cloud.common.offline')
  // a defect stays a defect, with the number under which it can be found
  expect(studioProblem({ code: 'internal', status: 500, requestId: 'req-1' })).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req-1' } })
  // it says what it is about, when it says that
  expect(key({ code: 'feature_disabled', status: 503 })).toBe('web.flags.disabled')
})

test('why something cannot be read stands in the page beside the button', () => {
  for (const One of [Problem, MapProblem]) {
    const html = (error: unknown, reading = false) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><One error={error} onRetry={() => {}} reading={reading} /></I18nextProvider>)
    const away = html({ code: 'internal', status: 502 })
    expect(away).toContain('role="alert"')
    expect(away).toContain('The service is busy or starting again. Try again in a moment.')
    expect(away).toContain('Retry')
    expect(away).not.toContain('disabled=""')
    // and it stays there while it is read once more
    expect(html(lost, true)).toMatch(/role="alert".*disabled=""/)
    // the session says itself what happens next
    expect(html({ code: 'unauthenticated', status: 401 })).toBe('')
  }
})

test('what is not there any more is deleted, and nothing else counts as that', async () => {
  expect(await untilGone(Promise.resolve(undefined))).toBeUndefined()
  expect(await untilGone(Promise.reject({ code: 'not_found', status: 404 }))).toBeUndefined()
  for (const error of [lost, { code: 'forbidden', status: 403 }, { code: 'conflict', status: 409 }]) await expect(untilGone(Promise.reject(error))).rejects.toBe(error)
})
