/** What the tests of the rules for messages stand on (CTL-13): the organisations of the sets of rules, a checking service and a provider of a model that are only made up. */
import { afterAll, beforeAll, beforeEach } from 'bun:test'
import { createHmac } from 'node:crypto'
import { MeaningsAway } from '@nexgile/agent-runtime/content-checks/alone'
import { type CreateMessageRuleBody, MessageRuleList, MessageRuleMade, type MessageRuleWhat, TriedMessage } from '@nexgile/platform-client'
import type { z } from 'zod'
import { madeUpSubjects } from '../../../../../../infra/dev/made-up-subjects.ts'
import type { Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { dbAuthorizer } from '../../../authz/authorize.ts'
import { A, app as rulesApp, ctx, openRulesWorld, w } from '../../rule-sets/__tests__/rules-world.ts'
import { MESSAGE_RULES_FLAG } from '../switch.ts'

export { A, B, ctx, make as makeSet, w } from '../../rule-sets/__tests__/rules-world.ts'
export let app: WorldApp

/** A checking service of a customer. `answer` says what it does; `asked` is what it got. */
export interface Asked {
  headers: Record<string, string>
  body: { type: string; organization: string; rule: { id: string; name: string }; place: string; person: { id: string; email: string } | null; workspace: string | null; text: string }
  raw: string
}
export const service = { url: '', asked: [] as Asked[], answer: ((): Response | Promise<Response> => Response.json({ answer: 'yes' })) as (asked: Asked) => Response | Promise<Response> }
/** What the model was asked. */
export const provider = { asked: [] as string[], isAway: false }
/** Whether the call is signed with this secret, as a receiver of the Standard Webhooks looks. */
export function isSigned({ headers, raw }: Asked, secret: string): boolean {
  const mac = createHmac('sha256', Buffer.from(secret.slice('whsec_'.length), 'base64')).update(`${headers['webhook-id']}.${headers['webhook-timestamp']}.${raw}`).digest('base64')
  return headers['webhook-signature']!.split(' ').includes(`v1,${mac}`)
}

export async function turnMessages(on: boolean): Promise<void> {
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${MESSAGE_RULES_FLAG}, ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  // The first may be one that read before this change
  await app.deps.flags.refresh()
  await app.deps.flags.refresh()
}

let since = ''
export function openMessagesWorld(): void {
  let servers: Array<ReturnType<typeof Bun.serve>> = []
  openRulesWorld()
  beforeAll(async () => {
    const own = Bun.serve({
      port: 0, hostname: '127.0.0.1',
      async fetch(req) {
        const raw = await req.text()
        const asked: Asked = { headers: Object.fromEntries(req.headers), body: JSON.parse(raw) as Asked['body'], raw }
        service.asked.push(asked)
        return service.answer(asked)
      },
    })
    service.url = `http://127.0.0.1:${own.port}/check`
    const line = (data: unknown) => `data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`
    const model = Bun.serve({
      port: 0, hostname: '127.0.0.1',
      async fetch(req) {
        const { messages } = (await req.json()) as { messages: Array<{ role: string; content: string | Array<{ text?: string }> }> }
        const text = (content: (typeof messages)[number]['content']) => (typeof content === 'string' ? content : content.map((part) => part.text ?? '').join(''))
        const question = text(messages.at(-1)!.content)
        provider.asked.push(question)
        if (provider.isAway) return new Response('{}', { status: 503 })
        const chunk = (over: object) => line({ id: 'one', object: 'chat.completion.chunk', created: 1, model: 'nexgile-fake-subjects', ...over })
        return new Response(
          chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: madeUpSubjects(question) ?? 'no' }, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }) + line('[DONE]'),
          { headers: { 'content-type': 'text/event-stream' } },
        )
      },
    })
    servers = [own, model]
    app = w.app({ config: { directModelFakeUrl: `http://127.0.0.1:${model.port}/v1` }, deps: { runners: rulesApp.deps.runners, authorizer: dbAuthorizer(w.t.db) } })
    await w.t.admin`
      insert into org_ai_connections (id, org_id, slug, name, provider_type, preset_id, models, default_model, model_details, key_ciphertext, key_last4)
      values (${Bun.randomUUIDv7()}, ${A()}, 'own', 'Our key', 'pi', 'deepseek', '["deepseek-v4-flash"]'::jsonb, 'deepseek-v4-flash', '{}'::jsonb, ${Buffer.from('x')}, 'abcd')`
    await turnMessages(true)
  })
  afterAll(() => {
    for (const server of servers) void server.stop(true)
  })
  beforeEach(async () => {
    service.asked = []
    service.answer = () => Response.json({ answer: 'yes' })
    provider.asked = []
    provider.isAway = false
    since = (await w.t.admin<{ now: string }[]>`select clock_timestamp()::text as now`)[0]!.now
    for (const table of ['message_rule_hits', 'org_message_rules', 'org_message_rules_for_all']) await w.t.admin.unsafe(`delete from ${table}`)
  })
}

export const path = (rest = '', orgId = A()) => `/api/v1/orgs/${orgId}/message-rules${rest}`
export const list = async (who: Person = ctx.members.A.admin) => MessageRuleList.parse((await app.call(who, 'GET', path())).body)
type NewRule = Partial<z.input<typeof CreateMessageRuleBody>> & { name: string; what: MessageRuleWhat }
export const create = (rule: NewRule, who: Person = ctx.members.A.admin) => app.call(who, 'POST', path(), { then: rule.what.kind === 'service' ? null : 'hide', ...rule })
export async function make(rule: NewRule, who?: Person): Promise<MessageRuleMade> {
  const answer = await create(rule, who)
  if (answer.status !== 201) throw new Error(`create answered ${answer.status} ${answer.text}`)
  return MessageRuleMade.parse(answer.body)
}
export const change = (rule: { id: string; version: number }, to: Record<string, unknown>, who: Person = ctx.members.A.admin) => app.call(who, 'PATCH', path(`/${rule.id}`), { expectedVersion: rule.version, ...to })
export async function tried(body: { text?: string; file?: { name: string; content: Uint8Array | string }; setId?: string }, who: Person = ctx.members.A.admin): Promise<TriedMessage> {
  const { file, ...rest } = body
  const answer = await app.call(who, 'POST', path('-try'), { ...rest, ...(file && { file: { name: file.name, content: Buffer.from(file.content as Uint8Array).toString('base64') } }) })
  if (answer.status !== 200) throw new Error(`try answered ${answer.status} ${answer.text}`)
  return TriedMessage.parse(answer.body)
}
/** The pieces as one line, a hidden one as `<email 1>`. */
export const shown = (pieces: TriedMessage['text'] | null | undefined): string => (pieces ?? []).map((piece) => (typeof piece === 'string' ? piece : `<${piece.kind} ${piece.number}>`)).join('')
export const events = () => w.t.admin<{ action: string; target_type: string; target_id: string; details: Record<string, unknown> }[]>`
  select action, target_type, target_id, details from audit_events where org_id = ${A()} and action like 'message_rule%' and occurred_at >= ${since}::text::timestamptz order by occurred_at, id`
/** While `work` runs nobody can look for names in these texts, as on a machine with too little memory. */
export async function withoutNames<T>(work: () => Promise<T>, inTexts = /./): Promise<T> {
  const away = () => Promise.reject(new MeaningsAway('too_little_memory'))
  const find = async (texts: readonly string[]) => (texts.some((text) => inTexts.test(text)) ? away() : texts.map(() => []))
  app.deps.meaningFinder = { find, places: away, harms: away, whyNot: async () => 'too_little_memory', close: async () => {} }
  try {
    return await work()
  } finally {
    delete app.deps.meaningFinder
  }
}
export const NAMES: MessageRuleWhat = { kind: 'personal', kinds: ['name'] }
export const EMAIL: MessageRuleWhat = { kind: 'personal', kinds: ['email'] }
export const HERON: MessageRuleWhat = { kind: 'words', words: ['Project Heron'] }
export const ownService = (more: Partial<Extract<MessageRuleWhat, { kind: 'service' }>> = {}): MessageRuleWhat => ({ kind: 'service', url: service.url, seconds: 2, away: 'stop', everywhere: false, ...more })
