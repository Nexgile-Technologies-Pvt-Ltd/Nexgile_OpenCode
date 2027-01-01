/**
 * In a list each entry has the same buttons. Whoever sees the page knows which one is meant by where it stands, and whoever hears it jumps from button to button: "Stop, button.
 * Stop, button." So a button or a link that says the same in each entry also says which entry it is about (docs/agents/console.md, "Buttons"): `aria-describedby` with the line
 * that tells them apart, or `of` and `named` of a `ReasonDialog`. In a table the first cell of the row is read out with each other one, and nothing has to be said twice.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const SRC = join(import.meta.dir, '../..')
const PRESSED = new Set(['Button', 'button', 'ReasonDialog', 'Link', 'LinkButton', 'a', 'summary'])
const TELLS = ['aria-describedby', 'aria-label', 'aria-labelledby', 'named', 'of']

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => file.endsWith('.tsx') && !file.includes('__tests__'))

type Opening = ts.JsxOpeningElement | ts.JsxSelfClosingElement
const openingOf = (node: ts.Node): Opening | null => (ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null)
const textOf = (attribute: ts.JsxAttributeLike | undefined): string | null => (attribute && ts.isJsxAttribute(attribute) ? (attribute.initializer?.getText() ?? null) : null)
/** `{t('key')}`: the same words whatever the entry is. */
const ALWAYS = /^\{t\((?:\w+ \? '[^']+' : )?'[^']+'(?: : '[^']+')?\)\}$/

function saysTheSame(node: ts.Node, opening: Opening): boolean {
  const { properties } = opening.attributes
  if (properties.some((one) => one.name !== undefined && TELLS.includes(one.name.getText()))) return false
  if (opening.tagName.getText() === 'ReasonDialog') return ALWAYS.test(textOf(properties.find((one) => one.name?.getText() === 'label')) ?? '')
  const words = ts.isJsxElement(node) ? node.children.map((child) => child.getText().trim()).filter(Boolean) : []
  return words.length === 1 && ALWAYS.test(words[0]!)
}

/** Buttons that belong together, with a name of their own. */
const isNamedGroup = ({ attributes: { properties } }: Opening): boolean => properties.some((one) => one.getText() === 'role="group"') && properties.some((one) => one.name !== undefined && TELLS.includes(one.name.getText()))

/** Drawn once for each entry: inside of `.map(…)`, or in a part whose whole is an `<li>`. */
function isInEach(node: ts.Node): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isJsxElement(parent) && (['Row', 'tr'].includes(parent.openingElement.tagName.getText()) || isNamedGroup(parent.openingElement))) return false
    if (ts.isCallExpression(parent) && ts.isPropertyAccessExpression(parent.expression) && ['map', 'flatMap'].includes(parent.expression.name.text)) return true
    if (ts.isJsxElement(parent) && parent.openingElement.tagName.getText() === 'li' && !openingAbove(parent)) return true
    if (ts.isFunctionDeclaration(parent)) return false
  }
  return false
}
const openingAbove = (node: ts.Node): boolean => {
  for (let parent = node.parent; parent && !ts.isFunctionDeclaration(parent); parent = parent.parent) if (ts.isJsxElement(parent)) return true
  return false
}

/** They need not say it, and why. */
const NEED_NOT: Readonly<Record<string, string>> = {
  "runs/ask/AskRuns.tsx Button {t('runs.ask.retry')}": 'only the newest question has it',
}

test('a button in each entry of a list also says which entry it is about', () => {
  const silent: string[] = []
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(join(SRC, file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const visit = (node: ts.Node): void => {
      const opening = openingOf(node)
      if (opening && PRESSED.has(opening.tagName.getText()) && saysTheSame(node, opening) && isInEach(node)) {
        const words = (opening.tagName.getText() === 'ReasonDialog' ? textOf(opening.attributes.properties.find((one) => one.name?.getText() === 'label')) : node.getText())!.match(/'([\w.]+)'/g)
        silent.push(`${file} ${opening.tagName.getText()} ${(node as ts.JsxElement).children?.map((c) => c.getText().trim()).filter(Boolean).join('') || words?.join(' ')}`)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  expect(silent.toSorted()).toEqual(Object.keys(NEED_NOT))
  // it reads each part of the Console, and a computer with a lot to do is slow at that
}, 60_000)
