/**
 * Writes the table of rights into the guide of a system, `docs/agents/<id>.md`, between the two marks. So the page that an administrator
 * reads before they agree to a right says what the catalogue asks for, and no table has to be kept by hand.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ActionDescription, AppDescription } from '../src/schema/index.ts'
import { rightsOf } from '../src/schema/index.ts'
import { isForPeopleOnly } from '../src/rights/index.ts'

const DOCS = join(import.meta.dir, '..', '..', '..', 'docs', 'agents')
const [BEGIN, END] = ['<!-- rights: written by `bun run catalogue` in packages/agent-connectors -->', '<!-- /rights -->']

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
