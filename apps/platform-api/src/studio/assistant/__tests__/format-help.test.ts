import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { STUDIO_FORMAT_PARTS as FORMAT_PARTS } from '@nexgile/platform-client'
import { FORMAT_PAGES, formatHelp, formatPartsAbout } from '../format-help.ts'

const root = join(import.meta.dir, '../../../../../..')

test('every part of the guide is there, short enough to be read, without links and marks', () => {
  for (const part of FORMAT_PARTS) {
    const text = formatHelp(part)
    expect([part, text.length > 1_000 && text.length < 15_000, /\]\([^)]*\.md|\]\(#|<!--/.test(text)]).toEqual([part, true, false])
    expect(formatPartsAbout({ hasScripts: true, hasComputers: true, hasFiles: true, hasOthers: true, hasGroups: true, hasTables: true, hasJudges: true, hasBases: true, hasContentRules: true, hasProtect: true, hasThings: true }).filter((about) => about.startsWith(`${part}: `))).toHaveLength(1)
  }
})

test('the examples in it are whole, with their references', () => {
  const example = /```yaml\n([\s\S]*?)\n```/.exec(formatHelp('workflows'))![1]!
  expect(parse(example)).toMatchObject({ id: 'refund', case: { key: '${input.invoiceId}' } })
  expect(formatHelp('connections')).toContain('principal == Workflow::"refund"')
  expect(formatHelp('steps')).toContain('| Field | Needed |')
})

test('what an agent may write into files stands with the step that writes one, and the agent has only the name of the field', () => {
  const [agents, templates] = [formatHelp('agents'), formatHelp('templates')]
  for (const field of ['kinds', 'templates', 'language']) expect([field, templates.includes(`| \`write_files.${field}\` |`), agents.includes(`| \`write_files.${field}\` |`)]).toEqual([field, true, false])
  expect(agents).toContain('| `write_files` |')
  // and so does what people see who talk with an agent, and a call over SOAP
  const [chats, calls, xml] = [formatHelp('chats'), formatHelp('calls'), formatHelp('xml')]
  for (const field of ['knows', 'history.model', 'public.tools', 'public.texts.en.greeting']) expect([field, chats.includes(`| \`chat.${field}\` |`), agents.includes(`| \`chat.${field}\` |`)]).toEqual([field, true, false])
  expect(agents).toContain('| `chat` |')
  expect([xml.includes('| `soap.body` |'), calls.includes('| `soap.body` |'), calls.includes('| `soap` |')]).toEqual([true, false, true])
  expect(templates).toStartWith('**`kind: write-file`**\n')
})

test('a step with code stands apart: its fields, its file and what it can use, and none of it with the other kinds', () => {
  const [steps, scripts] = [formatHelp('steps'), formatHelp('scripts')]
  expect(scripts).toStartWith('**`kind: script`**\n')
  for (const words of ['| `limits.memory_mb` |', 'def run(input):', 'script: days-late', '| `Decimal("1200.50")` |', '`code_memory`', 'pandas']) expect([words, scripts.includes(words), steps.includes(words)]).toEqual([words, true, false])
  expect(scripts).not.toContain('kind: code')
  const kinds = (text: string) => [...text.matchAll(/^\*\*`kind: ([\w-]+)`\*\*$/gm)].map(([, kind]) => kind)
  expect(kinds(steps).slice(kinds(steps).indexOf('wait'), kinds(steps).indexOf('wait') + 3)).toEqual(['wait', 'code', 'workflow'])
  expect(kinds(formatHelp('data'))).toEqual(['data', 'remember'])
  expect(kinds(formatHelp('templates'))).toEqual(['write-file'])
  const all = formatPartsAbout({ hasScripts: true, hasComputers: true, hasFiles: true, hasOthers: true, hasGroups: true, hasTables: true, hasJudges: true, hasBases: true, hasContentRules: true, hasProtect: true, hasThings: true })
  expect(formatPartsAbout({ hasComputers: true, hasFiles: true, hasOthers: true, hasGroups: true, hasTables: true, hasJudges: true, hasBases: true, hasContentRules: true, hasProtect: true, hasThings: true })).toEqual(all.filter((about) => !about.startsWith('scripts: ')))
  expect(formatPartsAbout({ hasScripts: true, hasComputers: true, hasOthers: true, hasGroups: true, hasTables: true, hasJudges: true, hasBases: true, hasContentRules: true, hasProtect: true, hasThings: true })).toEqual(all.filter((about) => !about.startsWith('templates: ')))
  expect(formatPartsAbout({ hasScripts: true, hasComputers: true, hasFiles: true, hasGroups: true, hasTables: true, hasJudges: true, hasBases: true, hasContentRules: true, hasProtect: true, hasThings: true })).toEqual(all.filter((about) => !about.startsWith('others: ')))
  expect(formatPartsAbout({ hasScripts: true, hasComputers: true, hasFiles: true, hasOthers: true, hasTables: true, hasJudges: true, hasBases: true, hasContentRules: true, hasProtect: true, hasThings: true })).toEqual(all.filter((about) => !about.startsWith('groups: ')))
  expect(formatPartsAbout({ hasScripts: true, hasComputers: true, hasFiles: true, hasOthers: true, hasGroups: true, hasJudges: true, hasBases: true, hasContentRules: true, hasProtect: true, hasThings: true })).toEqual(all.filter((about) => !/^(questions|numbers|examples): /.test(about)))
  expect(formatPartsAbout({ hasScripts: true, hasComputers: true, hasFiles: true, hasOthers: true, hasGroups: true, hasTables: true, hasBases: true, hasContentRules: true, hasProtect: true, hasThings: true })).toEqual(all.filter((about) => !/^(judges|talks): /.test(about)))
})

test('how a flow or an agent of another project is used stands apart, and its fields are not with the other steps and agents', () => {
  const [others, steps, agents] = (['others', 'steps', 'agents'] as const).map(formatHelp) as [string, string, string]
  for (const words of ['open_to: [new-offer]', 'release: ^3.2', '| `~3.2` |', 'changes: true', 'gave: { onAccount: false }']) expect([words, others.includes(words)]).toEqual([words, true])
  for (const field of ['package', 'release', 'expects', 'expects.input', 'team.helpers[].package', 'team.helpers[].expects.output', 'open_to']) expect([field, steps.includes(`| \`${field}\` |`), agents.includes(`| \`${field}\` |`)]).toEqual([field, false, false])
  // what looks like it stays
  for (const field of ['team.helpers[].agent', 'team.helpers[].hands_over']) expect(agents).toContain(`| \`${field}\` |`)
  expect(formatHelp('chats')).toContain('| `chat.open_to` |')
  expect(steps).toContain('**`kind: workflow`**')
  expect(steps).toContain('| `workflow` |')
})

test('a step that keeps a document in a knowledge base stands apart, with what the base has to allow, and only where Studio offers it', () => {
  const [steps, keeping] = [formatHelp('steps'), formatHelp('keeping')]
  for (const words of ['**`kind: keep-in-knowledge`**', '| `take_out` |', 'key: ticket-${input.number}', 'Packages whose workflows bring documents', '| With `look: true` |']) expect([words, keeping.includes(words), steps.includes(words)]).toEqual([words, true, false])
  // how to make a base, and how it is searched, is nothing for a package
  for (const words of ['curl', 'DELETE']) expect(keeping).not.toContain(words)
  const all = formatPartsAbout({ hasScripts: true, hasComputers: true, hasFiles: true, hasOthers: true, hasGroups: true, hasTables: true, hasJudges: true, hasBases: true, hasContentRules: true, hasProtect: true, hasThings: true })
  expect(formatPartsAbout({ hasScripts: true, hasComputers: true, hasFiles: true, hasOthers: true, hasGroups: true, hasTables: true, hasJudges: true, hasContentRules: true, hasProtect: true, hasThings: true })).toEqual(all.filter((about) => !about.startsWith('keeping: ')))
})

test('a step that encrypts and signs stands apart, with who reads what was decrypted, and only where Studio offers it (STP-1)', () => {
  const [steps, protect] = [formatHelp('steps'), formatHelp('protect')]
  expect(protect).toStartWith('**`kind: protect`**\n')
  for (const words of ['| `agents_may_read` |', '| `openpgp` | all four |', 'signed_by: provider-pgp', '`[opened 1 kfzqt]`', 'at: file, do: encrypt', 'SIGNATURE_NOT_ASKED']) expect([words, protect.includes(words), steps.includes(words)]).toEqual([words, true, false])
  // how an administrator gives a key, and how a partner writes a program, is nothing for a package
  for (const words of ['+ New secret', 'pip install', 'Renew it']) expect(protect).not.toContain(words)
  const all = { hasScripts: true, hasComputers: true, hasFiles: true, hasOthers: true, hasGroups: true, hasTables: true, hasJudges: true, hasBases: true, hasContentRules: true }
  expect(formatPartsAbout(all)).toEqual(formatPartsAbout({ ...all, hasProtect: true }).filter((about) => !about.startsWith('protect: ')))
})

test('a question to a person stands apart, and each field of its email once for both languages (STP-3)', () => {
  const [steps, asking, approvals] = (['steps', 'asking', 'approvals'] as const).map(formatHelp) as [string, string, string]
  expect(asking).toStartWith('**`kind: ask`**\n')
  for (const words of ['**`kind: ask`**', '| `outside.people` |', '| `mail.texts.en.subject` |', '### The form of a question', '**`kind: choice`**']) expect([words, asking.includes(words), steps.includes(words)]).toEqual([words, true, false])
  for (const text of [asking, approvals]) {
    expect(text).toMatch(/^\| `(approval\.)?mail\.texts\.de` .* In German, with the same fields as in English\. \|$/m)
    expect(text).toMatch(/texts\.en\.text` /)
    expect(text).not.toContain('texts.de.')
  }
})

test('how much newer documents count more, and on which day they have to hold, stands with the documents and not with the calls', () => {
  const [documents, calls] = [formatHelp('documents'), formatHelp('calls')]
  for (const field of ['age.counts', 'age.field', 'holds_on']) expect([field, documents.includes(`| \`${field}\` |`), calls.includes(`| \`${field}\` |`)]).toEqual([field, true, false])
  expect(calls).toContain('| `age` |')
})

test('an action and its approval are two parts, and the action names only the field', () => {
  const [actions, approvals] = [formatHelp('actions'), formatHelp('approvals')]
  for (const field of ['stand_in', 'never_by', 'in_parts.same', 'as_before.for', 'outside.enough']) expect([field, approvals.includes(`| \`${field}\` |`), actions.includes(`| \`${field}\` |`)]).toEqual([field, true, false])
  for (const field of ['key_sent_as', 'changed_since.then', 'limit']) expect([field, actions.includes(`| \`${field}\` |`), approvals.includes(`| \`${field}\` |`)]).toEqual([field, true, false])
  expect(actions).toContain('| `approval` |')
})

test('what the texts of a package may hold stands apart, and the head names only the field (GRD-5)', () => {
  const [basics, content] = [formatHelp('basics'), formatHelp('content')]
  for (const field of ['data', 'own', 'topics', 'harm', 'orders_wait', 'only_topics', 'only_topics.topics[].examples', 'only_topics.away', 'sense', 'sense.least', 'severity.then.high', 'judged.own[].against', 'judged.most.usd']) expect([field, content.includes(`| \`content_rules.${field}\` |`), basics.includes(`| \`content_rules.${field}\` |`)]).toEqual([field, true, false])
  expect(basics).toContain('| `content_rules` |')
  expect(content).toStartWith('The fields below `content_rules` of the head:\n\n| Field |')
  const all = formatPartsAbout({ hasBases: true, hasContentRules: true, hasProtect: true, hasThings: true })
  expect(formatPartsAbout({ hasBases: true, hasProtect: true, hasThings: true })).toEqual(all.filter((about) => !about.startsWith('content: ')))
})

test('how groups of people are compared stands apart, and the part about tests names only the field', () => {
  const [groups, tests] = [formatHelp('groups'), formatHelp('tests')]
  for (const field of ['person', 'compare', 'cases', 'output', 'most_difference']) expect([field, groups.includes(`| \`expect.alike.${field}\` |`), tests.includes(`| \`expect.alike.${field}\` |`)]).toEqual([field, true, false])
  expect(tests).toContain('| `expect.alike` |')
  expect(groups).toContain('id: part-of-town')
})

test('the steps with a score stand apart, with what a score means', () => {
  const [steps, scores] = [formatHelp('steps'), formatHelp('scores')]
  for (const words of ['**`kind: classify`**', '**`kind: rank`**', '**`kind: improve`**', '| `good_from` |', '| `set_right.cases` |', 'What comes first?']) expect([words, scores.includes(words), steps.includes(words)]).toEqual([words, true, false])
})

test('a step that plans its own work stands apart, with its limits and an example', () => {
  const [steps, plans] = [formatHelp('steps'), formatHelp('plans')]
  for (const words of ['**`kind: plan`**', '| `goal` |', '| `worker.max_model_calls` |', '| `approval.to` |', '  rounds: 3', '## What a plan can never do']) expect([words, plans.includes(words), steps.includes(words)]).toEqual([words, true, false])
  expect(plans.length).toBeLessThan(12_000)
})

test('a step on a computer stands apart, with its fields, its sign-in and its pages in a test, and only where Studio offers it', () => {
  const [steps, computers] = [formatHelp('steps'), formatHelp('computers')]
  for (const words of ['**`kind: computer`**', '| `browser.sign_in` |', '| `ask.stand_in` |', '    sign_in: vault', 'A yes is for one page as it was', '      sends: buy', '## Sign in']) expect([words, computers.includes(words), steps.includes(words)]).toEqual([words, true, false])
  // how somebody installs it, and how it is made, is nothing for a package
  for (const words of ['processors', 'agent-browser:dev']) expect(computers).not.toContain(words)
  expect(computers.length).toBeLessThan(14_000)
  const all = formatPartsAbout({ hasScripts: true, hasComputers: true, hasFiles: true, hasOthers: true, hasGroups: true, hasTables: true, hasJudges: true, hasBases: true, hasContentRules: true, hasProtect: true, hasThings: true })
  expect(formatPartsAbout({ hasScripts: true, hasFiles: true, hasOthers: true, hasGroups: true, hasTables: true, hasJudges: true, hasBases: true, hasContentRules: true, hasProtect: true, hasThings: true })).toEqual(all.filter((about) => !/^(computers|workbenches): /.test(about)))
})

test('a step on a workbench stands apart, with its fields, its tools and its files in a test, and an agent has only the name of the field', () => {
  const [steps, agents, workbenches] = (['steps', 'agents', 'workbenches'] as const).map(formatHelp) as [string, string, string]
  for (const words of ['**`kind: workbench`**', '| `workbench.network.packages.pypi` |', '| `workbench.ask.stand_in` |', '    keep: 14d', '| `ask_for_package` |', 'prices/north.csv', 'It has no screen.']) expect([words, workbenches.includes(words), steps.includes(words), agents.includes(words)]).toEqual([words, true, false, false])
  expect(agents).toContain('| `workbench` |')
  // how the area turns it on, how it is installed and how it is made is nothing for a package
  for (const words of ['NPM_PASSWORD', 'agent-workbench-python', 'programs: true', 'gVisor']) expect([words, workbenches.includes(words)]).toEqual([words, false])
  const example = /```yaml\n([\s\S]*?)\n```/.exec(workbenches)![1]!
  expect(parse(example)).toMatchObject([{ kind: 'workbench', agent: 'data-clerk', workbench: { image: 'python' } }])
})

test('a system that speaks XML or SOAP has a part of its own, with an example of each and the rule of a list with one entry', () => {
  const xml = formatHelp('xml')
  for (const words of ['<Text>${input.text}</Text>', 'key_sent_as: { field: MessageID }', '`type: array`, also when there is only one', 'decimal_sign: ","', 'Windows-1252']) expect([words, xml.includes(words)]).toEqual([words, true])
  const calls = [...xml.matchAll(/```yaml\n([\s\S]*?)```/g)].map(([, example]) => (parse(example!) as { call: object }).call)
  expect(calls.map((call) => ['xml', 'soap', 'answer'].filter((field) => field in call))).toEqual([['xml'], ['soap'], ['answer']])
})

test('a thing in several systems has a part of its own, with the rule of a key and the words of the company, only where the company map is offered', () => {
  const things = formatHelp('things')
  for (const words of ['in:\n  # C-004711 becomes 4711', 'leading: crm', '| `in.<name>.match` |', '| `zeros` |', 'They are done in the order of this table', 'stands_for: { thing: customer }', '| `across` |', '| `things` |', 'The things that a question can be about, such as [customer]', 'Only for a connection of the kind "knowledge": the things of the business map', '| `about` |']) expect([words, things.includes(words)]).toEqual([words, true])
  expect(['| `across` |', '| `things` |', 'Only beside "things"'].filter((field) => formatHelp('calls').includes(field))).toEqual([])
  expect(formatPartsAbout({ hasThings: true }).filter((about) => !formatPartsAbout({}).includes(about)).map((about) => about.split(':')[0])).toEqual(['things', 'matches'])
  expect(['from: { object: caller', '| `compare` |', '| `sure` |'].filter((words) => !formatHelp('matches').includes(words))).toEqual([])
})

// a model writes no notes
test('no section of the format is left out, but those that are not for a model', () => {
  const all = FORMAT_PARTS.map(formatHelp).join('\n')
  const page = readFileSync(join(root, 'docs/agents/package-format.md'), 'utf8')
  const headings = page.replaceAll(/^```[\s\S]*?^```/gm, '').match(/^###? .+$/gm)!
  expect(headings.filter((heading) => !all.includes(`${heading}\n`))).toEqual(['## Your first package', '## Notes', '## From a package to a release', '## Editors', '## For the developers of this repository: changing the format'])
})

test('the image of the service has the pages', () => {
  const dockerfile = readFileSync(join(root, 'infra/Dockerfile.api'), 'utf8')
  const ignored = readFileSync(join(root, '.dockerignore'), 'utf8').split('\n')
  const copied = /^COPY ((?:docs\/agents\/\S+\.md )+)docs\/agents\/$/m.exec(dockerfile)![1]!.trim().split(' ')
  // a page that is not in it breaks the answer that reads it
  expect(copied.sort()).toEqual(FORMAT_PAGES.map((page) => `docs/agents/${page}.md`).sort())
  for (const page of copied) expect(ignored.indexOf(`!/${page}`)).toBeGreaterThan(ignored.indexOf('/docs/'))
})
