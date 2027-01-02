/** Whoever hands the file of a system on does it without holding it: `goesOn` lets a large one go to the case part by part (STP-7, #2175). */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const PLACE = join(import.meta.dir, '..')
/** These look into the bytes, or the system never gives many of them. */
const LOOKS_INTO_IT: Readonly<Record<string, string>> = {
  'arxiv.ts': 'papers, which end at 50 MB',
  'docusign.ts': 'signed documents, of which DocuSign takes 25 MB',
  'dynamics.ts': 'a file as a text of base64',
  'github/files.ts': 'a text also stands in the answer',
  'github/stores.ts': 'the last lines of a log',
  'google-maps.ts': 'a picture of a map',
  'google/docs/engine.ts': 'a document as JSON',
  'google/docs/files.ts': 'an export of Google, which ends at 10 MB',
  'google/docs/pictures.ts': 'pictures of a document, which end at 50 MB',
  'google/mail.ts': 'mails and their files as base64 in JSON',
  'microsoft/excel-cells.ts': 'cells as JSON',
  'microsoft/excel-tables.ts': 'cells as JSON',
  'microsoft/invitations.ts': 'the day, the time and the place of an invitation stand beside the text of its mail',
  'microsoft/mail-came.ts': 'a mail as JSON',
  'microsoft/mail-care.ts': 'a mail as JSON',
  'microsoft/mail.ts': 'a mail as JSON, and the files in it, of which a mail has 25 MB',
  'microsoft/calendar.ts': 'entries as JSON',
  'microsoft/meetings.ts': 'the words of a meeting',
  'microsoft/talk-read.ts': 'messages as JSON, and a picture in one',
  'microsoft/talk-write.ts': 'messages as JSON',
  'microsoft/workbook.ts': 'cells as JSON',
  'n8n.ts': 'the answer of a workflow',
  'salesforce/work.ts': 'the text of a note',
  'sap.ts': 'an invoice as a text of base64',
  'trello.ts': 'only says where the file lies',
  'workday.ts': 'a report as JSON',
  'youtube.ts': 'the words of a film',
}

test('a file that a function only hands on goes to the case part by part, or it stands here why not', () => {
  const files = readdirSync(PLACE, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts') && !name.includes('__tests__')).map((name) => name.replaceAll('\\', '/'))
  const whole = files.filter((name) => readFileSync(join(PLACE, name), 'utf8').split('\n').some((line) => /\basFile: /.test(line) && !/goesOn\b/.test(line)))
  expect(whole.sort()).toEqual(Object.keys(LOOKS_INTO_IT).sort())
})
