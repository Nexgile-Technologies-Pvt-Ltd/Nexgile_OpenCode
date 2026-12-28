/** Calls of the made-up agent of another company for the tests (BAS-3, #1982), over both bindings of A2A. */
import { randomUUID } from 'node:crypto'
import { DEV_SIGN_IN, FREIGHT_HOST, SIGN_IN_HOST, type FakeApps } from '../../fake-apps.ts'
import { ask, basic, form, type Got } from './help.ts'

export const VERSION = { 'a2a-version': '1.0' }

/** What came over a line, without the envelope of JSON-RPC. */
export const eventsOf = (got: Got): any[] => got.text.split('\n\n').filter(block => block !== '').map((block) => {
  const event = JSON.parse(block.replace(/^data: /, ''))
  return 'jsonrpc' in event ? event.result : event
})
/** `TASK_STATE_WORKING`, or the name of the artifact, of each event. */
export const course = (events: any[]): string[] => events.map(e => e.task?.status.state ?? e.statusUpdate?.status.state ?? (e.artifactUpdate ? `artifact ${e.artifactUpdate.artifact.name ?? '+'}` : 'message'))
export const message = (text: string, more: Record<string, unknown> = {}) => ({ messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text }], ...more })

export function freightOf(apps: () => FakeApps) {
  const address = (path: string) => `${apps().at(FREIGHT_HOST)}${path}`
  const token = async (scope = 'agents.ask'): Promise<string> => (await ask(`${apps().at(SIGN_IN_HOST)}/token`, 'POST', form({ grant_type: 'client_credentials', scope }), basic(DEV_SIGN_IN.confidential.clientId, DEV_SIGN_IN.confidential.clientSecret))).body.access_token
  const signedIn = async () => ({ authorization: `Bearer ${await token()}` })
  /** A method over JSON-RPC, signed in, in version 1.0. */
  const rpc = async (method: string, params: unknown, headers: Record<string, string> = {}): Promise<Got> => ask(address('/a2a/v1'), 'POST', { jsonrpc: '2.0', id: 'x', method, params }, { ...VERSION, ...(await signedIn()), ...headers })
  const rest = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Got> => ask(address(`/a2a/rest${path}`), method, body, { ...VERSION, ...(body === undefined ? {} : { 'content-type': 'application/a2a+json' }), ...(await signedIn()), ...headers })
  /** A message; the answer is the task, or what the agent said without one. */
  const say = async (text: string, more: Record<string, unknown> = {}, configuration?: Record<string, unknown>): Promise<any> => {
    const { body } = await rpc('SendMessage', { message: message(text, more), ...(configuration ? { configuration } : {}) })
    if (body.error) throw new Error(`refused: ${JSON.stringify(body.error)}`)
    return body.result.task ?? body.result.message
  }
  return { address, token, signedIn, rpc, rest, say, card: async () => (await ask(address('/.well-known/agent-card.json'))).body, state: () => apps().state('a2a').agent, get: async (id: string) => (await rpc('GetTask', { id })).body.result }
}
/** The number and the reason of a refusal, over either binding. */
export function no(got: Got): unknown[] {
  const { error } = got.body
  if (!error) return [got.status, 'no error']
  const details: any[] = error.data ?? error.details ?? []
  const reason = details.find(d => d.reason)?.reason ?? details.find(d => d.fieldViolations)?.fieldViolations.map((v: any) => v.field).join(', ') ?? null
  return [got.body.jsonrpc ? error.code : got.status, reason]
}
