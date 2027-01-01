/**
 * Whoever reads a guide copies its examples. So each one in docs/agents has to be one that works (END-5, #2215): a piece of a package or of the settings has only fields that
 * are there, with values that they take, and each `${…}` in it can be read; a command, its options and the files that it names are there; what goes as JSON fits a request
 * or an answer of the API; and what a program imports is there. A guide shows the lines that it is about, so what only is missing is no mistake.
 *
 * An example of another program, and one that is shortened in the middle, stands in a list below, with the words by which it is found and what it is.
 */
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROUTES } from '@nexgile/platform-client'
import { parseAllDocuments } from 'yaml'
import { ROUTES as RUNTIME_ROUTES } from '../../apps/agent-runtime/src/routes/index.ts'
import { DEV_FILE, readDevFile } from '../../packages/adk/src/cli/dev/settings.ts'
import { callsOf } from '../docs-examples/calls.ts'
import { wrongCommands } from '../docs-examples/commands.ts'
import { saidOf } from '../docs-examples/fits.ts'
import { wrongImports } from '../docs-examples/imports.ts'
import { examplesIn, type Example } from '../docs-examples/pages.ts'
import { sent, unreadableIn, written, wrongInChart } from '../docs-examples/places.ts'

// every schema of the Runtime and of Studio is made first
setDefaultTimeout(60_000)

interface Other {
  page: string
  /** Words that stand in this example of the page and in no other. */
  has: string
  is: string
  /** What is wrong with it there, where somebody can say it. */
  wrong?(value: unknown, text: string): string | null
}
const other = (page: string, has: string, is: string, wrong?: Other['wrong']): Other => ({ page, has, is, ...(wrong && { wrong }) })

/** The fields of one piece that stand in different places, each looked at by itself. */
const apart: Other['wrong'] = (value) => Object.entries(value as object).map(([field, one]) => written.fitOf({ [field]: one })).filter(({ wrong }) => wrong.length > 0).map(saidOf)[0] ?? null
/** The file beside a package with which `nexgile-agents dev` and `test` begin. */
const ofTheMachine: Other['wrong'] = (_, text) => {
  const folder = mkdtempSync(join(tmpdir(), 'docs-examples-'))
  try {
    writeFileSync(join(folder, DEV_FILE), text)
    return readDevFile(folder, undefined, { cwd: folder } as Parameters<typeof readDevFile>[2]).findings[0]?.message ?? null
  } finally {
    rmSync(folder, { recursive: true })
  }
}

const OTHER_YAML: Other[] = [
  other('build-server.md', 'branches: [main]', 'a workflow of GitHub'),
  other('build-server.md', 'resource_group:', 'a job of GitLab'),
  other('build-server.md', 'pool:', 'a pipeline of Azure DevOps'),
  other('command-line.md', 'permissions:', 'a workflow of GitHub'),
  other('computer.md', 'computers:\n  enabled: true', 'the values of the chart', wrongInChart),
  other('dev.md', 'server-filesystem', DEV_FILE, ofTheMachine),
  other('dev.md', 'testWorkers:', DEV_FILE, ofTheMachine),
  other('dev.md', 'TICKETS_TOKEN', DEV_FILE, ofTheMachine),
  other('grpc.md', 'readinessProbe:', 'a container of Kubernetes'),
  other('install.md', 'extraAuthorities:', 'the values of the chart', wrongInChart),
  other('install.md', 'className: openshift-default', 'the values of the chart', wrongInChart),
  other('install.md', 'cidr: 172.20.0.10/32', 'the values of the chart', wrongInChart),
  other('install.md', 'nginx.org/proxy-read-timeout: 100s\n  host', 'the values of the chart', wrongInChart),
  other('install.md', 'className: alb', 'the values of the chart', wrongInChart),
  other('install.md', 'kubernetes.io/ingress.class: gce', 'the values of the chart', wrongInChart),
  other('install.md', 'kind: ProxySettingsPolicy', 'rules of NGINX Gateway Fabric'),
  other('install.md', 'kind: HealthCheckPolicy', 'rules of Google for a gateway'),
  other('install.md', 'kind: BackendConfig', 'a rule of Google for an Ingress'),
  other('map-checks.md', 'read/list-invoices:', 'what "check-map" asks with'),
  other('outside-answers.md', '# and so on', 'shortened: two of eight people stand there, and three have to say yes'),
  other('ready-connections.md', 'the-id-of-your-program', 'settings of a connection, and its secret beside them', apart),
  other('ready-connections.md', 'github-key', 'settings of a connection, and its secret beside them', apart),
  other('ready-connections.md', 'soap: { docs:', 'a line of the system, and one of an action of it', apart),
  other('ready-connections.md', 'asks_first: [{ because: many', 'the same line in three ways'),
  other('reshape-data.md', 'holidays:', 'the input of a workflow, which the examples of the page use'),
  other('sealed-box.md', 'keySecret:', 'the values of the chart', wrongInChart),
  other('tests.md', 'testWorkers:', DEV_FILE, ofTheMachine),
  other('web.md', 'targets:', 'the values of the chart', wrongInChart),
  other('work-systems.md', 'github-key', 'settings of a connection, and its secret beside them', apart),
  other('work-systems.md', 'LINEAR_CLIENT_SECRET', 'settings of a connection, and its secret beside them', apart),
  other('workbench.md', 'workbenches:\n  enabled: true', 'the values of the chart', wrongInChart),
]

const OTHER_JSON: Other[] = [
  other('alerts.md', '"alert.open"', 'a call of the Runtime to a program'),
  other('changes.md', '"step.deadline"', 'what "nexgile-agents diff --json" prints (packages/agent-spec/src/changes/__tests__/page.test.ts)'),
  other('checks-for-programs.md', '"Shop chat"', 'the setting guards.<name>'),
  other('command-line.md', '"nexgile": { "entry"', 'a package.json'),
  other('company-checks.md', '"check": "export-control"', 'a question of the Runtime to a server of the company (packages/agent-spec/src/company-checks)'),
  other('company-checks.md', '"Blue Heron"', 'the answer of this server'),
  other('databases.md', 'dynamodb:ListTables', 'a policy of AWS'),
  other('files.md', 'A-17-note.pdf', 'the body of an event'),
  other('files.md', '"pagesLeaveTheNetwork"', 'the setting pageServices.<service>'),
  other('usage.md', '"usage.report"', 'a call of the Runtime to a program'),
]

const found = (others: readonly Other[], { page, text }: Example): Other | undefined => others.find((one) => one.page === page && text.includes(one.has))
const stale = (others: readonly Other[], examples: readonly Example[]): string[] =>
  others.filter((one) => examples.filter((example) => found([one], example)).length !== 1).map(({ page, has }) => `${page}: not exactly one example has "${has}"`)

/** Lines of dots stand for what is left out, and "[ … ]" for a list. */
const whole = (text: string): string => text.replaceAll(/^\s*(?:\.\.\.|…)$/gm, '').replaceAll(/,\s*(?:\.\.\.|…)\s*(?=[\]}])/g, '').replaceAll(/\[\s*…\s*\]/g, '"…"')

describe('the examples of the guides', () => {
  test('a piece of a package, of the settings or of a system has only what there is, and everything in it can be read', () => {
    const examples = examplesIn('ya?ml')
    expect(examples.length).toBeGreaterThan(450)
    const wrong = examples.flatMap((example) => {
      const elsewhere = found(OTHER_YAML, example)
      // a file has its name above it, and several can stand in one example, or two ways to write the same
      return whole(example.text).split(/^(?=# (?:or\b|\S+\.yaml))/m).flatMap((piece) => parseAllDocuments(piece).flatMap((document) => {
        const say = (why: string) => `${example.at} ${why}`
        if (elsewhere && !elsewhere.wrong) return []
        if (document.errors.length > 0) return [say(document.errors[0]!.message.split('\n')[0]!)]
        const value: unknown = document.toJS()
        if (value === null) return []
        if (elsewhere) return [elsewhere.wrong!(value, piece) ?? []].flat().map(say)
        const fit = written.fitOf(value)
        return [...(fit.wrong.length > 0 ? [say(saidOf(fit))] : []), ...unreadableIn(value, fit).map(say)]
      }))
    })
    expect(wrong).toEqual([])
    expect(stale(OTHER_YAML, examples)).toEqual([])
  })

  test('a command can be typed: its program, its options and its files are there', () => {
    const examples = examplesIn('sh', 'bash')
    expect(examples.length).toBeGreaterThan(250)
    expect(examples.flatMap((example) => wrongCommands(example).map((why) => `${example.at} ${why}`))).toEqual([])
  })

  test('what goes as JSON fits a request or an answer', () => {
    const examples = examplesIn('json')
    expect(examples.length).toBeGreaterThan(40)
    const wrong = examples.filter((example) => !found(OTHER_JSON, example)).flatMap(({ at, text }) => {
      const fit = sent.fitOf(JSON.parse(whole(text)))
      return fit.wrong.length > 0 ? [`${at} ${saidOf(fit)}`] : []
    })
    expect(wrong).toEqual([])
    expect(stale(OTHER_JSON, examples)).toEqual([])
  })

  test('a call with curl goes to a route, and brings what the route takes', () => {
    const calls = examplesIn('sh', 'bash').flatMap(callsOf)
    expect(calls.length).toBeGreaterThan(20)
    expect(calls.flatMap(({ at, wrong }) => wrong.map((why) => `${at} ${why}`))).toEqual([])
  })

  test('a program imports what is there', async () => {
    const wrong = await Promise.all(examplesIn('ts', 'tsx').map(async (example) => (await wrongImports(example)).map((why) => `${example.at} ${why}`)))
    expect(wrong.flat()).toEqual([])
  })
})
