/** What every connector has to do, for one that asks an agent: a small one of version 0.3, which keeps no list and opens no line. */
import { describe } from 'bun:test'
import { readCard, skillDigest } from '@nexgile/agent-spec/a2a'
import type { JsonObject, ToolCall } from '../../../contracts/index.ts'
import { type ConnectorRig, connectorTests, type SystemFault } from '../../../testing/connector-tests.ts'
import { createA2aConnector } from '../index.ts'
import { MemoryBook } from './world.ts'

const KEY = 'made-up-key-7Qx2'
const RECORD: JsonObject = { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } }, required: ['id', 'name'] }
const skill = (id: string) => ({ id, name: id, description: `${id} a record`, tags: ['records'] })
const CARD = { protocolVersion: '0.3.0', name: 'Records', description: 'Knows records.', version: '1', capabilities: {}, defaultInputModes: ['application/json'], defaultOutputModes: ['application/json'], skills: [skill('get'), skill('add')] }

async function rig(): Promise<ConnectorRig> {
  const records = new Map([['r-1', 'Ada ✓ 你好']])
  let fault: SystemFault = 'none'
  let calls = 0
  let tasks = 0
  const slow = new Set<() => void>()
  const work = ({ wants, id }: { wants: string; id: string }): { state: string; data?: JsonObject; text?: string } => {
    if (id === '') return { state: 'rejected', text: 'Which record?' }
    if (wants === 'add') {
      if (records.has(id)) return { state: 'rejected', text: `There is a record ${id} already. You sent ${KEY}.` }
      records.set(id, 'New')
    }
    return records.has(id) ? { state: 'completed', data: { id, name: records.get(id)!, internal: 'not for others' } } : { state: 'failed', text: `There is no record ${id}.` }
  }
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const url = new URL(request.url)
      if (url.pathname.endsWith('agent-card.json')) return Response.json({ ...CARD, url: `${url.origin}/a2a`, preferredTransport: 'JSONRPC' })
      if (request.headers.get('x-key') !== KEY) return new Response(null, { status: 401 })
      const { id, method, params } = (await request.json()) as { id: number; method: string; params: { message: { parts: Array<{ data: { wants: string; id: string } }> } } }
      if (method !== 'message/send') return Response.json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } })
      calls++
      const { state, data, text } = work(params.message.parts[0]!.data)
      const now = fault
      if (now === 'slow') await new Promise<void>((resolve) => slow.add(resolve))
      if (now === 'server_error') return new Response('broken', { status: 500 })
      if (now === 'lost_answer') return new Response(new ReadableStream({ start: (stream) => stream.error(new Error('gone')) }), { headers: { 'content-type': 'application/json', 'content-length': '100' } })
      const status = { state, ...(text && { message: { kind: 'message', messageId: 'm', role: 'agent', parts: [{ kind: 'text', text }] } }) }
      return Response.json({ jsonrpc: '2.0', id, result: { kind: 'task', id: `task-${++tasks}`, contextId: 'c', status, ...(data && { artifacts: [{ artifactId: 'a', parts: [{ kind: 'data', data }] }] }) } })
    },
  })
  const url = `http://127.0.0.1:${server.port}/.well-known/agent-card.json`
  const nobody = 'http://127.0.0.1:1/.well-known/agent-card.json'
  const read = readCard({ ...CARD, url: `http://127.0.0.1:${server.port}/a2a` })
  if (!read.ok) throw new Error(read.problem)
  const digests = { get: (await skillDigest(read.card, 'get'))!, add: (await skillDigest(read.card, 'add'))! }
  const connector = createA2aConnector({ talks: new MemoryBook(), connectionOf: async () => ({ settings: { url: fault === 'not_reachable' ? nobody : url, sign_in: { header: 'X-Key' } }, secret: KEY }) })
  let number = 0
  const call = (wants: 'get' | 'add', id: string): ToolCall => ({
    areaId: 'finance', connection: 'records', operation: { skill: wants, digest: digests[wants], data: { wants, id: '${input.id}' }, ...(wants === 'add' && { key_sent_as: 'none' }) }, input: { id }, outputSchema: RECORD, forPerson: null,
    attemptId: wants === 'add' ? `attempt ${++number}` : null, key: null, expectVersion: null, from: { runId: 'run-1', requestKey: `step-${++number}` }, timeoutMs: 5_000,
  })
  return {
    connector,
    read: (id) => call('get', id),
    write: (id) => call('add', id),
    knowsKeys: false,
    findsAnswersOnly: true,
    foreignOperation: { method: 'GET', path: '/records' },
    records: async () => [...records.keys()],
    calls: async () => calls,
    async fault(kind) {
      fault = kind
      for (const go of slow) go()
      slow.clear()
    },
    secret: KEY,
    close: () => server.stop(true),
  }
}

describe('what every connector has to do', () => {
  connectorTests(rig)
})
