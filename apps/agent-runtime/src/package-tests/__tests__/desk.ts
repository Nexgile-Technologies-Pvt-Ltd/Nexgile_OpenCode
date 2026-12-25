/** A package that works for one person at a service desk, where each person has an account of their own. */
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { DEV_SERVICELY } from '../../../../../infra/dev/fake-business.ts'

const APPROVED = 'state: approved\nsource: { kind: service, ref: servicely }\nowner: role:desk-lead\nvalid: { from: 2026-01-01, until: null }\n'
const TEXT = '{ type: string, maxLength: 100 }'
const INCIDENTS = '{ type: array, maxItems: 100, items: { type: object, properties: { short_description: { type: string } }, required: [short_description] } }'
const read = (id: string, query: string, input = '{ type: object, properties: {} }') => `id: ${id}
title: Incidents of the service desk
connection: desk
call: { method: GET, path: /api/now/table/incident, query: { sysparm_query: "${query}", sysparm_fields: short_description } }
input: ${input}
output: { type: object, properties: { result: ${INCIDENTS} }, required: [result] }
${APPROVED}`
const workflow = (id: string, title: string, steps: string, more = '') => `id: ${id}
title: ${title}
time_zone: Europe/Berlin
case: { key: "\${input.about}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { about: ${TEXT} }, required: [about] }
steps:
${steps}  - { id: done, title: Done, kind: end, result: done }
${more}deadline: 30d
`
const LOOK = '  - { id: mine, title: Look, kind: read, read: my-incidents }\n'
const SEEN = 'output: { incidents: "${steps.mine.output.result}" }\n'

/** Mia, who has no role at the desk, sees her own. Eddie, an agent of the desk, sees all of them. */
const START = `start: { desk: { incident: [{ short_description: My lamp is dark, caller_id: mia.member }, { short_description: The door is stuck, caller_id: rita.requester }] } }\n`
const caseOf = (id: string, tested: string, account: string | null, expect: string) => `id: ${id}
title: ${id}
workflow: ${tested}
${account === null ? '' : `person: { account: ${account} }\n`}${START}input: { about: lamps }
expect: ${expect}
`
const shows = (about: string, by: string, count: number) => `{ read: incidents-of, with: { about: ${about}, by: ${by} }, expect: "len(\${output.result}) == ${count}" }`

export const DESK_FILES: Readonly<Record<string, string>> = {
  'agent-package.yaml': 'format: nexgile.agents/v1\nname: desk\nversion: "1.0.0"\ntitle: Desk\ndescription: Looks at the incidents of a person.\nowner: role:desk-lead\n',
  'connections.yaml': 'connections:\n  desk: { kind: http, access: person }\n',
  'policies/all.cedar': 'permit (principal is Workflow, action, resource);\npermit (principal is Person, action, resource);\n',
  'ontology/objects/incident.yaml': `id: incident\ntitle: Incident\ndescription: Something that somebody cannot do.\nkey: [about]\nfields:\n  about: { type: string }\n${APPROVED}`,
  'ontology/reads/my-incidents.yaml': read('my-incidents', 'ORDERBYnumber'),
  'ontology/reads/incidents-about.yaml': read('incidents-about', 'short_description=${input.about}', `{ type: object, properties: { about: ${TEXT} }, required: [about] }`),
  'ontology/reads/incidents-of.yaml': read('incidents-of', 'short_description=${input.about}^sys_created_by=${input.by}', `{ type: object, properties: { about: ${TEXT}, by: ${TEXT} }, required: [about, by] }`),
  'ontology/actions/open-incident.yaml': `id: open-incident
title: Open an incident
object: incident
connection: desk
call: { method: POST, path: /api/now/table/incident, body: { short_description: "\${input.about}" } }
input: { type: object, properties: { about: ${TEXT} }, required: [about] }
effect: final
undo: null
key: ["\${input.about}"]
key_sent_as: none
check: { read: incidents-about, with: { about: "\${input.about}" }, expect: "len(\${output.result}) > 0" }
limit: { max: none, reason: The desk counts them itself }
approval: { when: never, reason: Everybody may open one }
${APPROVED}`,
  'workflows/look.yaml': workflow('look', 'Show my incidents', LOOK, SEEN),
  'workflows/later.yaml': workflow('later', 'Show my incidents after some days', `  - { id: rest, title: Rest, kind: wait, for: 3d }\n${LOOK}`, SEEN),
  'workflows/report.yaml': workflow('report', 'Open an incident for me', '  - { id: open, title: Open it, kind: action, action: open-incident, with: { about: "${input.about}" }, on_failure: stop }\n'),
  'tests/mia.yaml': caseOf('mia', 'look', 'mia.member', `{ result: done, output: ["len(\${output.incidents}) == 1"], systems: [${shows('My lamp is dark', 'mia.member', 1)}, ${shows('The door is stuck', 'rita.requester', 0)}] }`),
  'tests/eddie.yaml': caseOf('eddie', 'look', 'eddie.editor', `{ result: done, output: ["len(\${output.incidents}) == 2"], systems: [${shows('The door is stuck', 'rita.requester', 1)}] }`),
  'tests/later.yaml': caseOf('later', 'later', 'mia.member', '{ result: done, output: ["len(${output.incidents}) == 1"] }'),
  'tests/report.yaml': caseOf('report', 'report', 'mia.member', `{ actions: [{ action: open-incident, times: 1 }], systems: [${shows('lamps', 'mia.member', 1)}] }`),
}

export function deskWith(files: Record<string, string | null> = {}): AgentPackage {
  const all = Object.entries({ ...DESK_FILES, ...files }).flatMap(([name, text]) => (text === null ? [] : [[name, new TextEncoder().encode(text)] as const]))
  const opened = readPackage(new Map(all))
  if (!opened.ok) throw new Error(opened.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return opened.package.model
}

/** The settings of its connection, with the systems at `url`. `DESK_CLIENT` is the variable with the secret. */
export const deskSettings = (url: string, { test = `{ worlds: "${url}/_dev/worlds", system: servicely, leaveOut: [tokens] }`, tokenUrl = `${url}/servicely${DEV_SERVICELY.oauth.tokenPath}` } = {}): string =>
  `desk: { kind: http, settings: { url: "${url}/servicely", sign_in: { person: { authorize_url: "${url}/servicely${DEV_SERVICELY.oauth.authorizePath}", token_url: "${tokenUrl}", client_id: ${DEV_SERVICELY.oauth.clientId}, client_in: body } } }, secret: { env: DESK_CLIENT }, test: ${test} }`
