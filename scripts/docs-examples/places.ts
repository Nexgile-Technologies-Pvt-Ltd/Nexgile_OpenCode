/** All places where an example of a guide can stand. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROUTES as PLATFORM_ROUTES } from '@nexgile/platform-client'
import Ajv from 'ajv'
import { schemas as schemasOfBoxes } from '../../apps/agent-runtime/src/boxes-settings.ts'
import { ErrorBody, RpcErrorBody } from '../../apps/agent-runtime/src/http/openapi.ts'
import { ROUTES as RUNTIME_ROUTES } from '../../apps/agent-runtime/src/routes/index.ts'
import { schemas } from '../../apps/agent-runtime/src/settings.ts'
import { AppDescriptionSchema } from '../../packages/agent-connectors/src/schema/index.ts'
import { PLACE_SCHEMAS } from '../../packages/agent-runtime/src/outside-places/settings.ts'
import { OrganizationRulesSchema } from '../../packages/agent-spec/src/content-rules/rules.ts'
import { parseExpression } from '../../packages/agent-spec/src/expr/index.ts'
import { PACKAGE_PARTS } from '../../packages/agent-spec/src/schema/index.ts'
import { RoundOrderSchema } from '../../packages/agent-spec/src/simulate/round.ts'
import { MatchEntrySchema } from '../../packages/data-across/src/match/entry.ts'
import { type Fit, Places, textsIn } from './fits.ts'
import { ROOT } from './pages.ts'

// each variable that a file of settings names is there, and long enough for what it is for
const everyVariable = new Proxy<Record<string, string>>({}, { get: () => 'x'.repeat(40), has: () => true })

/** What a person writes as YAML: the files of a package, the settings of a Runtime, and the description of a connected system. */
export const written = new Places()
  .addGroups('the settings of the Runtime', schemas({ folder: import.meta.dir, env: everyVariable }))
  .addGroups('boxes.yaml', schemasOfBoxes({ folder: import.meta.dir, env: everyVariable }))
  .add('app.yaml', AppDescriptionSchema)
  .add('matches', MatchEntrySchema)
for (const [part, { schema }] of Object.entries(PACKAGE_PARTS)) written.add(part, schema)

const jsonOf = (answer: (typeof RUNTIME_ROUTES)[number]['answer']): unknown[] => (answer === null ? [] : 'own' in answer ? Object.values(answer.json ?? {}) : [answer])

/** What goes as JSON: the requests and answers of the Runtime and of Studio, and what stands in a file of its own. */
export const sent = new Places().add('an error', ErrorBody).add('an error of JSON-RPC', RpcErrorBody).add('the rules of the organization', OrganizationRulesSchema).add('a round', RoundOrderSchema)
for (const [name, schema] of Object.entries(PLACE_SCHEMAS)) sent.add(`outsidePlaces.${name}`, schema)
for (const { id, body, answer } of RUNTIME_ROUTES) {
  sent.add(`${id} takes`, body)
  for (const one of jsonOf(answer)) sent.add(`${id} gives`, one)
}
for (const [id, route] of Object.entries(PLATFORM_ROUTES)) {
  const { body, response } = route as { body?: unknown; response?: unknown }
  if (body && typeof body === 'object' && '_zod' in body) sent.add(`${id} takes`, body)
  if (response && typeof response === 'object' && '_zod' in response) sent.add(`${id} gives`, response)
}

/** The values of the chart, `my-values.yaml`. Null: they fit. */
const chart = new Ajv({ allErrors: true, unknownFormats: 'ignore' }).compile(JSON.parse(readFileSync(join(ROOT, 'infra/agent-runtime/chart/values.schema.json'), 'utf8')))
export const wrongInChart = (value: unknown): string | null => (chart(value) ? null : (chart.errors ?? []).map(({ dataPath, message }) => `${dataPath} ${message}`).join(' | '))

/** What the request of a system can name, beside the fields of its input (docs/agents/ready-connections.md, "What a request can name"). */
const OF_A_SYSTEM = /^\$\{(?:settings\.\w+|run\.(?:key|uuid|attempt|since|until))\}$/

/** The `${…}` in it that nobody can read: a name that no run has, or a mistake in the writing. In a list and in a table there are names of their own. */
export const unreadableIn = (value: unknown, { where }: Pick<Fit, 'where'>): string[] => textsIn(value).flatMap((text) => [...text.matchAll(/(?<!\$)\$\{(?:'[^']*'|"[^"]*"|[^}'"])*\}/g)]).flatMap(([one]) => {
  if (where.startsWith('app.yaml') && OF_A_SYSTEM.test(one)) return []
  const reads = [{}, { inRows: true }, { ofTables: true }].map((how) => parseExpression(one, how))
  return reads.some(({ ok }) => ok) ? [] : [`${one}: ${reads.flatMap((read) => (read.ok ? [] : [read.problem.message]))[0]}`]
})
