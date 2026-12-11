/**
 * The status page's incident templates (OPS-04 step 9), made from OPS-09's texts in docs/runbooks/comms-templates.md
 * so the page offers exactly what the runbook says to post. The `<…>` parts stay for the person to fill in. The
 * security notice and the email to owners are not status page texts (counsel and the support address send them).
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const COMMS_TEMPLATES = join(resolve(import.meta.dir, '..', '..', '..'), 'docs', 'runbooks', 'comms-templates.md')

export interface IncidentTemplate {
  name: string
  title: string
  body: string
  /** Statuspage's status of the update the template starts: an incident's, or a maintenance's. */
  update_status: 'investigating' | 'identified' | 'resolved' | 'scheduled'
}

/** Each status page text of comms-templates.md, by its heading, and the update it is for. */
export const TEMPLATE_SECTIONS: Array<{ heading: string; update_status: IncidentTemplate['update_status'] }> = [
  { heading: 'Incident start', update_status: 'investigating' },
  { heading: 'Incident update', update_status: 'identified' },
  { heading: 'Resolved', update_status: 'resolved' },
  { heading: 'Planned maintenance', update_status: 'scheduled' },
]

/** The text of a `> ` quote, its lines joined, without the Markdown code marks around the `<…>` parts. */
function quoteText(section: string): string {
  const lines = section.split('\n').filter((l) => l.startsWith('>'))
  return lines
    .map((l) => l.replace(/^>\s?/, ''))
    .join(' ')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The templates, read from the runbook (the path is for the tests). */
export function incidentTemplates(path = COMMS_TEMPLATES): IncidentTemplate[] {
  const text = readFileSync(path, 'utf8')
  const sections = new Map<string, string>()
  for (const part of text.split(/^## /m).slice(1)) {
    const newline = part.indexOf('\n')
    sections.set(part.slice(0, newline).trim(), part.slice(newline + 1))
  }
  const start = sections.get('Incident start')
  const title = start ? /\*\*Title:\*\*\s*`([^`]+)`/.exec(start)?.[1] : undefined
  if (!title) throw new Error(`${path}: "Incident start" has no **Title:** line`)
  return TEMPLATE_SECTIONS.map(({ heading, update_status }) => {
    const section = sections.get(heading)
    if (section === undefined) throw new Error(`${path} has no "## ${heading}" section`)
    const body = quoteText(section)
    if (!body) throw new Error(`${path}: "${heading}" has no quoted text`)
    return { name: heading, title: heading === 'Planned maintenance' ? 'Planned maintenance: <what will not work>' : title, body, update_status }
  })
}
