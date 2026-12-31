/**
 * Checks for a program with a model of its own (GRD-6, docs/agents/checks-for-programs.md), as the Console shows them: the request, what comes back, and the same in each
 * language. `sdks/clients/<language>/examples` holds the same as programs that are run against a real Runtime, and `scripts/__tests__/agent-clients.test.ts` compares.
 */
import type { ProgramLibrary } from './index.ts'

export const GUARD_GUIDE = 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/checks-for-programs.md'
export const GUARD_EXAMPLE_WAYS = ['curl', 'python', 'typescript', 'java', 'csharp'] as const satisfies ReadonlyArray<ProgramLibrary | 'curl'>
export type GuardExampleWay = (typeof GUARD_EXAMPLE_WAYS)[number]

/** What a program has looked at, in the order in which it happens in a talk. */
export const GUARD_EXAMPLE_KINDS = ['prompt', 'tool_call', 'tool_answer', 'reply'] as const
export type GuardExampleKind = (typeof GUARD_EXAMPLE_KINDS)[number]

const IBAN = 'AT61 1904 3002 3457 3201'
const SAID = `My name is Kim Schneider, IBAN ${IBAN}. Where is my money?`
const WRITTEN = 'Dear [person 1], your money is on its way.'
const TALK = 'chat-7'

/** The body of the request. Every one of them is of the same talk, so the signs of the first stand for the same in the last. */
export const guardRequest = (kind: GuardExampleKind, policy = 'shop'): Record<string, unknown> => ({
  kind, policies: [policy], talk: TALK,
  ...{
    prompt: { text: SAID },
    tool_call: { tool: { name: 'pay', values: { amount: 4800, to: IBAN } } },
    tool_answer: { tool: { name: 'find_payment', answer: { to: 'Kim Schneider', state: 'sent' } } },
    reply: { text: WRITTEN, restore: true },
  }[kind],
})

/** `area` and `policy` hold small letters, digits and `-`, so they end no text of a program and of no shell. */
export interface GuardExampleOf {
  area?: string
  policy?: string
  /** Of the Runtime, without a `/` at its end. */
  address?: string
}

export function guardExample(way: ProgramLibrary | 'curl', kind: GuardExampleKind, { area = 'finance', policy = 'shop', address = 'https://agents.acme.example' }: GuardExampleOf = {}): string {
  if (way !== 'curl') return EXAMPLES[way](area, policy, kind)
  const { kind: _, policies: __, talk: ___, ...said } = guardRequest(kind, policy)
  const lines = Object.entries(said).map(([name, value]) => `"${name}":${JSON.stringify(value)}`)
  return `curl ${address}/api/v1/areas/${area}/guard \\
  -H "Authorization: Bearer $NEXGILE_ACCESS_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"kind":"${kind}","policies":["${policy}"],"talk":"${TALK}",
       ${lines.join(',\n       ')}}'
`
}

/** What comes back for each of them with a policy that hides names and account numbers and asks a person above 1,000 EUR, without what is empty. */
export function guardAnswer(kind: GuardExampleKind, { name = 'shop', version = 4 }: { name?: string; version?: number } = {}): Record<string, unknown> {
  const map = { map: 'map_01a2…', mapUntil: '2027-01-12T10:12:00.000Z', policies: [`${name}@${version}`] }
  const [person, iban] = [{ what: 'value', kind: 'name', rule: 'hide', severity: 'medium', count: 1 }, { what: 'value', kind: 'iban', rule: 'hide', severity: 'high', count: 1 }]
  return {
    prompt: { result: 'changed', text: 'My name is [person 1 kfzqt], IBAN [iban 1 kfzqt]. Where is my money?', found: [{ ...iban, at: ['/text'] }, { ...person, at: ['/text'] }], ...map },
    tool_call: { result: 'ask_a_person', found: [{ what: 'tool', kind: 'more_than', name, rule: 'ask', severity: 'high', count: 1, at: ['/tool/values/amount'] }], ask: { question: 'More than 1,000 EUR.', ticket: 'ask.ZGV2…', until: map.mapUntil }, ...map },
    tool_answer: { result: 'changed', tool: { name: 'find_payment', answer: { to: '[person 1 kfzqt]', state: 'sent' } }, found: [{ ...person, at: ['/tool/answer/to'] }], ...map },
    reply: { result: 'changed', text: 'Dear Kim Schneider, your money is on its way.', ...map },
  }[kind]
}

/** The program that stands in front of any model with the interface of OpenAI: `sdks/clients/typescript/examples/in-front-of-a-model.mjs`. */
export const GUARD_IN_FRONT = {
  program: 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/sdks/clients/typescript/examples/in-front-of-a-model.mjs',
  listens: 'http://127.0.0.1:8787/v1',
} as const
export const guardInFront = ({ area = 'finance', policy = 'shop', address = 'https://agents.acme.example' }: GuardExampleOf = {}): string => `npm install @nexgile/runtime

MODEL=https://models.acme.example/v1 \\
AREA=${area} POLICIES=${policy} \\
NEXGILE_RUNTIME=${address} \\
NEXGILE_ACCESS_KEY="$NEXGILE_ACCESS_KEY" \\
  node in-front-of-a-model.mjs
`

type Lines = Readonly<Record<GuardExampleKind, string>>
const written = (head: string, lines: Lines) => (area: string, policy: string, kind: GuardExampleKind): string => `${head.replace('@area', area).replace('@policy', policy)}\n${lines[kind]}\n`

const EXAMPLES: Readonly<Record<ProgramLibrary, ReturnType<typeof written>>> = {
  python: written(`from nexgile_runtime import Runtime

guard = Runtime().area("@area").guard("@policy")`, {
    prompt: `asked = guard.prompt(
    "${SAID}",
    talk="${TALK}")
print(asked["result"], asked.get("text"))`,
    tool_call: `call = guard.tool_call("pay",
    {"amount": 4800, "to": "${IBAN}"},
    talk="${TALK}")
print(call["result"], call.get("ask"))`,
    tool_answer: `found = guard.tool_answer("find_payment",
    {"to": "Kim Schneider", "state": "sent"},
    talk="${TALK}")
print(found["result"], found.get("tool"))`,
    reply: `reply = guard.reply(
    "${WRITTEN}",
    talk="${TALK}")
print(reply["result"], reply.get("text"))`,
  }),
  typescript: written(`import { Runtime } from '@nexgile/runtime'

const guard = new Runtime().area('@area').guard(['@policy'])`, {
    prompt: `const asked = await guard.prompt(
  '${SAID}',
  { talk: '${TALK}' })
console.log(asked.result, asked.text)`,
    tool_call: `const call = await guard.toolCall('pay',
  { amount: 4800, to: '${IBAN}' },
  { talk: '${TALK}' })
console.log(call.result, call.ask)`,
    tool_answer: `const found = await guard.toolAnswer('find_payment',
  { to: 'Kim Schneider', state: 'sent' },
  { talk: '${TALK}' })
console.log(found.result, found.tool)`,
    reply: `const reply = await guard.reply(
  '${WRITTEN}',
  { talk: '${TALK}' })
console.log(reply.result, reply.text)`,
  }),
  java: written(`import com.nexgile.runtime.NexgileRuntime;
import java.util.Map;

var guard = new NexgileRuntime().area("@area").guard("@policy");`, {
    prompt: `var asked = guard.prompt(
    "${SAID}",
    Map.of("talk", "${TALK}"));
System.out.println(asked.result() + " " + asked.text());`,
    tool_call: `var call = guard.toolCall("pay",
    Map.of("amount", 4800, "to", "${IBAN}"),
    false, Map.of("talk", "${TALK}"));
System.out.println(call.result() + " " + call.ask());`,
    tool_answer: `var found = guard.toolAnswer("find_payment",
    Map.of("to", "Kim Schneider", "state", "sent"),
    true, Map.of("talk", "${TALK}"));
System.out.println(found.result() + " " + found.tool());`,
    reply: `var reply = guard.reply(
    "${WRITTEN}",
    Map.of("talk", "${TALK}"));
System.out.println(reply.result() + " " + reply.text());`,
  }),
  csharp: written(`using Nexgile.Runtime;

var guard = new NexgileRuntime().Area("@area").Guard(["@policy"]);`, {
    prompt: `var asked = await guard.PromptAsync(
    "${SAID}",
    new() { Talk = "${TALK}" });
Console.WriteLine($"{asked.Result} {asked.Text}");`,
    tool_call: `var call = await guard.ToolCallAsync("pay",
    new { amount = 4800, to = "${IBAN}" },
    more: new() { Talk = "${TALK}" });
Console.WriteLine($"{call.Result} {call.Ask}");`,
    tool_answer: `var found = await guard.ToolAnswerAsync("find_payment",
    new { to = "Kim Schneider", state = "sent" },
    more: new() { Talk = "${TALK}" });
Console.WriteLine($"{found.Result} {found.Tool}");`,
    reply: `var reply = await guard.ReplyAsync(
    "${WRITTEN}",
    new() { Talk = "${TALK}" });
Console.WriteLine($"{reply.Result} {reply.Text}");`,
  }),
}
