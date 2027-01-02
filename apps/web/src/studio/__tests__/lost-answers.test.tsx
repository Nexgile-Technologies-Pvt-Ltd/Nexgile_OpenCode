/**
 * When something goes wrong between the browser and Studio (#1587): which key a repeated press goes out with, what a page says while the
 * service is away, and what counts as deleted. The rest: apps/web/e2e/studio/lost-answers.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { ROUTES, type AnyRouteDef } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { Problem } from '../changes/parts'
import { makeOnce } from '../once'
import { Problem as MapProblem } from '../ontology/parts'
import { studioProblem, untilGone, untilGoneIfLost } from '../studio-errors'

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

  test('a change that names a version goes out again as it was, although the page knows a newer one by then, until the service says no', async () => {
    const once = makeOnce()
    const sent: { key: string; version: number }[] = []
    const press = (version: number, outcome: object | null) => once('a note', async (key, body) => {
      sent.push({ key, ...body })
      if (outcome) throw outcome
    }, { version })
    for (const unknown of [lost, { code: 'internal', status: 503 }, { code: 'conflict', status: 409, details: { reason: 'idempotency_in_progress' } }]) await expect(press(3, unknown)).rejects.toBe(unknown)
    await press(4, null)
    expect(sent.map(({ version }) => version)).toEqual([3, 3, 3, 3])
    expect(new Set(sent.map(({ key }) => key)).size).toBe(1)

    // a no is an answer: nothing was done, and the next press means what the page shows then
    const refused = { code: 'conflict', status: 409, details: { reason: 'changed' } }
    await expect(press(5, refused)).rejects.toBe(refused)
    await press(6, null)
    expect(sent.slice(4).map(({ version }) => version)).toEqual([5, 6])
    expect(new Set(sent.map(({ key }) => key)).size).toBe(3)
  })

  test('a first time that was never done and is too old by now goes out as the page shows it, and a real "somebody was faster" is said', async () => {
    const once = makeOnce()
    const sent: { key: string; version: number }[] = []
    const newer = { code: 'conflict', status: 409, details: { reason: 'changed' } }
    let now = 3
    const press = (version: number, isAway = false) => once('a note', async (key, body) => {
      sent.push({ key, ...body })
      if (isAway) throw { code: 'unavailable', status: 502 }
      if (body.version !== now) throw newer
    }, { version })
    await expect(press(3, true)).rejects.toMatchObject({ status: 502 })
    now = 4
    await press(4)
    expect(sent.map(({ version }) => version)).toEqual([3, 3, 4])
    expect([sent[0]!.key === sent[1]!.key, sent[1]!.key === sent[2]!.key]).toEqual([true, false])

    await expect(press(4, true)).rejects.toMatchObject({ status: 502 })
    now = 5
    await expect(press(4)).rejects.toBe(newer)
    expect(sent.slice(3).map(({ version }) => version)).toEqual([4, 4])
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
  for (const error of [{ code: 'unavailable', status: 503 }, { code: 'internal', status: 502 }, { code: 'internal', status: 503 }, { code: 'internal', status: 504 }]) expect(key(error)).toBe('cloud.errors.unavailable')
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
    expect(away).toContain('The service is busy or restarting. Try again shortly.')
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
  // a dialog about the thing itself looks when nobody answers, and only then
  const gone = { code: 'not_found', status: 404 }
  expect(await untilGone(Promise.reject(lost), () => Promise.reject(gone))).toBeUndefined()
  await expect(untilGone(Promise.reject(lost), () => Promise.resolve('there'))).rejects.toBe(lost)
  await expect(untilGone(Promise.reject({ code: 'forbidden', status: 403 }), () => Promise.reject(gone))).rejects.toEqual({ code: 'forbidden', status: 403 })
})

test('deleted in one of several ways: what somebody else has deleted is no answer to the press, and a lost answer is looked after', async () => {
  const gone = { code: 'not_found', status: 404 }
  expect(await untilGoneIfLost(Promise.resolve(3), () => Promise.reject(gone))).toBe(3)
  expect(await untilGoneIfLost(Promise.reject(lost), () => Promise.reject(gone))).toBeUndefined()
  await expect(untilGoneIfLost(Promise.reject(lost), () => Promise.resolve({}))).rejects.toBe(lost)
  await expect(untilGoneIfLost(Promise.reject(lost), () => Promise.reject(lost))).rejects.toBe(lost)
  await expect(untilGoneIfLost(Promise.reject(gone), () => Promise.reject(gone))).rejects.toBe(gone)
})

/** The text between the bracket before `at` and the one that closes it. */
const callAround = (text: string, at: number): string => {
  const start = text.lastIndexOf('(', at)
  let depth = 0
  for (let i = start; i < text.length; i++) {
    if (text[i] === '(') depth++
    if (text[i] === ')' && --depth === 0) return text.slice(start, i + 1)
  }
  return text.slice(start)
}

/** Each place of the web app that calls one of these routes of Studio. */
const callsOf = (isMeant: (route: AnyRouteDef) => boolean) => {
  const src = join(import.meta.dir, '../..')
  const meant = new Set(Object.entries<AnyRouteDef>(ROUTES).filter(([id, route]) => id.startsWith('studio.') && isMeant(route)).map(([id]) => id))
  return readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file) && !/__tests__|\.test\./.test(file)).flatMap((file) => {
    const text = readFileSync(join(src, file), 'utf8')
    return [...text.matchAll(/\bcall\(\s*'(studio\.[A-Za-z.]+)'/g)].filter(([, id]) => meant.has(id!)).map(({ 1: id, index }) => ({ place: `${id} in ${file}`, before: text.slice(0, index), call: callAround(text, index + 5) }))
  })
}

test('every change whose answer the service gives again is sent with a key', () => {
  const found = callsOf(({ idempotency }) => idempotency === 'supported')
  expect(found.length).toBeGreaterThan(100)
  // `options`: the key comes from whoever asks for the change, one line above
  expect(found.filter(({ call }) => !/\b(idempotencyKey|options)\b/.test(call)).map(({ place }) => place)).toEqual([])
})

test('whatever deletes is done when the thing is not there any more', () => {
  // here the service itself says "done" the second time, or nobody waits for an answer
  const others = ['assistant.removeDocument', 'tryFiles.delete', 'answers.unmark', 'git.disconnect', 'tests.takeBack'].map((id) => `studio.${id}`)
  const found = callsOf(({ method }) => method === 'DELETE')
  expect(found.length).toBeGreaterThan(25)
  expect(found.filter(({ place, before }) => !others.some((id) => place.startsWith(`${id} `)) && !/untilGone\((once\([^()]*\(\) => )?(this\.)?(client|platform)\.$/.test(before)).map(({ place }) => place)).toEqual([])
})
