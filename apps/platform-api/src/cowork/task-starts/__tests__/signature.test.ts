import { createHmac } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { OF_BODY, signatureProblem } from '../signature.ts'

const SECRET = 'a-made-up-secret'
const NOW = Date.UTC(2026, 11, 30, 12)
const at = NOW / 1000
const BODY = '{"title":"Zürich ✓"}'
const body = new TextEncoder().encode(BODY)
const hex = (text: string, secret: string | Buffer = SECRET, algorithm = 'sha256') => createHmac(algorithm, secret).update(text).digest('hex')
const base64 = (text: string, secret: string | Buffer = SECRET) => createHmac('sha256', secret).update(text).digest('base64')
const problem = (headers: Record<string, string>, secret = SECRET, bytes = body) => signatureProblem(secret, new Headers(headers), bytes, NOW)

describe('signatures of messages', () => {
  test('each header that a tool sends over the body, in each way of writing it', () => {
    for (const name of OF_BODY) {
      for (const value of [`sha256=${hex(BODY)}`, hex(BODY), hex(BODY).toUpperCase(), base64(BODY), `v1=${hex(BODY)}`]) expect([name, value, problem({ [name]: value })]).toEqual([name, value, null])
      expect(problem({ [name]: `sha256=${hex(`${BODY} `)}` })).toBe('signature_wrong')
    }
  })
  test('one right one of several is enough', () => {
    expect(problem({ 'x-pagerduty-signature': `v1=${hex(BODY, 'the old one')},v1=${hex(BODY)}` })).toBeNull()
  })
  test('none, an empty one and one of another kind', () => {
    expect(problem({})).toBe('signature_missing')
    expect(problem({ 'x-hub-signature-256': '' })).not.toBeNull()
    expect(problem({ 'x-hub-signature': `sha1=${hex(BODY, SECRET, 'sha1')}` })).toBe('signature_wrong')
    expect(problem({ 'x-hub-signature-256': 'sha256=not-a-digest' })).toBe('signature_wrong')
    expect(problem({ authorization: `Bearer ${SECRET}` })).toBe('signature_missing')
  })
  test('one letter of the body or of the secret changed', () => {
    const headers = { 'x-hub-signature-256': `sha256=${hex(BODY)}` }
    expect(problem(headers, SECRET, new TextEncoder().encode(BODY.replace('title', 'Title')))).toBe('signature_wrong')
    expect(problem(headers, `${SECRET}!`)).toBe('signature_wrong')
  })

  const key = Buffer.from('0123456789abcdef0123456789abcdef')
  const whsec = `whsec_${key.toString('base64')}`
  const standard = (seconds: number, id = 'msg_1', secret: Buffer = key) => ({ 'webhook-id': id, 'webhook-timestamp': String(seconds), 'webhook-signature': `v1,${base64(`${id}.${seconds}.${BODY}`, secret)}` })
  test('Standard Webhooks: right, five minutes old, older, with another id', () => {
    expect(problem(standard(at), whsec)).toBeNull()
    expect(problem(standard(at - 299), whsec)).toBeNull()
    expect(problem(standard(at - 301), whsec)).toBe('signature_old')
    expect(problem(standard(at + 301), whsec)).toBe('signature_old')
    expect(problem({ ...standard(at), 'webhook-id': 'msg_2' }, whsec)).toBe('signature_wrong')
    expect(problem({ ...standard(at), 'webhook-timestamp': 'soon' }, whsec)).not.toBeNull()
    const { 'webhook-id': id, 'webhook-timestamp': time, 'webhook-signature': sign } = standard(at)
    expect(problem({ 'svix-id': id, 'svix-timestamp': time, 'svix-signature': sign }, whsec)).toBeNull()
  })
  test('Stripe: over its time and the body', () => {
    const sign = (t: number) => `t=${t},v1=${hex(`${t}.${BODY}`)},v0=abc`
    expect(problem({ 'stripe-signature': sign(at) })).toBeNull()
    expect(problem({ 'stripe-signature': sign(at - 301) })).toBe('signature_old')
    expect(problem({ 'stripe-signature': `t=${at},v1=${hex(`${at - 1}.${BODY}`)}` })).toBe('signature_wrong')
  })
  test('Grafana: with and without a time', () => {
    expect(problem({ 'x-grafana-alerting-signature': hex(BODY) })).toBeNull()
    expect(problem({ 'x-grafana-alerting-signature': hex(`${at}:${BODY}`), 'x-grafana-alerting-timestamp': String(at) })).toBeNull()
    expect(problem({ 'x-grafana-alerting-signature': hex(`${at - 400}:${BODY}`), 'x-grafana-alerting-timestamp': String(at - 400) })).toBe('signature_old')
    expect(problem({ 'x-grafana-alerting-signature': hex('other') })).toBe('signature_wrong')
  })
  test('an empty message can be signed', () => {
    expect(problem({ 'x-hub-signature-256': `sha256=${hex('')}` }, SECRET, new Uint8Array())).toBeNull()
  })
})
