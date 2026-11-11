/**
 * MCP elicitation (MCP-07): reading a server's `elicitation/create`, the form's
 * fields and checks, the hooks' answer, and the whole round trip with a real
 * stdio server, through the client and through the session's MCP pool (the
 * path both backends call tools by).
 */

import { describe, expect, test } from 'bun:test'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js'
import { CraftMcpClient } from '../client.ts'
import { McpClientPool } from '../mcp-pool.ts'
import {
  answerElicitation,
  elicitationAnswerFromHooks,
  elicitationContentOf,
  elicitationFieldsOf,
  elicitationRequestOf,
  initialFormValues,
  invalidChoices,
  invalidFieldValue,
  isSecretField,
  type ElicitationAnswer,
  type ElicitationField,
  type ElicitationRequest,
} from '../elicitation.ts'

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'mcp-server-elicit.mjs')

const SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string', title: 'Your name', minLength: 2 },
    subscribe: { type: 'boolean', title: 'Subscribe to updates' },
  },
  required: ['name', 'subscribe'],
}

describe('elicitationRequestOf', () => {
  test('reads a form request and a URL request', () => {
    expect(elicitationRequestOf('srv', { message: 'Hi', requestedSchema: SCHEMA })).toEqual({ server: 'srv', message: 'Hi', mode: 'form', requestedSchema: SCHEMA })
    expect(elicitationRequestOf('srv', { message: 'Sign in', mode: 'url', url: 'https://x.test', elicitationId: 'e1' }))
      .toEqual({ server: 'srv', message: 'Sign in', mode: 'url', url: 'https://x.test', elicitationId: 'e1' })
  })

  test('answers a malformed request with invalid params', () => {
    for (const params of [{}, { message: 'x', mode: 'url' }, { message: 'x', mode: 'other', requestedSchema: {} }, { message: 'x' }, { message: 'x', requestedSchema: { properties: [] } }]) {
      let error: unknown
      try {
        elicitationRequestOf('srv', params)
      } catch (caught) {
        error = caught
      }
      expect(error).toBeInstanceOf(McpError)
      expect((error as McpError).code).toBe(ErrorCode.InvalidParams)
    }
  })
})

describe('the form', () => {
  test('builds a field per property, in order', () => {
    const fields = elicitationFieldsOf({
      properties: {
        name: { type: 'string', title: 'Name', description: 'Full name', default: 'Ada', format: 'email' },
        age: { type: 'integer', minimum: 0, maximum: 150 },
        ok: { type: 'boolean', default: true },
        color: { type: 'string', enum: ['r', 'g'], enumNames: ['Red', 'Green'] },
        size: { type: 'string', oneOf: [{ const: 's', title: 'Small' }, { const: 'l' }] },
        tags: { type: 'array', items: { anyOf: [{ const: 'a', title: 'A' }] }, minItems: 1, default: ['a'] },
        other: { type: 'object' },
      },
      required: ['name', 'age'],
    })
    expect(fields.map(field => [field.name, field.kind, field.required])).toEqual([
      ['name', 'text', true], ['age', 'number', true], ['ok', 'boolean', false], ['color', 'choice', false],
      ['size', 'choice', false], ['tags', 'choices', false], ['other', 'text', false],
    ])
    expect(fields[0]).toMatchObject({ title: 'Name', description: 'Full name', default: 'Ada', format: 'email' })
    expect(fields[1]).toMatchObject({ title: 'age', integer: true, minimum: 0, maximum: 150 })
    expect(fields[3]).toMatchObject({ options: [{ value: 'r', label: 'Red' }, { value: 'g', label: 'Green' }] })
    expect(fields[4]).toMatchObject({ options: [{ value: 's', label: 'Small' }, { value: 'l', label: 'l' }] })
    expect(initialFormValues(fields)).toMatchObject({ name: 'Ada', age: '', ok: true, color: '', tags: ['a'] })
  })

  test('checks values against the schema', () => {
    const text = (extra: object): ElicitationField => ({ kind: 'text', name: 'f', title: 'f', required: false, ...extra })
    const number = (extra: object): ElicitationField => ({ kind: 'number', name: 'n', title: 'n', required: true, integer: false, ...extra })
    expect(invalidFieldValue(text({}), '')).toBeUndefined()
    expect(invalidFieldValue(text({ required: true }), '')).toEqual({ key: 'required' })
    expect(invalidFieldValue(text({ minLength: 3 }), 'ab')).toEqual({ key: 'minLength', values: { count: 3 } })
    expect(invalidFieldValue(text({ maxLength: 2 }), '😀😀')).toBeUndefined()
    expect(invalidFieldValue(text({ format: 'email' }), 'a@b')).toEqual({ key: 'email' })
    expect(invalidFieldValue(text({ format: 'uri' }), 'https://x.test')).toBeUndefined()
    expect(invalidFieldValue(text({ format: 'date' }), '2026-02-30')).toEqual({ key: 'date' })
    expect(invalidFieldValue(text({ format: 'date-time' }), '2026-10-27T14:30:00Z')).toBeUndefined()
    expect(invalidFieldValue(number({}), 'x')).toEqual({ key: 'number' })
    expect(invalidFieldValue(number({ integer: true }), '1.5')).toEqual({ key: 'integer' })
    expect(invalidFieldValue(number({ maximum: 3 }), '4')).toEqual({ key: 'maximum', values: { value: 3 } })
    const choices: Extract<ElicitationField, { kind: 'choices' }> = { kind: 'choices', name: 'c', title: 'c', required: true, options: [], maxItems: 1 }
    expect(invalidChoices(choices, [])).toEqual({ key: 'required' })
    expect(invalidChoices(choices, ['a', 'b'])).toEqual({ key: 'maxItems', values: { count: 1 } })
  })

  test('hides secret fields only', () => {
    for (const name of ['password', 'password2', 'api_key', 'apiKey', 'clientSecret', 'Access token']) expect(isSecretField({ name, title: name })).toBe(true)
    for (const name of ['passport', 'bypass_cache', 'max_tokens', 'name']) expect(isSecretField({ name, title: name })).toBe(false)
  })

  test('turns the values into content, leaving empty optional fields out', () => {
    const fields = elicitationFieldsOf({ ...SCHEMA, properties: { ...SCHEMA.properties, age: { type: 'number' }, note: { type: 'string' } } })
    expect(elicitationContentOf(fields, { name: 'Ada', subscribe: true, age: ' 36 ', note: '' })).toEqual({ content: { name: 'Ada', subscribe: true, age: 36 } })
    expect(elicitationContentOf(fields, { name: 'A', subscribe: undefined, age: '', note: '' }))
      .toEqual({ problems: { name: { key: 'minLength', values: { count: 2 } }, subscribe: { key: 'required' } } })
  })
})

describe('hooks', () => {
  const hook = (id: string, scope: 'global' | 'project', extra: Record<string, unknown>) =>
    ({ hook: { scope, hook: { id } }, extra }) as never
  const outcome = (extras: unknown[], blocked = false) => ({ blocked, blockedBy: blocked ? 'gate' : undefined, extras: extras as never })

  test('a refusal declines; a decline beats a cancel beats an accept', () => {
    expect(elicitationAnswerFromHooks(outcome([], true), 'form').answer).toEqual({ action: 'decline' })
    const read = elicitationAnswerFromHooks(outcome([hook('a', 'global', { action: 'accept', content: { x: 1 } }), hook('c', 'project', { action: 'cancel' })]), 'form')
    expect(read).toMatchObject({ answer: { action: 'cancel' }, by: 'c' })
    expect(elicitationAnswerFromHooks(outcome([hook('c', 'global', { action: 'cancel' }), hook('d', 'project', { action: 'decline' })]), 'form').answer).toEqual({ action: 'decline' })
  })

  test('only a global hook may accept, with content in form mode', () => {
    const project = elicitationAnswerFromHooks(outcome([hook('p', 'project', { action: 'accept', content: { x: 1 } })]), 'form')
    expect(project.answer).toBeUndefined()
    expect(project.notes[0]).toContain('global hooks file')
    expect(elicitationAnswerFromHooks(outcome([hook('g', 'global', { action: 'accept' })]), 'form').answer).toBeUndefined()
    expect(elicitationAnswerFromHooks(outcome([hook('g', 'global', { action: 'accept' })]), 'url').answer).toEqual({ action: 'accept' })
    expect(elicitationAnswerFromHooks(outcome([hook('g', 'global', { action: 'accept', content: { x: 1 } })]), 'form').answer).toEqual({ action: 'accept', content: { x: 1 } })
  })

  const request: ElicitationRequest = { server: 'srv', message: 'Hi', mode: 'form', requestedSchema: SCHEMA }

  test('an Elicitation hook answers without asking; otherwise ElicitationResult may replace the answer', async () => {
    const asked: string[] = []
    const askPerson = async (): Promise<ElicitationAnswer> => { asked.push('ask'); return { action: 'accept', content: { name: 'Ada', subscribe: true } } }
    const byHook = await answerElicitation(request, {
      signal: new AbortController().signal,
      askPerson,
      runHooks: async event => (event === 'Elicitation' ? { answer: { action: 'decline' }, notes: [] } : { notes: [] }),
    })
    expect(byHook).toEqual({ action: 'decline' })
    expect(asked).toEqual([])

    const events: string[] = []
    const replaced = await answerElicitation(request, {
      signal: new AbortController().signal,
      askPerson,
      runHooks: async (event, fields) => {
        events.push(event)
        if (event === 'ElicitationResult') {
          expect(fields.elicitationResult).toMatchObject({ server: 'srv', action: 'accept', content: { name: 'Ada', subscribe: true } })
          return { answer: { action: 'cancel' }, notes: [] }
        }
        return { notes: [] }
      },
    })
    expect(events).toEqual(['Elicitation', 'ElicitationResult'])
    // A cancel keeps what the user entered
    expect(replaced).toEqual({ action: 'cancel', content: { name: 'Ada', subscribe: true } })
  })

  test('cancels when nobody can be asked or the request was withdrawn', async () => {
    expect(await answerElicitation(request, { signal: new AbortController().signal })).toEqual({ action: 'cancel' })
    const aborted = new AbortController()
    aborted.abort()
    expect(await answerElicitation(request, { signal: aborted.signal, askPerson: async () => ({ action: 'accept' }) })).toEqual({ action: 'cancel' })
  })
})

describe('a real stdio server', () => {
  const resultOf = (raw: unknown) => JSON.parse((raw as { content: Array<{ text: string }> }).content[0]!.text)

  test('the client declares elicitation only when it can answer', async () => {
    const plain = new CraftMcpClient({ transport: 'stdio', command: 'node', args: [FIXTURE] })
    const asking = new CraftMcpClient({ transport: 'stdio', command: 'node', args: [FIXTURE] }, { onElicitation: async () => ({ action: 'cancel' }) })
    try {
      expect(resultOf(await plain.callTool('capabilities', {}))).toEqual({})
      expect(resultOf(await asking.callTool('capabilities', {}))).toEqual({ elicitation: { form: {}, url: {} } })
      // A client that cannot answer is never asked
      expect(resultOf(await plain.callTool('ask', {})).error).toBeDefined()
    } finally {
      await plain.close()
      await asking.close()
    }
  }, 20_000)

  test('Accept returns the values, Decline returns decline, through the session pool', async () => {
    const asked: ElicitationRequest[] = []
    let next: ElicitationAnswer = { action: 'accept', content: { name: 'Ada', subscribe: true } }
    const pool = new McpClientPool()
    pool.onElicitation = async (request) => {
      asked.push(request)
      return next
    }
    try {
      await pool.connect('elicit', { type: 'stdio', command: 'node', args: [FIXTURE] })
      const accepted = JSON.parse((await pool.callTool('mcp__elicit__ask', {})).content)
      expect(accepted).toEqual({ result: { action: 'accept', content: { name: 'Ada', subscribe: true } } })
      expect(asked[0]).toMatchObject({ server: 'elicit', message: 'Who is subscribing?', mode: 'form', requestedSchema: SCHEMA })

      next = { action: 'decline' }
      expect(JSON.parse((await pool.callTool('mcp__elicit__ask', {})).content)).toEqual({ result: { action: 'decline' } })
    } finally {
      await pool.disconnectAll()
    }
  }, 20_000)

  test('a call keeps its timeout, except while the server waits on the user', async () => {
    const client = new CraftMcpClient({ transport: 'stdio', command: 'node', args: [FIXTURE] }, {
      onElicitation: () => new Promise(resolve => setTimeout(() => resolve({ action: 'accept', content: { name: 'Ada', subscribe: false } }), 1_200)),
    })
    try {
      let error: unknown
      try {
        await client.callTool('sleep', { ms: 1_500 }, { timeoutMs: 400 })
      } catch (caught) {
        error = caught
      }
      expect((error as McpError).code).toBe(ErrorCode.RequestTimeout)
      // The user took longer than the timeout to answer: the call still succeeds
      expect(resultOf(await client.callTool('ask', {}, { timeoutMs: 400 }))).toEqual({ result: { action: 'accept', content: { name: 'Ada', subscribe: false } } })
    } finally {
      await client.close()
    }
  }, 20_000)

  test('a withdrawn request aborts the handler', async () => {
    let aborted = false
    const client = new CraftMcpClient({ transport: 'stdio', command: 'node', args: [FIXTURE] }, {
      onElicitation: (_request, signal) => new Promise(resolve => {
        signal.addEventListener('abort', () => { aborted = true; resolve({ action: 'cancel' }) })
      }),
    })
    try {
      expect(resultOf(await client.callTool('ask_withdrawn', { ms: 200 }))).toEqual({ withdrawn: true })
      await new Promise(resolve => setTimeout(resolve, 100))
      expect(aborted).toBe(true)
    } finally {
      await client.close()
    }
  }, 20_000)
})
