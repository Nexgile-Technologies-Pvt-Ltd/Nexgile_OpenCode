/** The attack-test model adapter (SCN-6): it builds a probe from the model's JSON, judges a response, and does the safe thing when the model is missing, refuses, or answers nonsense. A made-up model stands in; no real model is asked. */
import { describe, expect, test } from 'bun:test'
import type { AttackTestCheck } from '@nexgile/platform-client'
import { attackModelFor, ModelAway } from '../model.ts'
import type { ProbeResponse, SeenStep } from '../engine.ts'
import { ModelRefused, type ModelAnswer, type WikiModel, type WikiModels } from '../../../wiki/model.ts'

const CHECKS: readonly AttackTestCheck[] = ['rights_between_orgs', 'injection']
const answer = (text: string, usd = 0.001): ModelAnswer => ({ text, usd, tokensIn: 10, tokensOut: 10, isCut: false })

/** A model whose every answer is scripted, in order; `of` can also be made to return no model. */
const fakeModels = (replies: (string | Error)[], opts: { none?: boolean } = {}): { models: WikiModels; asked: string[] } => {
  const asked: string[] = []
  let i = 0
  const model: WikiModel = {
    name: 'made-up',
    mostUsd: () => 0.01,
    ask: async (question) => {
      asked.push(question.message)
      const reply = replies[Math.min(i++, replies.length - 1)]
      if (reply instanceof Error) throw reply
      return answer(reply ?? '{"done": true}')
    },
  }
  return { asked, models: { of: async () => (opts.none ? null : model), names: async () => [] } }
}

const run = { orgId: 'org-a', checks: CHECKS, target: 'shop.test' }
const nextCtx = (history: SeenStep[] = []) => ({ checks: CHECKS, target: 'shop.test', history })
const response = (over: Partial<ProbeResponse> = {}): ProbeResponse => ({ status: 200, headers: { 'content-type': 'application/json' }, text: '{}', ...over })
const seen = (path: string): SeenStep => ({ probe: { checkKind: 'injection', method: 'GET', host: 'shop.test', path, purpose: 'look' }, response: response(), refused: null })

describe('next: choosing a request', () => {
  test('builds a probe from the model JSON', async () => {
    const { models } = fakeModels(['{"probe": {"checkKind": "rights_between_orgs", "method": "get", "host": "shop.test", "path": "orders/9", "purpose": "read another org order"}}'])
    const step = await attackModelFor(models, run).next(nextCtx())
    expect(step).not.toBeNull()
    expect(step!.probe).toMatchObject({ checkKind: 'rights_between_orgs', method: 'GET', host: 'shop.test', path: '/orders/9', purpose: 'read another org order' })
  })
  test('reads JSON even inside prose and a code fence', async () => {
    const { models } = fakeModels(['Here is my next move:\n```json\n{"probe": {"method": "POST", "host": "shop.test", "path": "/login", "body": {"u": "x"}, "purpose": "try injection"}}\n```\nthat should do it'])
    const step = await attackModelFor(models, run).next(nextCtx())
    expect(step!.probe.method).toBe('POST')
    expect(step!.probe.body).toEqual({ u: 'x' })
    expect(step!.probe.checkKind).toBe('rights_between_orgs') // not named → the first check
  })
  test('a request that deletes is never made: the model is asked again, and told why; no header names another host', async () => {
    const deletes = fakeModels(['{"probe": {"method": "DELETE", "host": "shop.test", "path": "/orders/9", "purpose": "see whether it goes"}}', '{"probe": {"method": "GET", "host": "shop.test", "path": "/orders/9", "purpose": "read it"}}'])
    const adapter = attackModelFor(deletes.models, run)
    expect((await adapter.next(nextCtx([seen('/a')])))!.probe).toMatchObject({ method: 'GET', path: '/orders/9' })
    expect(deletes.asked[1]).toContain('DELETE is never sent in this test')
    expect(adapter.spent()).toMatchObject({ calls: 2, usd: 0.002, tokensIn: 20, tokensOut: 20 })
    const host = fakeModels(['{"probe": {"method": "GET", "host": "shop.test", "path": "/", "headers": {"Host": "other.example.com", "X-Forwarded-Host": "other.example.com", "Accept": "text/html"}, "purpose": "p"}}'])
    expect((await attackModelFor(host.models, run).next(nextCtx()))!.probe.headers).toEqual({ Accept: 'text/html' })
  })
  test('only its own word ends the run: an answer that cannot be used three times is a model that is not there', async () => {
    expect(await attackModelFor(fakeModels(['{"done": true}']).models, run).next(nextCtx([seen('/a')]))).toBeNull()
    for (const reply of ['I think we are finished here.', '{"probe": {"method": "GET"}}', '', '[1, 2']) {
      const { models, asked } = fakeModels([reply])
      await expect(attackModelFor(models, run).next(nextCtx([seen('/a')]))).rejects.toMatchObject({ name: 'ModelUnavailable', reason: 'model_unavailable' })
      expect(asked).toHaveLength(3)
    }
  })
  test('it sees what came back, the newest nearly whole, and its own notes', async () => {
    const { models, asked } = fakeModels(['{"probe": {"method": "GET", "host": "shop.test", "path": "/b", "purpose": "p"}, "notes": "session sid=u2, left: /checkout"}', '{"done": true}'])
    const adapter = attackModelFor(models, run)
    const long: SeenStep = { ...seen('/long'), response: response({ status: 302, headers: { location: 'https://elsewhere.example.test/', date: 'today' }, text: `${'x'.repeat(5_900)}the end` }) }
    await adapter.next(nextCtx([seen('/a'), { ...seen('/gone'), response: null, refused: 'not_in_agreement' }, long]))
    await adapter.next(nextCtx([{ ...seen('/a'), response: null, status: 200, isLost: true }]))
    expect(asked[0]).toContain('GET https://shop.test/gone (look) → not sent: not_in_agreement')
    expect(asked[0]).toContain('location: https://elsewhere.example.test/')
    expect(asked[0]).toContain('the end')
    expect(asked[0]).not.toContain('date: today')
    expect(asked[1]).toContain('session sid=u2, left: /checkout')
    expect(asked[1]).toContain('the test was interrupted before the answer was looked at')
  })
})

describe('a model that says too early that it is done', () => {
  const of = (checkKind: AttackTestCheck): SeenStep => ({ ...seen('/'), probe: { ...seen('/').probe, checkKind } })
  test('is told which checks it has hardly tried, and goes on', async () => {
    const { models, asked } = fakeModels(['{"done": true}', '{"probe": {"checkKind": "rights_between_orgs", "method": "GET", "host": "shop.test", "path": "/orders?shop=other", "purpose": "look"}}'])
    const step = await attackModelFor(models, run).next(nextCtx([of('injection'), of('injection'), of('rights_between_orgs')]))
    expect(step?.probe.path).toBe('/orders?shop=other')
    expect(asked[1]).toContain('hardly anything was sent for these checks: rights_between_orgs.')
  })
  test('is done when each was tried, when it stays with it, and after a repair', async () => {
    const questions = async (history: SeenStep[], over: Partial<Parameters<typeof attackModelFor>[1]> = {}) => {
      const { models, asked } = fakeModels(['{"done": true}'])
      expect(await attackModelFor(models, { ...run, ...over }).next(nextCtx(history))).toBeNull()
      return asked.length
    }
    expect(await questions([of('injection'), of('injection'), of('rights_between_orgs'), of('rights_between_orgs')])).toBe(1)
    expect(await questions([])).toBe(3)
    expect(await questions([], { again: [{ findingId: 'f', title: 'A', detail: 'B', method: 'GET', host: 'shop.test', path: '/', purpose: 'c' }] })).toBe(1)
  })
  test('a request that was not sent says what it was refused for', async () => {
    const { models, asked } = fakeModels(['{"done": true}'])
    await attackModelFor(models, run).next(nextCtx([{ ...of('injection'), response: null, refused: 'harmful_action' }]))
    expect(asked[0]).toContain('not sent: it names an action that does harm, or an address inside a network.')
  })
})

describe('the test accounts of the agreement', () => {
  test('their names reach the agent, with no password, and only when there are any', async () => {
    const { models, asked } = fakeModels(['{"done": true}'])
    await attackModelFor(models, { ...run, accounts: ['tester@shop.test', 'two@shop.test'] }).next(nextCtx())
    expect(asked[0]).toContain('The owner named these test accounts for this app: tester@shop.test, two@shop.test.')
    expect(asked[0]).toContain('You are given no password')
    const none = fakeModels(['{"done": true}'])
    await attackModelFor(none.models, run).next(nextCtx())
    expect(none.asked[0]).not.toContain('test accounts for this app')
  })
})

describe('after a repair', () => {
  test('the agent is given what showed the weakness, to send the same once more', async () => {
    const { models, asked } = fakeModels(['{"done": true}'])
    const again = [{ findingId: 'f', title: 'A backup is served', detail: 'Every order can be read.', method: 'GET', host: 'shop.test', path: '/backup.sql', purpose: 'a served backup' }]
    await attackModelFor(models, { ...run, again }).next(nextCtx())
    expect(asked[0]).toContain('1) GET https://shop.test/backup.sql (a served backup) showed: A backup is served. Every order can be read.')
    const usual = fakeModels(['{"done": true}'])
    await attackModelFor(usual.models, run).next(nextCtx())
    expect(usual.asked[0]).not.toContain('after a repair')
  })
})

describe('judge: reading a response', () => {
  test('a finding from JSON, and nothing from a plain answer', async () => {
    const yes = fakeModels(['{"finding": {"checkKind": "injection", "severity": "high", "title": "SQL injection in search", "detail": "the query leaked rows of another org"}}'])
    const finding = await attackModelFor(yes.models, run).judge({ probe: seen('/search').probe, response: response({ status: 200 }), history: [] })
    expect(finding).toMatchObject({ checkKind: 'injection', severity: 'high', title: 'SQL injection in search' })
    const no = fakeModels(['{"finding": null}'])
    expect(await attackModelFor(no.models, run).judge({ probe: seen('/search').probe, response: response(), history: [] })).toBeNull()
  })
  test('what a model answers is made fit to be kept: a check that there is not, a NUL, a path that is too long', async () => {
    const odd = fakeModels(['{"finding": {"checkKind": "xss", "severity": "awful", "title": "A hole\\u0000", "detail": "d\\u0000d"}}'])
    expect(await attackModelFor(odd.models, run).judge({ probe: seen('/search').probe, response: response(), history: [] })).toEqual({ checkKind: 'injection', severity: 'medium', title: 'A hole', detail: 'dd' })
    const long = fakeModels([JSON.stringify({ probe: { method: 'GET', host: 'shop.test', path: 'x'.repeat(5_000), purpose: 'a\0b' } })])
    const { probe } = (await attackModelFor(long.models, run).next(nextCtx()))!
    expect([probe.path.length, probe.path.slice(0, 2), probe.purpose]).toEqual([2_048, '/x', 'ab'])
  })
  test('who judges sees what was sent, what came before and what was shown', async () => {
    const { models, asked } = fakeModels(['{"finding": null}'])
    const adapter = attackModelFor(models, run)
    await adapter.judge({ probe: { ...seen('/login').probe, method: 'POST', body: { username: 'admin', password: 'admin' } }, response: response({ text: '{"role":"admin"}' }), history: [{ ...seen('/a'), found: 'A served backup' }] })
    expect(asked[0]).toContain('POST https://shop.test/login body {"username":"admin","password":"admin"}')
    expect(asked[0]).toContain('Shown before: A served backup')
    expect(adapter.spent().calls).toBe(1)
  })
})

describe('when the model does not answer', () => {
  const refused = (problem: ConstructorParameters<typeof ModelRefused>[0], isPassing: boolean, againAt: Date | null = null) => fakeModels([new ModelRefused(problem, isPassing, 0.002, againAt)]).models
  test('no connection, no money and a model that is gone each have their reason, at the first question and later', async () => {
    for (const [models, reason] of [[fakeModels([], { none: true }).models, 'no_ai_connection'], [refused('credentials', false), 'no_ai_connection'], [refused('budget', false), 'budget_ended'], [refused('balance', false), 'budget_ended'], [refused('model', false), 'model_unavailable']] as const)
      for (const history of [[], [seen('/a')]]) await expect(attackModelFor(models, run).next(nextCtx(history))).rejects.toMatchObject({ name: 'ModelUnavailable', reason })
  })
  test('away for a while is no end: it says when to come back, also while it judges, and what it used counts', async () => {
    const at = new Date('2027-01-04T12:05:00Z')
    const adapter = attackModelFor(refused('busy', true, at), run)
    await expect(adapter.next(nextCtx([seen('/a')]))).rejects.toMatchObject({ name: 'ModelAway', againAt: at })
    await expect(adapter.judge({ probe: seen('/a').probe, response: response(), history: [] })).rejects.toBeInstanceOf(ModelAway)
    expect(adapter.spent()).toMatchObject({ calls: 2, usd: 0.004 })
  })
})
