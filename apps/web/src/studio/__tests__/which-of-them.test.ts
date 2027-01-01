/**
 * In a list each entry has the same buttons. Whoever sees the page knows which one is meant by where it stands, and whoever hears it jumps from button to button: "Take it out,
 * button. Take it out, button." So what is pressed and says the same in each entry also says which entry it is about: `aria-describedby` with the line that tells them apart, or an
 * `aria-label` with its name. Several buttons of one entry can stand in a `role="group"` that has its name instead. In a table the first cell of the row is read out with each
 * other one, and nothing has to be said twice. (The Console has the same test.)
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const SRC = join(import.meta.dir, '..')
const PRESSED = new Set(['PrimaryButton', 'SecondaryButton', 'DangerButton', 'button', 'ShellLink', 'a', 'summary'])
const TELLS = ['aria-describedby', 'aria-label', 'aria-labelledby']

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => file.endsWith('.tsx') && !file.includes('__tests__'))

type Opening = ts.JsxOpeningElement | ts.JsxSelfClosingElement
const openingOf = (node: ts.Node): Opening | null => (ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null)
/** `{t('key')}`: the same words whatever the entry is. */
const ALWAYS = /^\{t\((?:\w+ \? '[^']+' : )?'[^']+'(?: : '[^']+')?\)\}$/

/** What stands in it, without the sign that nobody hears. */
const wordsOf = (node: ts.Node): string[] => (ts.isJsxElement(node) ? node.children.map((child) => child.getText().trim()).filter((one) => one !== '' && !(one.startsWith('<') && one.includes('aria-hidden="true"'))) : [])

function saysTheSame(node: ts.Node, opening: Opening): boolean {
  const { properties } = opening.attributes
  if (properties.some((one) => one.name !== undefined && TELLS.includes(one.name.getText()))) return false
  const words = wordsOf(node)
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
  "edit/EditNotes.tsx SecondaryButton {t(takeTheirs ? 'studio.code.decide.takeTheirs' : 'studio.code.decide.keepMine')}": 'the two say something different',
  "runtimes/RuntimeCard.tsx ShellLink {t('studio.runtimes.hostedPage')}": 'it leads to the same page wherever it stands',
  "runtimes/RuntimeCard.tsx ShellLink {t('studio.runtimes.trialPage')}": 'it leads to the same page wherever it stands',
  "runtimes/RuntimeCard.tsx a {t('studio.runtimes.noTestsHow')}": 'it leads to the same page wherever it stands',
}

test('what is pressed in each entry of a list also says which entry it is about', () => {
  const silent: string[] = []
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(join(SRC, file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const visit = (node: ts.Node): void => {
      const opening = openingOf(node)
      if (opening && PRESSED.has(opening.tagName.getText()) && saysTheSame(node, opening) && isInEach(node)) {
        silent.push(`${file} ${opening.tagName.getText()} ${wordsOf(node).join('')}`)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  expect(silent.toSorted()).toEqual(Object.keys(NEED_NOT))
  // it reads each part of Studio, and a computer with a lot to do is slow at that
}, 60_000)
