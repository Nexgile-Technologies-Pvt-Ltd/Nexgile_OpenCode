/**
 * Writes the table of rights into the guide of a system, `docs/agents/<id>.md`, between the two marks. So the page that an administrator
 * reads before they agree to a right says what the catalogue asks for, and no table has to be kept by hand. The same for the list of all
 * systems, with how many actions and starts each has, in `docs/agents/ready-connections.md`.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ActionDescription, AppDescription } from '../src/schema/index.ts'
import { rightsOf } from '../src/schema/index.ts'
import { sayDay } from '../src/proof/index.ts'
import { isForPeopleOnly } from '../src/rights/index.ts'

const DOCS = join(import.meta.dir, '..', '..', '..', 'docs', 'agents')
const [BEGIN, END] = ['<!-- rights: written by `bun run catalogue` in packages/agent-connectors -->', '<!-- /rights -->']

const [LIST_BEGIN, LIST_END] = ['<!-- systems: written by `bun run catalogue` in packages/agent-connectors -->', '<!-- /systems -->']

const cell = (text: string): string => text.replaceAll('|', '\\|')
const code = (name: string): string => `\`${name}\``

/** Each right, what it opens, its name for a program, and what needs it. */
export function rightsTable(app: Pick<AppDescription, 'rights' | 'actions' | 'starts' | 'fields_of' | 'choices' | 'acts_for' | 'sign_in'>): string {
  const programs = app.sign_in.program !== undefined || app.sign_in.certificate !== undefined
  const mailbox = app.acts_for?.field
  const all: Array<Pick<ActionDescription, 'title' | 'right' | 'right_with' | 'person_only'>> = [...Object.values(app.actions), ...Object.values(app.starts ?? {})]
  const rows = Object.entries(app.rights).map(([right, { title, of_program: name = right, by_administrator }]) => {
    const always = all.filter((one) => rightsOf(one).includes(right))
    // what needs it anyway needs it with this field too
    const only = all.flatMap((one) => Object.entries(one.right_with ?? {}).flatMap(([field, more]) => (rightsOf({ right: more }).includes(right) && !always.includes(one) ? [{ title: one.title.en, field }] : [])))
    const isOwn = mailbox !== undefined && only.length === 0 && always.length > 0 && always.every(({ right_with: more = {} }) => Object.hasOwn(more, mailbox))
    const program = isOwn ? 'None: it has no mailbox of its own' : name === null || (always.length > 0 && only.length === 0 && always.every((one) => one.person_only)) ? 'None: only for a person' : code(name)
    const fields = [...new Set(only.map(({ field }) => field))]
    const needs = [
      ...(always.length > 0 ? [always.map((one) => `${one.title.en}${programs && name !== null && !isOwn && isForPeopleOnly(app, one) ? ' (only a person)' : ''}`).join(', ')] : []),
      ...fields.map((field) => `With ${code(field)}: ${only.filter((one) => one.field === field).map((one) => one.title).join(', ')}`),
      ...(app.fields_of && rightsOf(app.fields_of).includes(right) ? ['The names of own fields'] : []),
      // where an action needs it too, nobody has to know
      ...(always.length === 0 && Object.values(app.choices ?? {}).some((one) => rightsOf(one).includes(right)) ? ['Choosing in Studio'] : []),
    ].join('. ')
    return `| ${code(right)} | ${cell(title.en)}${by_administrator ? '. An administrator has to agree, also for the account of a person' : ''} | ${programs ? `${program} | ` : ''}${cell(needs)} |`
  })
  return [`| Right | What it opens | ${programs ? 'For a program | ' : ''}What needs it |`, `| --- | --- | ${programs ? '--- | ' : ''}--- |`, ...rows].join('\n')
}

/** The guide with the table of today. Null: the system has no guide of its own, or one without the marks. */
export function guideOf(app: AppDescription, folder = DOCS): { path: string; text: string } | null {
  const path = join(folder, `${app.id}.md`)
  if (!existsSync(path)) return null
  const text = readFileSync(path, 'utf8')
  const [begin, end] = [text.indexOf(BEGIN), text.indexOf(END)]
  return begin === -1 || end < begin ? null : { path, text: `${text.slice(0, begin + BEGIN.length)}\n${rightsTable(app)}\n${text.slice(end)}` }
}

/** The page of `docs/agents` that tells about a system: its own guide, or the one of its kind with a part about it. */
function pageOf({ id, name }: Pick<AppDescription, 'id' | 'name'>, folder: string): string | null {
  if (existsSync(join(folder, `${id}.md`))) return `${id}.md`
  for (const file of readdirSync(folder).filter((one) => one.endsWith('-systems.md')).sort()) {
    // "Jira Data Center" stands in the part "Jira"
    const text = readFileSync(join(folder, file), 'utf8')
    const part = [...text.matchAll(/^## (.+)$/gm)].map((match) => match[1]!.trim()).find((title) => name === title || name.startsWith(`${title} `))
    // a page about one or two systems has their names in its first line
    if (part === undefined && text.slice(0, text.indexOf('\n')).includes(name)) return file
    if (part !== undefined) return `${file}#${part.toLowerCase().replace(/[^\w -]/g, '').replaceAll(' ', '-')}`
  }
  return null
}

/** All systems by their name: how many of their actions only read and how many change something, their starts, and with what they were tried. */
export function systemsTable(apps: readonly AppDescription[], folder = DOCS): string {
  const rows = apps.toSorted((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)).map((app) => {
    const actions = Object.values(app.actions)
    const reading = actions.filter(({ changes }) => !changes).length
    const page = pageOf(app, folder)
    return { name: page === null ? cell(app.name) : `[${cell(app.name)}](${page})`, reading, changing: actions.length - reading, starts: Object.keys(app.starts ?? {}).length, tried: app.tried ? `A real account, ${sayDay(app.tried.on)}` : 'A made-up service' }
  })
  const sum = (of: 'reading' | 'changing' | 'starts'): number => rows.reduce((all, row) => all + row[of], 0)
  return [
    `${rows.length} systems with ${sum('reading') + sum('changing')} actions, of which ${sum('reading')} only read and ${sum('changing')} change something, and ${sum('starts')} starts.`,
    '',
    '| System | Actions that only read | Actions that change something | Starts | Tried with |',
    '| --- | --- | --- | --- | --- |',
    ...rows.map(({ name, reading, changing, starts, tried }) => `| ${name} | ${reading} | ${changing} | ${starts} | ${tried} |`),
  ].join('\n')
}

/** The page about ready connections with the list of today. */
export function listOfSystems(apps: readonly AppDescription[], folder = DOCS): { path: string; text: string } {
  const path = join(folder, 'ready-connections.md')
  const text = readFileSync(path, 'utf8')
  const [begin, end] = [text.indexOf(LIST_BEGIN), text.indexOf(LIST_END)]
  if (begin === -1 || end < begin) throw new Error(`${path} has lost the marks ${LIST_BEGIN} and ${LIST_END} for the list of systems.`)
  return { path, text: `${text.slice(0, begin + LIST_BEGIN.length)}\n${systemsTable(apps, folder)}\n${text.slice(end)}` }
}
