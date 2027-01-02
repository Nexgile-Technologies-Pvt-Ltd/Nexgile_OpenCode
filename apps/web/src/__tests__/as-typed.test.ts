/**
 * A field for a code in letters of one width, such as a path, a command, a pattern or the name of a column, says `spellCheck={false}`. Then no red line stands
 * under it, and the keyboard of a phone neither begins it with a capital letter nor puts another word in its place (`@nexgile/ui/as-typed`). A rule that
 * somebody writes on a phone for `delete_order` held nothing otherwise: it said `Delete_order`.
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'
import ts from 'typescript'

const ROOT = join(import.meta.dir, '../../../..')
const PLACES = ['apps/web/src', 'apps/agent-console/src', 'packages/ui/src', 'packages/app-ui/src']
const FIELD = /^(input|Input|TextField|textarea|Textarea)$/
const ONE_WIDTH = /mono|MONO/
const NO_LETTERS = /number|password|date|time|month|file|checkbox|radio|search|color|range/
/** Sentences, written in Markdown: there a mistake is shown, and a capital letter is right. */
const SENTENCES = [
  'apps/web/src/studio/texts/TextForm.tsx', 'apps/web/src/studio/skills/SkillFormPage.tsx', 'apps/web/src/cloud/wiki/WikiEdit.tsx', 'apps/web/src/specs/programmes/ProgrammeWeekPage.tsx',
  'apps/web/src/specs/knowledge/KnowledgePanel.tsx', 'apps/web/src/specs/tests/TestBugPage.tsx', 'apps/web/src/specs/tests/TestCasePage.tsx', 'apps/web/src/specs/repo/ConflictView.tsx',
  'apps/web/src/specs/items/item-pieces.tsx', 'apps/web/src/specs/feedback/theme-fields.tsx', 'apps/web/src/specs/quality/EntryDialog.tsx',
  'packages/app-ui/src/renderer/components/app-shell/SteeringListPanel.tsx', 'packages/app-ui/src/renderer/components/app-shell/input/NewCustomAgentDialog.tsx',
]

/** The fields of a source for a code that say nothing of it, by line. */
function corrected(text: string): number[] {
  const source = ts.createSourceFile('field.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: number[] = []
  // what several fields share, and `PLAIN` of the Console: everything that a field for a code says, in one
  const shared = new Set(['PLAIN'])
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && /^\{[^]*\bspellCheck: false\b/.test(node.initializer?.getText() ?? '')) shared.add(node.name.getText())
    ts.forEachChild(node, collect)
  }
  collect(source)
  const walk = (node: ts.Node): void => {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && FIELD.test(node.tagName.getText())) {
      const all = node.attributes.properties
      const attributes = new Map(all.filter(ts.isJsxAttribute).map((one) => [one.name.getText(), one.initializer?.getText() ?? '']))
      const saysAll = all.some((one) => ts.isJsxSpreadAttribute(one) && shared.has(one.expression.getText()))
      const isCode = ONE_WIDTH.test(attributes.get('className') ?? '') && !NO_LETTERS.test(attributes.get('type') ?? '') && !/numeric|decimal/.test(attributes.get('inputMode') ?? '')
      if (isCode && !saysAll && !attributes.has('spellCheck') && !attributes.has('readOnly')) found.push(source.getLineAndCharacterOfPosition(node.getStart()).line + 1)
    }
    ts.forEachChild(node, walk)
  }
  walk(source)
  return found
}

test('no keyboard corrects a code', async () => {
  const found: string[] = []
  const sentences = new Set<string>()
  for (const place of PLACES) {
    for await (const path of new Bun.Glob('**/*.tsx').scan(join(ROOT, place))) {
      const file = `${place}/${path.replaceAll('\\', '/')}`
      if (/(^|\/)(__tests__|playground)\//.test(file)) continue
      const text = await Bun.file(join(ROOT, file)).text()
      if (!/<(input|Input|TextField|textarea|Textarea)\b/.test(text) || !ONE_WIDTH.test(text)) continue
      const lines = corrected(text)
      if (SENTENCES.includes(file)) { if (lines.length > 0) sentences.add(file) } else found.push(...lines.map((line) => `${file}:${line}`))
    }
  }
  expect(found).toEqual([])
  // whoever is no exception any more goes from the list
  expect([...sentences].sort()).toEqual([...SENTENCES].sort())
}, 60_000)

test.each([
  ['<input className="font-mono" />', 1],
  ['<textarea className={`${FIELD} font-mono`} />', 1],
  ['<input className={MONO} />', 1],
  ['<input className="font-mono" spellCheck={false} />', 0],
  ['<input {...shared} {...PLAIN} className={MONO} />', 0],
  ['const common = { id, spellCheck: false } as const; const field = <input {...common} className="font-mono" />', 0],
  ['const common = { id }; const field = <input {...common} className="font-mono" />', 1],
  ['<input className="font-mono" type="number" />', 0],
  ['<input className="font-mono" inputMode="numeric" />', 0],
  ['<input className="w-full" />', 0],
])('%s', (source, count) => {
  expect(corrected(source)).toHaveLength(count)
})
