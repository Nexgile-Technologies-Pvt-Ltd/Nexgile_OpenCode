/** WHL-6: what the start of a run finds in made-up projects. */
import { RECOVERY_TREE_LIMITS, type RecoveryStart, type RecoveryStartRead } from '@nexgile/platform-client'
import { treeId } from './tree-fixtures'

export const SHOP_CODE = { id: treeId(0xb1), fullName: 'outdoor/shop', oldSystem: null }
export const APP_CODE = { id: treeId(0xb2), fullName: 'outdoor/app', oldSystem: null }
export const OLD_CODE = { id: treeId(0xb3), fullName: 'outdoor/cobol-orders', oldSystem: { id: treeId(0xb9), name: 'Order desk' } }

const text = (n: number, name: string, over: Partial<RecoveryStartRead> = {}): RecoveryStartRead => ({
  kind: 'knowledge', id: treeId(n), name, files: 1, read: 1, why: null, leave: { kind: 'file', id: treeId(n) }, ...over,
})
export const DESCRIPTION: RecoveryStartRead = { kind: 'description', id: null, name: 'Description of the project', files: 1, read: 1, why: null, leave: null }
export const DOCUMENTS: RecoveryStartRead[] = [
  text(0xc1, 'Brief.md', { date: '2026-11-24' }),
  text(0xc2, 'Meeting of 10 December', { amount: { unit: 'minutes', count: 34 }, date: '2026-12-10' }),
  text(0xc3, 'Handbook.pdf', { leave: { kind: 'source', id: treeId(0xc3) } }),
]
export const SCAN = text(0xc4, 'Scan of a form.pdf', { read: 0, why: 'no_text', amount: { unit: 'pages', count: 2 }, leave: null })
export const manyDocuments = (n: number): RecoveryStartRead[] => Array.from({ length: n }, (_, i) => text(0x1000 + i, `Page ${i + 1} of the handbook.md`))

export const START: RecoveryStart = { repositories: [SHOP_CODE], read: [], tickets: [], hasSource: true, hasPages: false, language: 'en', agent: null, hasMachines: true, last: null, waiting: null }
export const STARTS = {
  one: START,
  /** Several repositories, one of them of an old system, and documents. */
  several: { ...START, repositories: [APP_CODE, OLD_CODE, SHOP_CODE], read: [DESCRIPTION, ...DOCUMENTS, SCAN] },
  /** Its only repository is no longer in its Git connection. */
  gone: { ...START, repositories: [{ ...SHOP_CODE, isGone: true }], read: DOCUMENTS },
  many: { ...START, read: manyDocuments(30) },
  /** As many as the answer holds. */
  most: { ...START, read: manyDocuments(RECOVERY_TREE_LIMITS.read) },
  /** Two projects of the one tracker, and one of another. */
  tickets: { ...START, tickets: [{ id: treeId(0xd1), kind: 'jira_cloud', key: 'SHOP', count: 1_240 }, { id: treeId(0xd2), kind: 'jira_cloud', key: 'APP', count: 1 }, { id: treeId(0xd3), kind: 'azure_devops', key: 'Shop', count: 40 }] },
  /** Pages of an earlier run that nobody took over. */
  waiting: { ...START, waiting: { runId: treeId(0xd8), pages: 1_037 } },
  new: { ...START, repositories: [], read: [DESCRIPTION, ...DOCUMENTS], language: 'de', hasMachines: false },
  /** A brief in German in a project whose documents are written in English. */
  otherLanguage: { ...START, repositories: [], read: [DESCRIPTION, ...DOCUMENTS], sourcesLanguage: 'de', hasMachines: false },
  nothing: { ...START, repositories: [], hasSource: false },
  noAgent: { ...START, agent: 'no_default_connection' },
  noMachines: { ...START, hasMachines: false },
  allMissing: { ...START, repositories: [], hasSource: false, agent: 'no_default_connection', hasMachines: false },
} satisfies Record<string, RecoveryStart>
