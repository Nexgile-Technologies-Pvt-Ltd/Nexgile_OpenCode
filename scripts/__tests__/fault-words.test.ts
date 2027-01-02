/**
 * A field that is marked as wrong names the words that say why. `aria-invalid` alone is read out as "invalid entry", and whoever does not see the red line under the field
 * hears nothing more. The same words tell `@nexgile/ui/refused-field` what it has to bring into the window (#2526).
 *
 * They stand in the `aria-describedby` of the field, or in that of the group it belongs to: a `fieldset` of boxes to tick, or `Choices` of the Console.
 */
import { expect, test } from 'bun:test'
import { join, resolve } from 'node:path'
import ts from 'typescript'

const root = resolve(import.meta.dir, '../..')
const SOURCES = ['apps/web/src', 'apps/agent-console/src', 'packages/ui/src', 'packages/app-ui/src']
/** Not a part of a product: the tests and the page that shows the parts to us. */
const LEFT_OUT = /__tests__|\/renderer\/playground\//
/** Parts that draw a group and name its words themselves. */
const GROUPS = new Set(['Choices'])
/** A field in a part of its own, which only ever stands in a group that names the words. How many there are in the file. */
const IN_A_GROUP: Readonly<Record<string, number>> = {
  'apps/web/src/studio/judges/JudgeForm.tsx': 1, // Check
  'apps/agent-console/src/models/pages/FactsDialogs.tsx': 1, // two amounts, in the Choices of the price and in those of the limits
  'apps/agent-console/src/schedules/pages/WhenFields.tsx': 3, // the hours, Days, OfDay
}

type Tag = ts.JsxOpeningElement | ts.JsxSelfClosingElement
const isTag = (node: ts.Node): node is Tag => ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)
const has = (tag: Tag, name: string): boolean => tag.attributes.properties.some((one) => ts.isJsxAttribute(one) && one.name.getText() === name)
/** `{...shared}`: what it holds is written where it is made, `aria-invalid` and the words together. */
const isSpread = (tag: Tag): boolean => tag.attributes.properties.some((one) => ts.isJsxSpreadAttribute(one) && /^(?:ids|shared|given|wrong)$/.test(one.expression.getText()))

function isInGroup(tag: Tag): boolean {
  for (let one: ts.Node = tag.parent; !ts.isSourceFile(one); one = one.parent) {
    if (!ts.isJsxElement(one) || one.openingElement === tag) continue
    const around = one.openingElement
    const name = around.tagName.getText()
    if (GROUPS.has(name)) return true
    if (has(around, 'aria-describedby') && (name === 'fieldset' || has(around, 'role'))) return true
  }
  return false
}

/** The lines of the fields that are marked as wrong and do not say why. */
function withoutWords(text: string): number[] {
  const source = ts.createSourceFile('form.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const lines: number[] = []
  const look = (node: ts.Node): void => {
    if (isTag(node) && has(node, 'aria-invalid') && !has(node, 'aria-describedby') && !isSpread(node) && !isInGroup(node)) lines.push(source.getLineAndCharacterOfPosition(node.getStart()).line + 1)
    ts.forEachChild(node, look)
  }
  look(source)
  return lines
}

test('the check finds a field without words, and leaves the others', () => {
  expect(withoutWords('const a = <input aria-invalid={isWrong} />')).toEqual([1])
  expect(withoutWords('const a = <div aria-describedby="x"><input aria-invalid={isWrong} /></div>')).toEqual([1])
  expect(withoutWords('const a = <input {...more} aria-invalid={isWrong} />')).toEqual([1])
  expect(withoutWords('const a = <input aria-invalid={isWrong} aria-describedby={`${id}-problem`} />')).toEqual([])
  expect(withoutWords('const a = <input {...shared} aria-invalid={isWrong} />')).toEqual([])
  expect(withoutWords('const a = <fieldset aria-describedby="x"><label><input type="checkbox" aria-invalid={isWrong} /></label></fieldset>')).toEqual([])
  expect(withoutWords('const a = <Choices field="price" error={wrong}><input aria-invalid={isWrong} /></Choices>')).toEqual([])
})

test('every field that is marked as wrong names the words that say why', async () => {
  const found: string[] = []
  for (const folder of SOURCES) {
    for await (const file of new Bun.Glob('**/*.tsx').scan({ cwd: join(root, folder) })) {
      const path = `${folder}/${file.replaceAll('\\', '/')}`
      if (LEFT_OUT.test(path)) continue
      const text = await Bun.file(join(root, path)).text()
      const lines = text.includes('aria-invalid') ? withoutWords(text) : []
      if (lines.length !== (IN_A_GROUP[path] ?? 0)) found.push(...lines.map((line) => `${path}:${line}`), ...(lines.length === 0 ? [`${path}: take it out of IN_A_GROUP`] : []))
    }
  }
  expect(found.sort()).toEqual([])
})
