/**
 * SPC-16 step 6a: one `Idempotency-Key` per submission. A double click sends one request; sending the same values
 * again after a failure reuses the key (so the server makes one project); changed values or a success start a new one.
 */
import { describe, expect, test } from 'bun:test'
import { Submitter } from '../submission'

function setUp(answers: Array<'ok' | 'fail'>) {
  const sent: Array<{ body: unknown; key: string }> = []
  let n = 0
  const submitter = new Submitter<{ name: string }, string>(async (body, key) => {
    sent.push({ body, key })
    await Promise.resolve()
    if (answers.shift() === 'fail') throw new Error('dropped')
    return `done:${body.name}`
  }, () => `key-${++n}`)
  return { submitter, sent }
}

describe('Submitter', () => {
  test('a double click sends one request', async () => {
    const { submitter, sent } = setUp(['ok'])
    const [a, b] = await Promise.all([submitter.submit({ name: 'x' }), submitter.submit({ name: 'x' })])
    expect(a).toEqual({ kind: 'done', value: 'done:x' })
    expect(b).toEqual({ kind: 'busy' })
    expect(sent).toHaveLength(1)
  })

  test('a retry of the same values after a failure uses the same key', async () => {
    const { submitter, sent } = setUp(['fail', 'fail', 'ok'])
    expect((await submitter.submit({ name: 'x' })).kind).toBe('failed')
    expect((await submitter.submit({ name: 'x' })).kind).toBe('failed')
    expect(await submitter.submit({ name: 'x' })).toEqual({ kind: 'done', value: 'done:x' })
    expect(sent.map(s => s.key)).toEqual(['key-1', 'key-1', 'key-1'])
  })

  test('changed values get a new key, and so does the next submission after a success', async () => {
    const { submitter, sent } = setUp(['fail', 'ok', 'ok'])
    await submitter.submit({ name: 'x' })
    await submitter.submit({ name: 'y' })
    await submitter.submit({ name: 'y' })
    expect(sent.map(s => s.key)).toEqual(['key-1', 'key-2', 'key-3'])
  })

  test('busy is true only while a request runs', async () => {
    const { submitter } = setUp(['ok'])
    expect(submitter.busy).toBe(false)
    const running = submitter.submit({ name: 'x' })
    expect(submitter.busy).toBe(true)
    await running
    expect(submitter.busy).toBe(false)
  })
})
