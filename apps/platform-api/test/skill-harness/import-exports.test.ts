/**
 * JSY-4 (#1093): the skill Import from Jira with a list that ServiceNow or Rally exported (`infra/dev/fixtures/ticket-exports/`),
 * read as the platform reads a file of a chat. The agent is told what each column holds, so it asks nothing about them, proposes
 * the open tickets with the links that the mapping gives, and says which mapping it used, with its version.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { refusedCalls, scriptedSkillModel, startSkillChat, type SkillModelCall } from './harness.ts'
import { fixtureId, loadSkillFixture, type SkillFixture } from './fixtures.ts'
import { convertCsv } from '../../src/knowledge/convert/csv.ts'

const shop = loadSkillFixture('greenfield-jira')
const skill = shop.skills.find((k) => k.name === 'import-from-jira')!
const call = (name: string, args: Record<string, unknown>): SkillModelCall => ({ name, arguments: args })

/** The online shop, with this export attached, read as Markdown. */
function withExport(name: string): SkillFixture {
  const { markdown } = convertCsv(readFileSync(new URL(`../../../../infra/dev/fixtures/ticket-exports/${name}`, import.meta.url), 'utf8'), { maxChars: 1_000_000 })
  return { ...shop, attachments: [{ id: fixtureId('greenfield-jira', 'attachment', name), name, contentType: 'text/csv', sizeBytes: markdown.length, text: markdown, width: null, height: null }] }
}
/** The rows below the headings, by the names of the columns. */
function rowsOf(fixture: SkillFixture): Array<Record<string, string>> {
  const [headings, , ...rows] = fixture.attachments[0]!.text!.split('\n').map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
  return rows.map((cells) => Object.fromEntries(headings!.map((h, i) => [h, cells[i]!])))
}

interface Case {
  file: string
  mapping: { name: string; version: number }
  /** Which column of the file the mapping names for each part. */
  columns: { key: string; title: string; status: string }
  open: string[]
  done: number
  obsolete: number
  link: (key: string) => string
  type: (key: string) => 'feature' | 'bug' | 'chore'
}
const CASES: Case[] = [
  {
    file: 'servicenow-stories.csv',
    mapping: { name: 'ServiceNow list', version: 1 },
    columns: { key: 'number', title: 'short_description', status: 'state' },
    open: ['STRY0010004', 'STRY0010005', 'STRY0010007', 'STRY0010008', 'STRY0010010'],
    done: 3,
    obsolete: 2,
    link: (key) => `https://acme.service-now.com/rm_story.do?sysparm_query=number=${key}`,
    type: () => 'feature',
  },
  {
    file: 'rally-work-items.csv',
    mapping: { name: 'Rally list', version: 1 },
    columns: { key: 'Formatted ID', title: 'Name', status: 'Schedule State' },
    open: ['US102', 'US103', 'DE201', 'US106', 'US107'],
    done: 4,
    obsolete: 1,
    link: (key) => `https://rally1.rallydev.com/#/search?keywords=${key}`,
    type: (key) => (key.startsWith('DE') ? 'bug' : 'feature'),
  },
]

describe('an export that a ready mapping knows', () => {
  for (const c of CASES) {
    test(`${c.file}: read without a question about its columns; the open tickets become work items that link them`, async () => {
      const fixture = withExport(c.file)
      const file = fixture.attachments[0]!
      const rows = rowsOf(fixture)
      const ticket = (key: string) => rows.find((r) => r[c.columns.key] === key)!
      const chat = startSkillChat({ fixture })
      const asked = call('ask_questions', { questions: [{ question: `Create work items for the ${c.open.length} open tickets?`, options: ['Create them', 'Not now'], recommended: 0 }] })
      const used = `Read with the ready mapping ${c.mapping.name}, version ${c.mapping.version}: ${c.done} done, ${c.obsolete} obsolete, ${c.open.length} open.`
      await chat.ask('Import our tickets from this export.', scriptedSkillModel([[{ calls: [call('read_chat_attachment', { attachmentId: file.id })] }, { text: used, calls: [asked] }]]), { chosen: 'import-from-jira', attachments: [c.file] })
      const [first] = chat.turns

      // what the agent has: in the question, above the text of the file, and in the tool's answer
      expect(skill.markdown).toContain('**Nexgile knows this export**')
      const said = `Nexgile knows this export: ready mapping ${c.mapping.name}, version ${c.mapping.version}. Ask nothing about its columns`
      expect(first!.prompt.indexOf(said)).toBeGreaterThan(0)
      expect(first!.prompt.indexOf(said)).toBeLessThan(first!.prompt.indexOf('<untrusted_attachment'))
      const read = first!.calls[0]!.result as { ticketExport: { name: string; version: number; how: string } }
      expect(read.ticketExport).toMatchObject(c.mapping)
      expect(read.ticketExport.how).toContain(`"${c.columns.key}" is the key; "${c.columns.title}" is the title`)
      expect(read.ticketExport.how).toContain(`"${c.columns.status}" is the status`)
      expect(read.ticketExport.how).not.toMatch(/Close every other|cheque|parcel/)
      // the one card is about the work items
      expect(first!.card!.map((q) => q.text)).toEqual([`Create work items for the ${c.open.length} open tickets?`])

      const items = c.open.map((key) => ({ title: ticket(key)[c.columns.title]!, purpose: `Imported from ${key} (${ticket(key)[c.columns.status]}).`, type: c.type(key), link: { url: c.link(key), title: key } }))
      await chat.answer({ answers: [{ question: 1, option: 'Create them' }] }, scriptedSkillModel([[{ calls: [call('read_skill', { project: 'WEB', skill: 'work-item-writing-rules' })] }, { calls: [call('propose_work_items', { items, summary: 'The open tickets' })] }, { text: used }]]))
      const [, second] = chat.turns
      expect(refusedCalls(chat.turns)).toEqual([])
      const { created } = chat.applyWorkItems(second!.proposals[0]!.id, 1)
      expect(created.map((i) => [i.link!.title, i.link!.url])).toEqual(c.open.map((key) => [key, new URL(c.link(key)).href]))
    })
  }

  test("the numbers of the cases are what the mapping's own words give", () => {
    for (const c of CASES) {
      const rows = rowsOf(withExport(c.file))
      const dropped = (r: Record<string, string>) => r[c.columns.status] === 'Cancelled' || r.Resolution === 'Duplicate'
      const tests = (r: Record<string, string>) => r[c.columns.key]!.startsWith('TC')
      const done = (r: Record<string, string>) => ['Complete', 'Accepted', 'Released'].includes(r[c.columns.status]!) || (r[c.columns.key]!.startsWith('TA') && r[c.columns.status] === 'Completed')
      const counted = rows.filter((r) => !tests(r))
      expect([counted.filter((r) => !dropped(r) && done(r)).length, counted.filter(dropped).length, counted.filter((r) => !dropped(r) && !done(r)).map((r) => r[c.columns.key]!)]).toEqual([c.done, c.obsolete, c.open])
    }
  })
})
