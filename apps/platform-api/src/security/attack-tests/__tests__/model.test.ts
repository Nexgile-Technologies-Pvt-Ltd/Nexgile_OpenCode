/** The attack-test model adapter (SCN-6): it builds a probe from the model's JSON, judges a response, and does the safe thing when the model is missing, refuses, or answers nonsense. A made-up model stands in; no real model is asked. */
import { describe, expect, test } from 'bun:test'
import type { AttackTestCheck } from '@nexgile/platform-client'
import { attackModelFor, ModelUnavailable } from '../model.ts'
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
    expect(step!.costUsd).toBeGreaterThan(0)
  })
  test('reads JSON even inside prose and a code fence', async () => {
    const { models } = fakeModels(['Here is my next move:\n```json\n{"probe": {"method": "POST", "host": "shop.test", "path": "/login", "body": {"u": "x"}, "purpose": "try injection"}}\n```\nthat should do it'])
    const step = await attackModelFor(models, run).next(nextCtx())
    expect(step!.probe.method).toBe('POST')
    expect(step!.probe.body).toEqual({ u: 'x' })
    expect(step!.probe.checkKind).toBe('rights_between_orgs') // not named → the first check
  })
  test('a request that deletes is never made, and no header names another host', async () => {
    const deletes = fakeModels(['{"probe": {"method": "DELETE", "host": "shop.test", "path": "/orders/9", "purpose": "see whether it goes"}}'])
    expect(await attackModelFor(deletes.models, run).next(nextCtx([seen('/a')]))).toBeNull()
    const host = fakeModels(['{"probe": {"method": "GET", "host": "shop.test", "path": "/", "headers": {"Host": "other.example.com", "X-Forwarded-Host": "other.example.com", "Accept": "text/html"}, "purpose": "p"}}'])
    expect((await attackModelFor(host.models, run).next(nextCtx()))!.probe.headers).toEqual({ Accept: 'text/html' })
  })
  test('done or nonsense ends the step with no probe', async () => {
    for (const reply of ['{"done": true}', 'I think we are finished here.', '{"probe": {"method": "GET"}}']) {
      const { models } = fakeModels([reply])
      expect(await attackModelFor(models, run).next(nextCtx([seen('/a')]))).toBeNull()
    }
  })
})

describe('judge: reading a response', () => {
  test('a finding from JSON, and nothing from a plain answer', async () => {
    const yes = fakeModels(['{"finding": {"checkKind": "injection", "severity": "high", "title": "SQL injection in search", "detail": "the query leaked rows of another org"}}'])
    const finding = await attackModelFor(yes.models, run).judge({ probe: seen('/search').probe, response: response({ status: 200 }) })
    expect(finding).toMatchObject({ checkKind: 'injection', severity: 'high', title: 'SQL injection in search' })
    const no = fakeModels(['{"finding": null}'])
    expect(await attackModelFor(no.models, run).judge({ probe: seen('/search').probe, response: response() })).toBeNull()
  })
  test('what a model answers is made fit to be kept: a check that there is not, a NUL, a path that is too long', async () => {
    const odd = fakeModels(['{"finding": {"checkKind": "xss", "severity": "awful", "title": "A hole\\u0000", "detail": "d\\u0000d"}}'])
    expect(await attackModelFor(odd.models, run).judge({ probe: seen('/search').probe, response: response() })).toEqual({ checkKind: 'injection', severity: 'medium', title: 'A hole', detail: 'dd' })
    const long = fakeModels([JSON.stringify({ probe: { method: 'GET', host: 'shop.test', path: 'x'.repeat(5_000), purpose: 'a\0b' } })])
    const { probe } = (await attackModelFor(long.models, run).next(nextCtx()))!
    expect([probe.path.length, probe.path.slice(0, 2), probe.purpose]).toEqual([2_048, '/x', 'ab'])
  })
  test('the cost of judging is carried onto the next step so the limit holds', async () => {
    const { models } = fakeModels(['{"finding": null}', '{"probe": {"method": "GET", "host": "shop.test", "path": "/x", "purpose": "p"}}'])
    const adapter = attackModelFor(models, run)
    await adapter.judge({ probe: seen('/a').probe, response: response() }) // adds ~0.001 pending
    const step = await adapter.next(nextCtx([seen('/a')]))
    expect(step!.costUsd).toBeGreaterThan(0.001) // its own cost plus the judge cost carried over
  })
})

describe('when the model is not there', () => {
  test('no model: the first step says it is unavailable, a later one just ends', async () => {
    const first = fakeModels([], { none: true })
    await expect(attackModelFor(first.models, run).next(nextCtx([]))).rejects.toBeInstanceOf(ModelUnavailable)
    const later = fakeModels([], { none: true })
    expect(await attackModelFor(later.models, run).next(nextCtx([seen('/a')]))).toBeNull()
  })
  test('a refusal on the first step is unavailable; later it just ends; judging a refusal finds nothing', async () => {
    const refusal = () => new ModelRefused('busy', true, 0)
    const first = fakeModels([refusal()])
    await expect(attackModelFor(first.models, run).next(nextCtx([]))).rejects.toBeInstanceOf(ModelUnavailable)
    const later = fakeModels([refusal()])
    expect(await attackModelFor(later.models, run).next(nextCtx([seen('/a')]))).toBeNull()
    const judging = fakeModels([refusal()])
    expect(await attackModelFor(judging.models, run).judge({ probe: seen('/a').probe, response: response() })).toBeNull()
  })
})
