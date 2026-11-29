/**
 * ART-61 (#303): a spreadsheet asked for with no file format is a sheet artifact, not an .xlsx.
 * A live run read the spreadsheets guide, which taught only `xlsx-tool`, and built an Excel file.
 * The guide the model opens and each Office tool's `--help` start with the rule, word for word.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { OFFICE_TOOL_ROUTING } from '../office-routing.ts'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

const RESOURCES = join(AGENT_RESOURCES_ROOT, 'resources')
const flat = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The paragraphs of a click script's `cli` group docstring: what `<tool> --help` prints first. */
function groupHelp(script: string): string[] {
  const source = readFileSync(join(RESOURCES, 'scripts', script), 'utf8')
  const match = /@click\.group\(\)\ndef cli\(\) -> None:\n {4}"""([\s\S]*?)"""/.exec(source)
  if (!match) throw new Error(`no cli group docstring in ${script}`)
  return match[1]!.split(/\n\s*\n/).map(flat).filter(Boolean)
}

describe('Office tools say when to make an artifact instead', () => {
  it('the spreadsheets guide opens with the rule', () => {
    const guide = readFileSync(join(RESOURCES, 'docs', 'spreadsheets.md'), 'utf8')
    const firstParagraph = guide.split('\n\n')[1]!
    expect(firstParagraph).toBe(`**Which to use.** ${OFFICE_TOOL_ROUTING.xlsx}`)
    expect(guide).not.toContain('New workbook / report / model')
  })

  it('the slides guide says it for decks', () => {
    const guide = readFileSync(join(RESOURCES, 'docs', 'slides-and-designs.md'), 'utf8')
    expect(guide).toContain(`**Which to use.** ${OFFICE_TOOL_ROUTING.pptx}`)
  })

  it.each([
    ['xlsx_tool.py', 'xlsx'],
    ['docx_tool.py', 'docx'],
    ['pptx_tool.py', 'pptx'],
  ] as const)('%s --help starts with it, after the tool name', (script, tool) => {
    // The tool's name, then the rule
    expect(groupHelp(script)[1]).toBe(`Which to use: ${OFFICE_TOOL_ROUTING[tool]}`)
  })

})
