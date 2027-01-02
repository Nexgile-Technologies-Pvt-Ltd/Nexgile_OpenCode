/**
 * Writes the lists of docs/agents/checks.md from the codes (`src/check/codes.ts`) and the broken packages (`src/check/examples`):
 *
 *   bun packages/agent-spec/scripts/checks-page.ts           # write the page
 *   bun packages/agent-spec/scripts/checks-page.ts --check   # exit 1 when the page is old
 *
 * Between `<!-- codes: safety -->` and `<!-- end -->` stands every code of that group. Write everything else by hand.
 */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { EXAMPLE_APPS, EXAMPLES, EXPRESSION_EXAMPLES, FILE_EXAMPLES, filesWith, type Example } from '../src/check/examples/index.ts'
import { checkPackage, CODE_GROUPS, CODES, EXPRESSION_CODES, FILE_CODES, type CodeGroup, type Finding } from '../src/check/index.ts'
import { written } from '../src/signs/index.ts'
import { filesOf } from './check-folder.ts'

const root = resolve(import.meta.dir, '../../..')
const page = join(root, 'docs/agents/checks.md')

const bases = new Map<string, Map<string, Uint8Array>>()
const good = (name: string) => {
  let files = bases.get(name)
  if (!files) bases.set(name, (files = filesOf(join(root, 'packages/agent-spec/fixtures/v1', name))))
  return files
}
const linesOf = (bytes: Uint8Array | undefined): string[] => (bytes ? new TextDecoder().decode(bytes).replaceAll('\r\n', '\n').trimEnd().split('\n') : [])

/** The one finding of a broken package, and the lines that repair it: `-` is wrong, `+` is right. */
function shown(example: Example): { finding: Finding; file: string; wrong: string[]; diff: string[] } {
  const files = filesWith(good(example.base), example, example.changes)
  const repaired = example.repair ? filesWith(files, example, example.repair) : good(example.base)
  const { findings } = checkPackage(files, { cedar, apps: EXAMPLE_APPS })
  if (findings.length !== 1) throw new Error(`${example.code} ${example.name} has ${findings.length} findings.`)
  const [change] = example.changes
  const { file } = (example.repair ?? example.changes)[0]
  // of a file of Word, the page shows the changed place as it stands there
  if ('part' in change) return { finding: findings[0]!, file, wrong: [change.to], diff: [`-${change.to}`, `+${change.from}`] }
  const [wrong, right] = [linesOf(files.get(file)), linesOf(repaired.get(file))]
  let start = 0
  while (start < wrong.length && start < right.length && wrong[start] === right[start]) start++
  let end = 0
  while (end < wrong.length - start && end < right.length - start && wrong.at(-1 - end) === right.at(-1 - end)) end++
  const [out, put] = [wrong.slice(start, wrong.length - end), right.slice(start, right.length - end)]
  // one line before and after, so that the place can be seen
  const [before = [], after = []] = [wrong.slice(Math.max(0, start - 1), start), wrong.slice(wrong.length - end, wrong.length - end + 1)].map((lines) => lines.filter((line) => line.trim() !== ''))
  const all = [...before, ...out, ...put, ...after].filter((line) => line.trim() !== '')
  const indent = Math.min(...all.map((line) => line.length - line.trimStart().length))
  const write = (sign: string, lines: string[]) => lines.map((line) => `${sign}${written(line.slice(indent))}`.trimEnd())
  return { finding: findings[0]!, file, wrong: out, diff: [...write(' ', before), ...write('-', out), ...write('+', put), ...write(' ', after)] }
}

/** What a table shows of a line: only the expression, when it is one of an approval. */
function short(line: string): string {
  const expression = /\bwhen: ("(?:[^"\\]|\\.)*")/.exec(line)?.[1]
  const text = expression === undefined ? line : (JSON.parse(expression) as string)
  return text.length > 90 ? `${text.slice(0, 60)}...` : text
}
const inTable = (text: string) => text.replaceAll('|', '\\|').replace(/\s+/g, ' ')
/** Braces and stars of a sentence are no marks of the page. */
const sentence = (text: string) => text.replaceAll('<', '&lt;').replaceAll('*', '\\*')

function ofGroup(group: CodeGroup): string {
  const codes = Object.entries(CODES).filter(([, info]) => info.group === group)
  return codes
    .map(([code, { says, why, severity }]) => {
      const { finding, file, diff } = shown(EXAMPLES.find((example) => example.code === code)!)
      return `### ${code}

${severity === 'warning' ? '**A warning.** ' : ''}${says} ${why}

\`${file}\`, where \`-\` is wrong and \`+\` is right:

\`\`\`diff
${diff.join('\n')}
\`\`\`

- **The check says:** ${sentence(finding.message)}
- **Repair:** ${sentence(finding.fix)}`
    })
    .join('\n\n')
}

function table(says: Readonly<Record<string, string>>, examples: readonly Example[]): string {
  const rows = Object.entries(says).map(([code, sentenceOfCode]) => {
    const { finding, wrong } = shown(examples.find((example) => example.code === code)!)
    const line = wrong.map((text) => text.trim()).filter((text) => text !== '')[0]
    const such = line === undefined ? 'a field that was taken out' : `\`${short(line)}\``
    return `| \`${code}\` | ${inTable(sentenceOfCode)} | ${inTable(such)} | ${inTable(sentence(`${finding.message} ${finding.fix}`))} |`
  })
  return ['| Code | What is wrong | Such as | The check says |', '| --- | --- | --- | --- |', ...rows].join('\n')
}

/** The page with everything between its marks written again. */
export function writtenPage(text: string): string {
  return text.replace(/(<!-- codes: ([a-z]+) -->\n)[\s\S]*?(<!-- end -->)/g, (_, start: string, name: string, end: string) => {
    const content = name === 'files' ? table(FILE_CODES, FILE_EXAMPLES) : name === 'expressions' ? table(EXPRESSION_CODES, EXPRESSION_EXAMPLES) : ofGroup(name as CodeGroup)
    return `${start}\n${content}\n\n${end}`
  })
}

export const readPage = () => readFileSync(page, 'utf8').replaceAll('\r\n', '\n')
export const GROUPS_ON_PAGE = [...Object.keys(CODE_GROUPS), 'files', 'expressions']

if (import.meta.main) {
  const before = readPage()
  const after = writtenPage(before)
  if (process.argv.includes('--check')) {
    if (before !== after) {
      console.error('docs/agents/checks.md is old. Run: bun packages/agent-spec/scripts/checks-page.ts')
      process.exit(1)
    }
    console.log('The page is up to date.')
  } else {
    writeFileSync(page, after)
    console.log(before === after ? 'Nothing changed.' : 'Written: docs/agents/checks.md')
  }
}
