/**
 * HND-04 step 5: the verification record `src/connect-snippets.verified.json` (which the web app reads) and the
 * "Verified setups" table of `docs/specs/connect-coding-agents.md` hold the same rows, in the same order, and every
 * client has a row.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CODING_CLIENTS,
  CONNECT_VERIFICATIONS,
  connectSnippets,
  type CodingClient,
  type ConnectStepResult,
  type ConnectVerification,
} from '../src/connect-snippets.ts'

const GUIDE = readFileSync(join(import.meta.dir, '../../../docs/specs/connect-coding-agents.md'), 'utf8')
const HEADER = '| Client | Version | OS | Date | Sign-in | Signs in | Tools listed | `list_work_items` | `update_work_item_status` | History shows | Checked by | Notes |'

const CLIENT_BY_NAME = new Map<string, CodingClient>(connectSnippets({ mcpUrl: 'https://cloud.example.com/mcp', auth: 'oauth' }).map(s => [s.displayName, s.client]))
const SIGN_IN = new Map<string, ConnectVerification['signIn']>([['OAuth', 'oauth'], ['API token', 'token']])

/** The table's rows as verification rows: a cell is plain text, `\|` stands for a pipe. */
function tableRows(): ConnectVerification[] {
  const section = GUIDE.slice(GUIDE.indexOf('## Verified setups'))
  const lines = section.split('\n')
  const at = lines.indexOf(HEADER)
  if (at < 0) throw new Error(`The "Verified setups" table must start with:\n${HEADER}`)
  const rows: ConnectVerification[] = []
  for (const line of lines.slice(at + 2)) {
    if (!line.startsWith('|')) break
    const cells = line.slice(1, -1).split(/(?<!\\)\|/).map(c => c.trim().replaceAll('\\|', '|'))
    const [client, version, os, date, signIn, s1, s2, s3, s4, historyShows, checkedBy, notes] = cells
    rows.push({
      client: CLIENT_BY_NAME.get(client!) ?? (client as CodingClient),
      version: version!,
      os: os!,
      date: date!,
      signIn: SIGN_IN.get(signIn!) ?? (signIn as ConnectVerification['signIn']),
      steps: { signIn: s1 as ConnectStepResult, toolsListed: s2 as ConnectStepResult, listWorkItems: s3 as ConnectStepResult, updateStatus: s4 as ConnectStepResult },
      historyShows: historyShows!,
      checkedBy: checkedBy!,
      notes: notes!,
    })
  }
  return rows
}

describe('the verification record', () => {
  // connect-snippets.test.ts checks that every row is whole (verificationProblems)
  test('the guide\'s "Verified setups" table holds the same rows as connect-snippets.verified.json', () => {
    expect(tableRows()).toEqual([...CONNECT_VERIFICATIONS])
  })

  test('every client has at least one row: a check, or why it was not tried', () => {
    const listed = new Set(CONNECT_VERIFICATIONS.map(r => r.client))
    expect(CODING_CLIENTS.filter(c => !listed.has(c))).toEqual([])
    for (const row of CONNECT_VERIFICATIONS) {
      if (Object.values(row.steps).every(s => s === 'not tried')) expect(row.notes).toMatch(/^not tried: \S/)
    }
  })
})
