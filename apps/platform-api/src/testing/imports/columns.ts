/**
 * DBR-7: what the columns of a file are. The presets hold the headings that exports of qTest, ALM and Zephyr have, by the pages of
 * their makers and by those of tools that read such exports; they are a proposal on the screen, never the last word. Headings are
 * compared without case, spaces and signs. Pure.
 */
import { TEST_IMPORT_COLUMNS, TEST_IMPORT_TOOLS, type TestImportColumn, type TestImportMapping, type TestImportTool } from '@nexgile/platform-client'
import { foldTitle } from '@nexgile/file-readers/table-file'

type Names = Partial<Record<TestImportColumn, readonly string[]>>

/** The first name that the file has is the column. */
const PRESETS: Readonly<Record<TestImportTool, Names>> = {
  // support.testrail.com "Migrate from qTest", docs.tricentis.com "Import test cases using Excel"
  qTest: {
    key: ['testcaseid', 'id', 'tcid', 'pid'],
    title: ['testcasename', 'name'],
    folder: ['module', 'modulename', 'modulepath'],
    description: ['testcasedescription', 'description'],
    preconditions: ['precondition', 'preconditions'],
    action: ['teststepdescription', 'stepdescription', 'teststep'],
    expected: ['teststepexpectedresult', 'stepexpectedresult', 'expectedresult'],
    refs: ['requirementids', 'requirementid', 'requirements', 'requirement'],
    link: ['weburl', 'url', 'link'],
  },
  // admhelp.microfocus.com "Export tests", "Format tests in Excel"
  ALM: {
    key: ['testid', 'id'],
    title: ['testname', 'name'],
    folder: ['subject', 'testfolder', 'folder'],
    description: ['testdescription', 'description'],
    preconditions: ['precondition', 'preconditions', 'prerequisites'],
    action: ['stepdescription', 'descriptiondesignstep', 'descriptiondesignsteps', 'designstepdescription'],
    expected: ['expectedresult', 'expectedresultdesignstep', 'expectedresultdesignsteps', 'expected', 'expectedresults'],
    refs: ['requirementids', 'requirementid', 'coveredrequirements', 'requirements'],
    link: ['url', 'link'],
  },
  // support.smartbear.com "Import from CSV" and "Exporting tests", support.testrail.com "Migrate from Zephyr Scale" and "Squad"
  Zephyr: {
    key: ['key', 'testcasekey', 'issuekey', 'testkey', 'issueid'],
    title: ['name', 'summary', 'testsummary'],
    folder: ['folder', 'foldername'],
    description: ['objective', 'description'],
    preconditions: ['precondition', 'preconditions'],
    action: ['testscriptstepbystepstep', 'testscriptstepsstep', 'teststep', 'steps', 'step', 'testscriptplaintext', 'testscriptbdd'],
    data: ['testscriptstepbysteptestdata', 'testscriptstepstestdata', 'testdata'],
    expected: ['testscriptstepbystepexpectedresult', 'testscriptstepsexpectedresult', 'expectedresult', 'testresult', 'result'],
    refs: ['coverageissues', 'coverage', 'issuelinks', 'linkedissues'],
    link: ['url', 'link'],
  },
}
/**
 * What people and other programs call them: a table made by hand has `Title` and `Expected`, and an export of TestRail
 * `Section` and `References`. They are looked for after the names of the tool.
 */
const EVERYDAY: Names = {
  title: ['title', 'testcasetitle', 'testtitle'],
  folder: ['folder', 'folderpath', 'section', 'suite', 'testsuite'],
  preconditions: ['prerequisites'],
  action: ['stepsstep', 'steps', 'step', 'action'],
  data: ['testdata', 'steptestdata', 'stepdata'],
  expected: ['stepsexpectedresult', 'expectedresult', 'expectedresults', 'expected'],
  refs: ['references', 'requirements', 'requirement'],
}
/** What another program could call them. */
const OTHER: Names = Object.fromEntries(TEST_IMPORT_COLUMNS.map((column) => [column, [...new Set(TEST_IMPORT_TOOLS.flatMap((tool) => PRESETS[tool][column] ?? []))]]))
/** Headings of a cell that holds the whole script. */
const WHOLE = new Set(['testscriptplaintext', 'testscriptbdd', 'steps', 'teststeps'])

const signless = (name: string) => name.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** The tool as it is stored: `qtest` and `Q-Test` are one, and one of the known tools has its own spelling. */
export const toolKey = (tool: string): string => signless(tool)
export const toolName = (tool: string): string => TEST_IMPORT_TOOLS.find((known) => toolKey(known) === toolKey(tool)) ?? tool

/** What the columns are, as far as their headings say it. */
export const proposeMapping = (columns: readonly string[], tool: string | null): TestImportMapping => mappingOf(columns, tool, EVERYDAY)

function mappingOf(columns: readonly string[], tool: string | null, everyday: Names): TestImportMapping {
  const names = columns.map(signless)
  const preset = tool === null ? OTHER : (PRESETS[toolName(tool) as TestImportTool] ?? OTHER)
  const taken = new Set<number>()
  const out: TestImportMapping['columns'] = {}
  const take = (column: TestImportColumn, at: number) => {
    if (at < 0 || taken.has(at)) return
    taken.add(at)
    out[column] = columns[at]!
  }
  // ALM's step has the heading of its test's text: the one after the step's name is the step's
  if (toolName(tool ?? '') === 'ALM') {
    const step = names.findIndex((name) => name.startsWith('stepname'))
    if (step >= 0) take('action', names.findIndex((name, at) => at > step && /^description\d*$/.test(name)))
  }
  for (const column of TEST_IMPORT_COLUMNS) {
    if (out[column] !== undefined) continue
    const at = [...(preset[column] ?? []), ...(everyday[column] ?? [])].map((name) => names.findIndex((own, i) => own === name && !taken.has(i))).find((i) => i >= 0)
    take(column, at ?? -1)
  }
  // a test of ALM has its name once in a folder; an export need not have its id
  const byName = toolName(tool ?? '') === 'ALM' && out.key === undefined && out.title !== undefined
  if (byName) out.key = out.title!
  return {
    columns: out,
    steps: out.action !== undefined && WHOLE.has(signless(out.action)) ? 'cell' : 'row',
    keys: byName && out.folder !== undefined ? 'folder' : 'file',
    linkPattern: null,
  }
}

/** The tool whose usual headings the file has most of, `key` and `title` among them; null when no one fits. */
export function guessTool(columns: readonly string[]): TestImportTool | null {
  const names = new Set(columns.map(signless))
  let best: { tool: TestImportTool; score: number } | null = null
  for (const tool of TEST_IMPORT_TOOLS) {
    // by its own headings: `Title` says nothing of a tool
    const { columns: found } = mappingOf(columns, tool, {})
    if (found.key === undefined || found.title === undefined) continue
    // a heading that only this tool has says more than `Name`
    const score = Object.values(PRESETS[tool]).flat().filter((name) => names.has(name)).reduce((n, name) => n + (TEST_IMPORT_TOOLS.some((other) => other !== tool && Object.values(PRESETS[other]).some((list) => list.includes(name))) ? 1 : 3), 0)
    if (!best || score > best.score) best = { tool, score }
  }
  return best && best.score > 2 ? best.tool : null
}

/** Whether a sheet with these columns holds test cases of the tool (without one: of any). */
export const isCaseTable =
  (tool: string | undefined) =>
  (columns: readonly string[]): boolean => {
    const { columns: found } = proposeMapping(columns, tool ?? guessTool(columns))
    return found.key !== undefined && found.title !== undefined
  }

/** The mapping with the file's own spelling of each heading; the first heading that the file does not have. */
export function fitMapping(mapping: TestImportMapping, columns: readonly string[]): { mapping: TestImportMapping; unknown: string | null } {
  const own = new Map(columns.map((name) => [foldTitle(name), name]))
  let unknown: string | null = null
  const fitted = Object.fromEntries(
    TEST_IMPORT_COLUMNS.flatMap((column) => {
      const name = mapping.columns[column]
      if (name === undefined) return []
      const there = own.get(foldTitle(name))
      if (there === undefined) unknown ??= name
      return there === undefined ? [] : [[column, there]]
    }),
  ) as TestImportMapping['columns']
  return { mapping: { ...mapping, columns: fitted }, unknown }
}
