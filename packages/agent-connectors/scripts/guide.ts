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
  // where the vendor has to let a program in for each of them, the text above the table says it once
  const isForAll = Object.values(app.rights).every((one) => one.by_vendor !== undefined)
  const rows = Object.entries(app.rights).map(([right, { title, of_program: name = right, by_administrator, by_vendor }]) => {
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
    return `| ${code(right)} | ${cell(title.en)}${by_administrator ? '. An administrator has to agree, also for the account of a person' : ''}${by_vendor && !isForAll ? `. Only for a program that [the vendor has let in](${by_vendor})` : ''} | ${programs ? `${program} | ` : ''}${cell(needs)} |`
  })
  return [`| Right | What it opens | ${programs ? 'For a program | ' : ''}What needs it |`, `| --- | --- | ${programs ? '--- | ' : ''}--- |`, ...rows].join('\n')
}

/** The guide with the table of today, or the part about this system in the guide of several. `texts`: the pages that have another table of today already. Null: there is none, or it has no marks. */
export function guideOf(app: AppDescription, folder = DOCS, texts: ReadonlyMap<string, string> = new Map()): { path: string; text: string } | null {
  const [file, part] = pageOf(app, folder)?.split('#') ?? []
  if (file === undefined) return null
  const path = join(folder, file)
  const text = texts.get(path) ?? readFileSync(path, 'utf8')
  const from = part === undefined ? 0 : text.indexOf(`\n## ${titleOf(app, text)}\n`) + 1
  const next = part === undefined ? -1 : text.indexOf('\n## ', from)
  const [begin, end] = [text.indexOf(BEGIN, from), text.indexOf(END, from)]
  return begin === -1 || end < begin || (next !== -1 && end > next) ? null : { path, text: `${text.slice(0, begin + BEGIN.length)}\n${rightsTable(app)}\n${text.slice(end)}` }
}

/** The heading of the part about a system: "Jira Data Center" stands in the part "Jira". */
const titleOf = ({ name }: Pick<AppDescription, 'name'>, text: string): string | undefined =>
  [...text.matchAll(/^## (.+)$/gm)].map((match) => match[1]!.trim()).find((title) => name === title || name.startsWith(`${title} `))

/** As whole words only: the name "X" does not stand in "Excel". */
const inWords = (text: string): string => ` ${text.split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `

/** The page of `docs/agents` that tells about a system: its own guide, or the one of its kind with a part about it. */
function pageOf(app: Pick<AppDescription, 'id' | 'name'>, folder: string): string | null {
  const { id, name } = app
  if (existsSync(join(folder, `${id}.md`))) return `${id}.md`
  for (const file of readdirSync(folder).filter((one) => one.endsWith('-systems.md')).sort()) {
    const text = readFileSync(join(folder, file), 'utf8')
    const part = titleOf(app, text)
    // a page about one or two systems has their names in its first line
    if (part === undefined && inWords(text.slice(0, text.indexOf('\n'))).includes(inWords(name))) return file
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
    return { name: page === null ? cell(app.name) : `[${cell(app.name)}](${page})`, reading, changing: actions.length - reading, starts: Object.keys(app.starts ?? {}).length, tried: app.tried ? `${app.sign_in.none ? 'The real system' : 'A real account'}, ${sayDay(app.tried.on)}` : 'A made-up service' }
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
