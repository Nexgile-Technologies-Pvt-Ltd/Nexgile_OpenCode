/**
 * BRN-1: the calls a real model made in one answer of a nightly skill run (`specs/support/run-calls.ts`). A long answer
 * spans many requests and the runner compacts the conversation, so the last request no longer holds the first calls.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import type { RecordedRequest } from '../../../../electron/e2e/support/fake-llm-server.ts'
import { bareToolName, callsOfAnswer, type ResponseCalls } from '../../specs/support/run-calls.ts'

const request = (...messages: unknown[]): RecordedRequest => ({ method: 'POST', url: '/v1/chat/completions', headers: {}, body: { messages } })
const call = (id: string | undefined, name: string, args: unknown = {}) => ({ ...(id ? { id } : {}), type: 'function', function: { name: `mcp__specs-chat-1a2b__${name}`, arguments: typeof args === 'string' ? args : JSON.stringify(args) } })
const made = (...calls: unknown[]) => ({ role: 'assistant', content: '', tool_calls: calls })
const result = (id: string, content: unknown) => ({ role: 'tool', tool_call_id: id, content })
const user = (content: string) => ({ role: 'user', content })
const SYSTEM = { role: 'system', content: 'You are the Specs agent.' }

const noResponse: ResponseCalls = { responseToolCalls: () => [] }
const responding = (last: RecordedRequest, calls: Array<{ name: string; arguments: unknown }>): ResponseCalls => ({ responseToolCalls: (r) => (r === last ? calls : []) })
const names = (requests: RecordedRequest[], proxy: ResponseCalls = noResponse) => callsOfAnswer(requests, proxy).map((c) => c.name)

describe('callsOfAnswer', () => {
  test('nothing without a request', () => {
    expect(callsOfAnswer([], noResponse)).toEqual([])
  })

  test('the calls after the last message of the person: the earlier ones are the history of the chat', () => {
    const r = request(
      SYSTEM,
      user('Reverse engineer this repository.'),
      made(call('a1', 'propose_document', { type: 'feature', title: 'Old' })),
      result('a1', 'Proposed.'),
      user('Continue.'),
      made(call('b1', 'get_workflow_state')),
      result('b1', '{"step":"features"}'),
    )
    expect(names([r])).toEqual(['get_workflow_state'])
  })

  test('a compacted answer: the first calls are in the earlier requests only, each counted once by its id', () => {
    const first = request(SYSTEM, user('Go.'), made(call('c1', 'list_files')), result('c1', 'src/a.ts'))
    const second = request(SYSTEM, user('Go.'), made(call('c1', 'list_files')), result('c1', 'src/a.ts'), made(call('c2', 'read_file', { path: 'src/a.ts' })), result('c2', 'export {}'))
    // the runner replaced the history by a summary, which it sends as the last message of the person
    const compacted = request(SYSTEM, user('Summary of the work so far: listed and read src/a.ts.'), made(call('c3', 'propose_document', { type: 'feature' })), result('c3', 'Proposed Billing.'))
    const calls = callsOfAnswer([first, second, compacted], noResponse)
    expect(calls.map((c) => c.name)).toEqual(['list_files', 'read_file', 'propose_document'])
    expect(calls.map((c) => c.accepted)).toEqual([true, true, true])
    expect(calls[1]?.arguments).toEqual({ path: 'src/a.ts' })
  })

  test('a result read in a later request counts for a call made in an earlier one', () => {
    const first = request(SYSTEM, user('Go.'), made(call('d1', 'propose_document', { type: 'feature' })))
    const compacted = request(SYSTEM, user('Summary.'), result('d1', 'Error: forbidden: you cannot propose here'))
    const [only] = callsOfAnswer([first, compacted], noResponse)
    expect(only).toMatchObject({ name: 'propose_document', accepted: false, code: 'forbidden' })
  })

  test('a call without an id is taken from the last request only, since a request repeats the ones before it', () => {
    const first = request(SYSTEM, user('Go.'), made(call(undefined, 'list_files')))
    const last = request(SYSTEM, user('Go.'), made(call(undefined, 'list_files')), made(call(undefined, 'read_file')))
    expect(names([first, last])).toEqual(['list_files', 'read_file'])
    expect(names([first])).toEqual(['list_files'])
  })

  test('the calls that ended the answer, from the last response, with no result yet', () => {
    const first = request(SYSTEM, user('Go.'), made(call('e1', 'list_files')), result('e1', 'x'))
    const last = request(SYSTEM, user('Go.'), made(call('e1', 'list_files')), result('e1', 'x'))
    const calls = callsOfAnswer([first, last], responding(last, [{ name: 'mcp__specs-chat-1a2b__ask_questions', arguments: { questions: [] } }, { name: 'propose_document', arguments: 'not an object' }]))
    expect(calls.map((c) => [c.name, c.accepted])).toEqual([
      ['list_files', true],
      ['ask_questions', null],
      ['propose_document', null],
    ])
    expect(calls[2]?.arguments).toEqual({})
  })

  test('refusals, invalid calls, arguments that are not JSON, and a finding an open thread already makes', () => {
    const r = request(
      user('Go.'),
      made(call('f1', 'propose_document'), call('f2', 'ask_questions'), call('f3', 'note', 'not json'), call('f4', 'comment_on_document', { text: 'x' }), call('f5', 'get_document')),
      result('f1', [{ type: 'text', text: 'not_found: no such document' }]),
      result('f2', 'MCP error -32602: Input validation error: questions is required'),
      result('f3', 'Saved.'),
      result('f4', 'Nothing written: an open thread already says this.'),
    )
    const calls = callsOfAnswer([r], noResponse)
    expect(calls.map(({ name, accepted, code }) => ({ name, accepted, code }))).toEqual([
      { name: 'propose_document', accepted: false, code: 'not_found' },
      { name: 'ask_questions', accepted: false, code: 'invalid_input' },
      { name: 'note', accepted: true, code: null },
      { name: 'comment_on_document', accepted: true, code: null },
      { name: 'get_document', accepted: null, code: null },
    ])
    expect(calls[2]?.arguments).toEqual({ text: 'not json' })
    expect(calls[3]?.existing).toBe(true)
    expect(calls.filter((c) => c.existing)).toHaveLength(1)
  })

  test('what is written down already is known by the words of each tool, and only by its own', () => {
    const said = {
      comment_on_document: 'Nothing written: an open thread already says this.',
      propose_open_point: 'OP-3 is about the same passages, and nothing was added. It waits for a person to accept or dismiss it: name it by its key.',
      report_difference: 'Difference 1 was known and waits for a person. Nothing new was written down; do not report it again.',
    }
    const answers = [...Object.entries(said), ['report_difference', 'Difference 12 was known, and the code is right. Nothing new was written down.'], ['report_difference', 'Difference 1 was known and is open again; a person decides which side is right.'], ['report_difference', 'Difference 2 is written down.'], ['comment_on_document', said.report_difference], ['toString', 'Difference 1 was known']] as Array<[string, string]>
    const r = request(user('Go.'), made(...answers.map(([name], i) => call(`k${i}`, name))), ...answers.map(([, text], i) => result(`k${i}`, text)))
    expect(callsOfAnswer([r], noResponse).map((c) => c.existing ?? false)).toEqual([true, true, true, true, false, false, false, false])
  })

  // a real run's oddity that was there already counted as a second point: only one of the five sentences was known here
  test('each sentence that the server says of a point that is there already is known, and a point that was added is none', () => {
    const tool = readFileSync(new URL('../../../../platform-api/src/mcp/tools/propose-open-point.ts', import.meta.url), 'utf8')
    const kinds = [...tool.matchAll(/'((?:is about|asks) the same [a-z ]+)'/g)].map((m) => `OP-3 ${m[1]}, and nothing was added. It is open.`)
    const ofSentence = [...tool.matchAll(/`\$\{key\} (asks about the same [^.`]+\.)/g)].map((m) => `OP-12 ${m[1]} Read it with list_open_points.`)
    expect([kinds.length, ofSentence.length, tool.split('nothing was added').length - 1]).toEqual([4, 1, 2])
    const added = [...tool.matchAll(/`Proposed as \$\{key\}: ([^`$]+)/g)].map((m) => `Proposed as OP-4: ${m[1]}`)
    expect(added).toHaveLength(4)
    const existing = (texts: string[]) => callsOfAnswer([request(user('Go.'), made(...texts.map((_, i) => call(`p${i}`, 'propose_open_point'))), ...texts.map((text, i) => result(`p${i}`, text)))], noResponse).map((c) => c.existing ?? false)
    expect(existing([...kinds, ...ofSentence])).toEqual([true, true, true, true, true])
    expect(existing([...added, 'invalid_input: OP-3 is not open.', 'OP-3 is decided.'])).toEqual([false, false, false, false, false, false])
  })

  test('a request with no messages, or messages that are not a list, adds nothing', () => {
    const odd: RecordedRequest = { method: 'POST', url: '/v1/chat/completions', headers: {}, body: { messages: 'none' } }
    const empty: RecordedRequest = { method: 'POST', url: '/v1/chat/completions', headers: {}, body: undefined }
    const r = request(user('Go.'), made(call('g1', 'list_files')), result('g1', 'x'))
    expect(names([odd, r, empty])).toEqual(['list_files'])
  })
})

describe('bareToolName', () => {
  test("the runner's MCP prefix goes; a bare name stays", () => {
    expect(bareToolName('mcp__specs-chat-1a2b__ask_questions')).toBe('ask_questions')
    expect(bareToolName('propose_document')).toBe('propose_document')
  })
})
