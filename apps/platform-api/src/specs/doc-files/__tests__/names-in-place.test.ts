/**
 * #2509: a name in Arabic keeps its place in every file that people read: behind it stands a sign that nobody sees where a number follows, and a line of ours that
 * begins with one runs from the left. What other programs read (a CSV, a record in the project) has no such sign.
 */
import { describe, expect, test } from 'bun:test'
import { CONTROL_STATES, type CutoverRun, type CutoverStep, type OrgResults, type RuleWish } from '@nexgile/platform-client'
import { VERDICT_FILE_WORDS } from '@nexgile/spec-model/verdict-words'
import type { JSONContent } from '@tiptap/core'
import { isRightToLeft, scriptRuns } from '../../../doc-files/scripts.ts'
import { auditorsCsv, auditorsJob, type AuditorsList } from '../../controls/auditor-export.ts'
import { planDocument, runContent, runDocument } from '../../cutover/record.ts'
import { reasonsBook, type ReasonsRead } from '../../rule-reasons/report.ts'
import { RULES, written } from '../../rule-samples/verdict-files/__tests__/rules.ts'
import { exampleFrom, quoteFrom } from '../../rule-samples/verdict-files/send.ts'
import { resultsFile } from '../../results/document.ts'
import { readExcel } from '../../old-system-files/__tests__/read-excel.ts'
import { translator } from '../words.ts'

const L = '\u200e'
const FIRM = 'شركة النور'
const KIM = 'كريم'
const BILL = 'فاتورة 12'
const t = translator()

/** What stands in a document, line by line. */
const linesOf = (node: JSONContent): string[] => {
  const content = node.content ?? []
  return content.some((c) => c.type === 'text') ? content.map((c) => (c.type === 'hardBreak' ? '\n' : (c.text ?? ''))).join('').split('\n') : content.flatMap(linesOf)
}

describe('a switch-over', () => {
  const step = (over: Partial<CutoverStep>): CutoverStep => ({ id: 's1', version: 1, kind: 'work', name: FIRM, owner: { userId: null, name: KIM }, deputy: { userId: null, name: KIM }, startsAt: null, minutes: 30, waitsFor: [], check: null, undo: null, conditions: [], ...over })
  const plan = { name: FIRM, timeZone: 'Europe/Vienna', startsAt: '2027-04-03T01:00', endsAt: '2027-04-03T05:00', contacts: `${KIM} 4711`, steps: [step({}), step({ id: 's2', waitsFor: ['s1'] })] }
  const by = { userId: null, name: KIM }
  const run: CutoverRun = {
    id: 'r', planId: 'p', kind: 'rehearsal', plan, startedAt: '2027-04-02T23:00:00.000Z', startedBy: by, endedAt: null, outcome: null, now: '2027-04-02T23:10:00.000Z', enabled: true, mayRun: false, mine: [], document: null,
    entries: [{ n: 1, at: '2027-04-02T23:05:00.000Z', by, kind: 'started', stepId: 's2', condition: null, text: null, open: ['s1', 's2'] }],
  }

  test('its plan and its log say the steps with their numbers; what somebody typed stays as it is', () => {
    expect(linesOf(planDocument(plan, t))).toEqual(expect.arrayContaining([`Deputy: ${KIM}`, FIRM, `${KIM} 4711`]))
    const lines = linesOf(runDocument(run, t))
    expect(lines.filter((line) => line.includes(`1. ${FIRM}`))).toEqual([`With an exception, before these were over: 1. ${FIRM}${L}, 2. ${FIRM}`])
  })

  test('the record that is kept in the project has no such sign', () => {
    expect(JSON.stringify(runContent(run, t))).not.toContain(L)
  })
})

test('the results of an organisation: the line below the title runs from the left', () => {
  const number = { state: 'none', value: null, before: null, of: null } as unknown as OrgResults['numbers']['agreed']
  const numbers = Object.fromEntries(['agreed', 'merged', 'sentBack', 'tested', 'differences', 'cost'].map((name) => [name, number])) as OrgResults['numbers']
  const { job } = resultsFile({ project: FIRM, org: FIRM, results: { period: { kind: 'quarter', from: '2026-07-01', beforeFrom: '2026-04-01', running: false } as OrgResults['period'], madeAt: '2026-10-01T08:00:00.000Z', numbers } }, 'a4', { t, locale: 'en' })
  expect([job.head.title, job.head.subtitles[0]]).toEqual([`Results of ${FIRM}`, `${L}${FIRM}. July to September 2026, compared with April to June 2026`])
})

describe('the list for auditors', () => {
  const at = '2026-12-30T10:00:00.000Z'
  const list: AuditorsList = {
    project: { key: 'SHOP', name: FIRM },
    release: { name: `${FIRM} 7`, frozenAt: new Date(at), frozenByName: KIM },
    list: { id: 'l', name: FIRM, edition: 2, editionStartedAt: at, sourceUrl: null, sourceOn: null, isOrganisations: false, isLimited: false, counts: Object.fromEntries(CONTROL_STATES.map((state) => [state, 0])) as AuditorsList['list']['counts'] },
    controls: [{
      listId: 'l', id: 'c', number: null, title: FIRM, text: FIRM, kind: 'must', state: CONTROL_STATES[0], reasons: [], owner: 'kim', notRelevant: null,
      requirements: [{ documentId: 'd', revision: 3, title: FIRM, anchor: '1.3', text: FIRM, quote: null, tested: 'pass', testCases: 1, tests: [{ key: 'TC-1', title: FIRM, version: 2, result: 'pass', at, by: 'kim' }], by: 'kim', at }],
      proofs: [],
    }] as unknown as AuditorsList['controls'],
    names: new Map([['kim', KIM]]),
    takenOver: [],
  }

  test('as a Word file holds every name, in each cell of its tables', () => {
    const { head } = auditorsJob(list, t)
    const cells = head.appendices.flatMap((part) => part.groups.flatMap((group) => group.rows.flat()))
    expect(cells).toEqual(expect.arrayContaining([`${L}${FIRM}, edition 2 of 2026-12-30`, `${L}${FIRM}${L} 1.3`, `${L}${KIM}${L}, 2026-12-30 10:00 UTC`, `TC-1 ${FIRM} (version 2)`, FIRM, KIM]))
    expect(head.subtitles[1]).toBe(`Frozen version ${FIRM} 7, frozen at 2026-12-30 10:00 UTC`)
  })

  test('as a CSV has the texts as they are: another program reads it', () => {
    expect(auditorsCsv(list, t)).toContain(FIRM)
    expect(auditorsCsv(list, t)).not.toContain(L)
  })
})

test('a Word file and a PDF know the sign: the line runs from the left, and what follows the name is not drawn with it', () => {
  const line = `${L}${FIRM}${L}, 30`
  expect([isRightToLeft(line), isRightToLeft(`${FIRM}, 30`)]).toEqual([false, true])
  expect(scriptRuns(line)).toEqual([{ script: 'latin', text: L }, { script: 'right_to_left', text: FIRM }, { script: 'latin', text: `${L}, 30` }])
})

describe('an Excel file', () => {
  const textsOf = (rows: ReadonlyArray<readonly unknown[]>) => rows.flat().filter((cell) => typeof cell === 'string')

  test('of the reasons of rules: a ticket and its title, and the rule that a ticket comes near to', () => {
    const wish = { kind: 'ticket', name: 'SHOP-7', title: FIRM, url: null, on: '2026-12-01', done: null } as unknown as RuleWish
    const counts = { kept: 0, reason: 1, maybe: 0, none: 0, waiting: 0, all: 1, tickets: 1, requests: 0, fitNone: 1 }
    const read = {
      name: FIRM,
      numbers: { rules: counts, wishes: counts },
      rules: [{ ref: 'REQ-1', feature: FIRM, text: BILL, state: 'none', best: null, dropped: { ...wish, name: BILL } }],
      wishes: [{ wish, nearest: { ref: 'REQ-1', text: FIRM } }],
    } as unknown as ReasonsRead
    const { title, sheets } = reasonsBook(read, new Date(0), t)
    expect(title).toBe(`Why the requirements are as they are: ${FIRM}`)
    expect(sheets.flatMap((sheet) => textsOf(sheet.rows))).toEqual(expect.arrayContaining([FIRM, BILL, `${L}${BILL}${L} ${FIRM}`, `REQ-1 ${FIRM}`]))
  })

  test('for an expert: the rule has its own words, by which it is found again, and what stands around other words is in its place', () => {
    const rule = { ...RULES[0]!, text: `${BILL}  ${FIRM}` }
    const example = exampleFrom(FIRM, [{ action: BILL, expected: FIRM }])
    const handbook = quoteFrom(FIRM, { name: BILL, page: 4 }, false, VERDICT_FILE_WORDS.en)
    expect([example, handbook]).toEqual([`${FIRM}\n${L}${BILL}${L} → ${FIRM}`, `${L}“${FIRM}${L}” (${BILL}, page 4)`])
    const file = written({ rules: [rule], examples: new Map([[rule.id, example]]), handbook: new Map([[rule.id, { text: handbook, files: [] }]]) })
    const rows = [...readExcel(file).values()].flat().flatMap((cells) => Object.values(cells))
    expect(rows).toEqual(expect.arrayContaining([`${BILL} ${FIRM}`, example, handbook]))
  })
})
