/**
 * Writes what the programs read from the descriptions in `apps`:
 *
 *   bun run catalogue                 # writes them
 *   bun scripts/catalogue.ts --check  # exit 1 when one is old
 *   bun scripts/catalogue.ts --again todoist   # also takes a changed form of a version that nobody uses yet
 *
 * A release names the version of an action that it was tested with. So `apps/versions.json` keeps the digest of the form of each version, and
 * a form that has changed is refused: it needs a new version, and the old one goes into `older`.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { shownExamples } from '../src/catalogue/example.ts'
import { type AppSummary, doesOf, summaryOf, systemOf } from '../src/catalogue/summary.ts'
import { AppDescriptionSchema, type ActionDescription, type AppDescription, type Examples, rightsOf, type StartDescription } from '../src/schema/index.ts'
import { guideOf, listOfSystems } from './guide.ts'
import { appIds, APPS, readApp, readExamples } from './read.ts'

const FILES = join(import.meta.dir, '..', 'src', 'catalogue', 'files')
const HEAD = '// Written by `bun run catalogue` in packages/agent-connectors from the files in apps. Change those.\n'

const sorted = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(sorted) : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, one]) => [name, sorted(one)])) : value
/** Lists show the systems in this order, so that people find one by its name. */
const byName = (a: AppSummary, b: AppSummary): number => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)
const digestOf = (value: unknown): string => createHash('sha256').update(JSON.stringify(sorted(value))).digest('hex').slice(0, 16)

/**
 * Without the words for people: a better title is no other action. Whether people who do not know each other would see each other's address is a look of ours
 * at what an agent wants, and the action does the same as before, so the releases that are at work get it too.
 */
function formOf(one: ActionDescription | StartDescription): string {
  const bare = (value: unknown): unknown => (Array.isArray(value) ? value.map(bare) : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).filter(([name, inside]) => !((name === 'title' || name === 'description') && typeof inside === 'string')).map(([name, inside]) => [name, bare(inside)])) : value)
  const { input, output } = one
  const asks = 'changes' in one ? (one.asks_first ?? []).filter(({ because }) => because !== 'strangers') : []
  return digestOf({ input: bare(input), output: bare(output), rights: rightsOf(one), ...(one.right_with && { right_with: one.right_with }), ...('changes' in one ? { changes: one.changes, undo: one.undo ?? null, repeat: one.repeat ?? null, ...(asks.length > 0 && { asks_first: asks }) } : { id: one.ask.id }) })
}

export function versionsOf(app: AppDescription): Record<string, string> {
  const all: Array<[string, ActionDescription | StartDescription]> = [
    ...Object.entries(app.actions).map(([id, one]): [string, ActionDescription] => [`${app.id}/${id}@${one.version}`, one]),
    ...Object.entries(app.older ?? {}).flatMap(([id, olds]) => olds.map((one): [string, ActionDescription] => [`${app.id}/${id}@${one.version}`, one])),
    ...Object.entries(app.starts ?? {}).map(([id, one]): [string, StartDescription] => [`${app.id}/start:${id}@${one.version}`, one]),
    ...Object.entries(app.older_starts ?? {}).flatMap(([id, olds]) => olds.map((one): [string, StartDescription] => [`${app.id}/start:${id}@${one.version}`, one])),
  ]
  return Object.fromEntries(all.map(([name, one]) => [name, formOf(one)]))
}

/** What is wrong with the forms of today beside those of before. */
export function versionProblems(before: Readonly<Record<string, string>>, now: Readonly<Record<string, string>>): string[] {
  return Object.entries(before).flatMap(([name, digest]) => {
    if (!Object.hasOwn(now, name)) return [`${name} is gone. A release may name it: keep it in ${name.includes('/start:') ? '"older_starts"' : '"older"'}.`]
    return now[name] === digest ? [] : [`${name} has another input, output or meaning than before. Give it the next version, and move the old one into ${name.includes('/start:') ? '"older_starts"' : '"older"'}.`]
  })
}

export function modulesOf(apps: readonly AppDescription[], examplesOf: (id: string) => Examples = readExamples): Map<string, string> {
  const literal = (value: unknown) => JSON.stringify(value)
  return new Map([
    ...apps.map((app): [string, string] => [`${app.id}.ts`, `${HEAD}import type { AppDescription } from '../../schema/index.ts'\n\nexport default JSON.parse(${JSON.stringify(literal(app))}) as AppDescription\n`]),
    ...apps.map(({ id }): [string, string] => [`${id}.examples.ts`, `${HEAD}import type { ShownExamples } from '../example.ts'\n\nexport default JSON.parse(${JSON.stringify(literal(shownExamples(examplesOf(id))))}) as ShownExamples\n`]),
    ['summaries.ts', `${HEAD}import type { AppSummary } from '../summary.ts'\n\nexport default JSON.parse(${JSON.stringify(literal(apps.map(summaryOf).toSorted(byName)))}) as AppSummary[]\n`],
    ['systems.ts', `${HEAD}import type { SystemSummary } from '../summary.ts'\n\nexport default JSON.parse(${JSON.stringify(literal(apps.map(summaryOf).toSorted(byName).map(systemOf)))}) as SystemSummary[]\n`],
    ['does.ts', `${HEAD}import type { SystemDoes } from '../summary.ts'\n\nexport default JSON.parse(${JSON.stringify(literal(Object.fromEntries(apps.map((app) => [app.id, doesOf(summaryOf(app))]))))}) as Readonly<Record<string, SystemDoes>>\n`],
    ['index.ts', `${HEAD}import type { AppDescription } from '../../schema/index.ts'\nimport type { ShownExamples } from '../example.ts'\n\nexport const APP_FILES: Readonly<Record<string, () => Promise<{ default: AppDescription }>>> = {\n${apps.map(({ id }) => `  ${JSON.stringify(id)}: () => import('./${id}.ts'),\n`).join('')}}\n\nexport const EXAMPLE_FILES: Readonly<Record<string, () => Promise<{ default: ShownExamples }>>> = {\n${apps.map(({ id }) => `  ${JSON.stringify(id)}: () => import('./${id}.examples.ts'),\n`).join('')}}\n`],
    ['all.ts', `${HEAD}import type { AppDescription } from '../../schema/index.ts'\n${apps.map(({ id }, index) => `import app${index} from './${id}.ts'\n`).join('')}\nexport default { ${apps.map(({ id }, index) => `${JSON.stringify(id)}: app${index}`).join(', ')} } as Readonly<Record<string, AppDescription>>\n`],
  ])
}

export const schemaFile = (): string => `${JSON.stringify(z.toJSONSchema(AppDescriptionSchema, { io: 'input', unrepresentable: 'any', reused: 'ref' }))}\n`

if (import.meta.main) {
  const isCheck = process.argv.includes('--check')
  const again = process.argv.includes('--again') ? process.argv[process.argv.indexOf('--again') + 1] : undefined
  const apps = appIds().map((id) => readApp(id))
  const versionsPath = join(APPS, 'versions.json')
  const before = existsSync(versionsPath) ? (JSON.parse(readFileSync(versionsPath, 'utf8')) as Record<string, string>) : {}
  const now = Object.assign({}, ...apps.map(versionsOf)) as Record<string, string>
  const problems = versionProblems(Object.fromEntries(Object.entries(before).filter(([name]) => again === undefined || !name.startsWith(`${again}/`))), now)
  if (problems.length > 0) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
  const list = listOfSystems(apps)
  const guides = new Map<string, string>()
  for (const app of apps) {
    const guide = guideOf(app, undefined, guides)
    if (guide) guides.set(guide.path, guide.text)
  }
  const wanted = new Map<string, string>([...[...modulesOf(apps)].map(([name, text]): [string, string] => [join(FILES, name), text]), [versionsPath, `${JSON.stringify(sorted(now), null, 2)}\n`], [join(APPS, 'app.schema.json'), schemaFile()], ...guides, [list.path, list.text]])
  const gone = existsSync(FILES) ? readdirSync(FILES).map((name) => join(FILES, name)).filter((path) => !wanted.has(path)) : []
  const old = [...wanted].filter(([path, text]) => !existsSync(path) || readFileSync(path, 'utf8') !== text).map(([path]) => path)
  if (isCheck && old.length + gone.length > 0) {
    console.error(`Old: ${[...old, ...gone].join(', ')}. Run \`bun run catalogue\` in packages/agent-connectors and commit the result.`)
    process.exit(1)
  }
  if (!isCheck) {
    mkdirSync(FILES, { recursive: true })
    for (const path of old) writeFileSync(path, wanted.get(path)!)
    for (const path of gone) rmSync(path)
    console.log(`${apps.length} systems, ${old.length} files written.`)
  }
}
