/**
 * JSY-4 (#1093): what stands where in a list that somebody exported from ServiceNow or Rally as CSV or Excel, so that the
 * agent that imports it asks nothing about columns. A ready mapping is chosen by the names of the columns alone; an export
 * that none knows is read as before (the skill Import from Jira asks). A list of something else with the same headings is
 * told apart by its first key.
 *
 * - ServiceNow writes the names of the fields into a CSV file (`short_description`) and their labels into an Excel file (Short
 *   description); an administrator can change both. Rally writes the labels of the columns that the list shows.
 * - The type is the beginning of a ticket's number, which every list has; a column for it often is not there.
 * - **The version** goes up with each change of what is here. The agent names the mapping and its version in its answer, so
 *   that support can see what was used.
 * - Only headings that are known are repeated, so no word of the file gets into what Nexgile says about it.
 *
 * Sources (read on 23 December 2026): docs.servicenow.com "Exporting data" (`glide.export.csv.column_header_label`), "Create a
 * story in Agile Development 2.0", "Incident management state model", "Examples of navigating by URL"; techdocs.broadcom.com
 * "Import data" and "Import and export data" of Rally.
 */
type Part = 'key' | 'title' | 'text' | 'type' | 'status' | 'resolution' | 'epic' | 'acceptance' | 'estimate' | 'labels' | 'blocked'

const SAID: Readonly<Record<Part, string>> = {
  key: 'the key', title: 'the title', text: 'the description', type: 'a type of its own', status: 'the status', resolution: 'the resolution',
  epic: 'the epic or parent', acceptance: 'the acceptance criteria', estimate: 'the estimate', labels: 'the labels', blocked: 'whether it is blocked',
}

interface ExportMapping {
  name: string
  version: number
  /** The headings of each part, the best first, as `plain` writes them. */
  columns: Readonly<Partial<Record<Part, readonly string[]>>>
  /** The columns without which it is another list. */
  needs: readonly Part[]
  /** What its keys look like. */
  key: RegExp
  done: readonly string[]
  dropped: readonly string[]
  /** What a ticket is, by the letters its key begins with. */
  types: string
  link: string
  more?: string
}

const MAPPINGS: readonly ExportMapping[] = [
  {
    name: 'ServiceNow list',
    version: 1,
    needs: ['key', 'title', 'status'],
    key: /^[A-Z]{2,10}\d{4,}$/,
    columns: {
      key: ['number'],
      title: ['short description'],
      text: ['description'],
      type: ['task type', 'sys class name'],
      status: ['state', 'incident state', 'problem state'],
      resolution: ['close code', 'resolution code'],
      epic: ['epic', 'parent'],
      acceptance: ['acceptance criteria'],
      estimate: ['story points', 'points'],
      labels: ['category', 'product'],
      blocked: ['blocked'],
    },
    done: ['Complete', 'Closed', 'Closed Complete', 'Resolved'],
    dropped: ['Cancelled', 'Canceled', 'Closed Incomplete', 'Closed Skipped', 'any status with a resolution that is Duplicate, User error or begins with Not Solved'],
    types: 'STRY, ENHC, DMND, REQ and RITM are stories; DFCT, INC and PRB are bugs; STSK, SCTASK and CHG are tasks; EPIC is an epic',
    link: 'https://<instance>.service-now.com/<table>.do?sysparm_query=number=<key>, where the table is rm_story for STRY, rm_enhancement for ENHC, rm_defect for DFCT, incident for INC, problem for PRB, change_request for CHG and task for any other. Ask the person for the address of their ServiceNow, not for the table',
  },
  {
    name: 'Rally list',
    version: 1,
    needs: ['key', 'title'],
    key: /^[A-Z]{1,5}\d+$/,
    columns: {
      key: ['formatted id', 'formattedid'],
      title: ['name'],
      text: ['description', 'notes'],
      status: ['schedule state', 'state', 'flow state'],
      resolution: ['resolution'],
      epic: ['feature', 'portfolio item', 'parent', 'work product', 'user story'],
      acceptance: ['acceptance criteria'],
      estimate: ['plan estimate', 'preliminary estimate'],
      labels: ['tags'],
      blocked: ['blocked'],
    },
    done: ['Accepted', 'Released', 'Closed', 'Done', 'and Completed for a task'],
    dropped: ['any status with the resolution Duplicate or Not a Defect'],
    types: 'US is a story; DE is a bug; TA is a task; F, E and I are epics; TC, TS and DS are tests, which are left out',
    link: 'https://rally1.rallydev.com/#/search?keywords=<key>. It is the same for every customer, so do not ask for an address',
    more: 'A defect (DE) is done when its State is Closed, whatever its Schedule State is.',
  },
]

/** A heading as the lists above have it: `short_description` and `Short description` are one. */
const plain = (heading: string) => heading.replace(/ \(hidden\)$/, '').replaceAll('_', ' ').replace(/\s+/g, ' ').trim().toLowerCase()

/** How far into a file its first heading row is looked for: some lines of a person's own may stand above it. */
const LOOKED_AT = 20_000

const cellsOf = (line: string) => line.split(/(?<!\\)\|/).map((cell) => cell.trim())

/** The headings and the first row of the first table of a file that was read as Markdown (packages/file-readers/table-text.ts). */
function firstTable(markdown: string): { headings: string[]; first: string[] } | null {
  const found = /^\| Row \|(.*)\|\n\| ---.*\n\| \d+ \|(.*)\|$/m.exec(markdown.slice(0, LOOKED_AT))
  return found && { headings: cellsOf(found[1]!), first: cellsOf(found[2]!) }
}

export interface TicketExport {
  /** Its ready mapping. */
  name: string
  version: number
  /** What the agent is told: which column holds what, and what a status and a key mean. */
  how: string
}

/** What a list of tickets says where, or null: no ready mapping knows the names of its columns. */
export function ticketExportOf(markdown: string): TicketExport | null {
  const table = firstTable(markdown)
  if (!table) return null
  const known = new Map(table.headings.map((h, i) => [plain(h), { heading: h.replace(/ \(hidden\)$/, ''), first: table.first[i] ?? '' }]))
  for (const m of MAPPINGS) {
    const columns = (Object.keys(SAID) as Part[]).flatMap((part) => {
      const name = m.columns[part]?.find((n) => known.has(n))
      return name === undefined ? [] : [{ part, ...known.get(name)! }]
    })
    const has = (part: Part) => columns.some((c) => c.part === part)
    if (!m.needs.every(has) || !m.key.test(columns.find((c) => c.part === 'key')!.first)) continue
    const how = [
      `The column ${columns.map((c) => `${JSON.stringify(c.heading)} is ${SAID[c.part]}`).join('; ')}.`,
      has('status') ? `Done: ${m.done.join(', ')}. Closed without being built (obsolete): ${m.dropped.join(', ')}. Any other status is open.` : 'It has no column for the status: count every ticket as open, and say so.',
      `The letters at the beginning of the key say what a ticket is: ${m.types}.`,
      ...(m.more && has('status') ? [m.more] : []),
      `The address of a ticket: ${m.link}.`,
    ].join(' ')
    return { name: m.name, version: m.version, how }
  }
  return null
}

/** The first line of what the agent reads of such a file. */
export const ticketExportLine = (e: TicketExport): string => `_Nexgile knows this export: ready mapping ${e.name}, version ${e.version}. Ask nothing about its columns, and name the mapping and its version in your answer. ${e.how}_`

/** The same for a chat's prompt, when the text of the file is in it. */
export function ticketExportField(markdown: string | null): { ticketExport?: string } {
  const found = ticketExportOf(markdown ?? '')
  return found ? { ticketExport: ticketExportLine(found) } : {}
}
