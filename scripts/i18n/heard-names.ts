/**
 * The name that a screen reader says holds the words that stand on a button (WCAG 2.5.3, "Label in Name"), in every language.
 *
 * "End" on the page and "End: this phone" for the ear is right. In another language the same pair was once "Beenden" and "Ende: dieses Telefon": somebody who says
 * "press Beenden" to their computer then reaches nothing. English decides which pairs count: where the English name holds the English words, each translation does.
 * `translate.ts` sends such a name back to the model, and `check-translations.ts` refuses it (docs/translations.md).
 */
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { pluralOf, withoutPlural } from '../../packages/shared/src/i18n/translation-check'
import { ROOT } from './scope'

type Messages = Readonly<Record<string, string>>
const PAGES = ['apps/web/src', 'packages/app-ui/src', 'packages/ui/src']
const PRESSED = /^(?:button|a|summary|Link|Button|[A-Z]\w*(?:Button|Link|Item|Trigger|Chip|Tab))$/

/** What is compared: letters, digits and the names of variables. */
const heard = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/<[^>]+>/g, '').replace(/[^\p{L}\p{N}\p{M}{}]+/gu, ' ').trim()
/**
 * As whole words: somebody who says "Ende" does not reach "beenden". A script that writes without spaces has no such border, and neither has a variable, whose
 * value stands there.
 */
export function holds(name: string, shown: string): boolean {
  const said = heard(name), words = heard(shown)
  const isWord = (letter: string | undefined) => letter !== undefined && /[\p{Script=Latin}\p{N}]/u.test(letter)
  for (let at = said.indexOf(words); at !== -1; at = said.indexOf(words, at + 1)) {
    if (!(isWord(said[at - 1]) && isWord(words[0])) && !(isWord(said[at + words.length]) && isWord(words.at(-1)))) return true
  }
  return false
}

/** A text may have a form for each number, and all of them are meant. */
function formsOf(messages: Messages, key: string): string[] {
  if (messages[key] !== undefined) return [key]
  return ['zero', 'one', 'two', 'few', 'many', 'other'].map((form) => `${key}_${form}`).filter((form) => messages[form] !== undefined)
}

interface Said { key: string; when: Record<string, boolean> }

/** Each name of a button in this file with the texts that stand on the button: [name, text]. */
export function namesIn(code: string, english: Messages): Array<[string, string]> {
  const file = ts.createSourceFile('page.tsx', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  /** What `const P = '…'` says where this name stands: in the function around it, or in the file. */
  const constantAt = (name: ts.Identifier): string | null => {
    for (let around: ts.Node = name.parent; around; around = around.parent) {
      if (!ts.isBlock(around) && !ts.isSourceFile(around)) continue
      for (const statement of around.statements) if (ts.isVariableStatement(statement)) for (const one of statement.declarationList.declarations) {
        if (ts.isIdentifier(one.name) && one.name.text === name.text) return one.initializer && one.initializer !== name ? textOf(one.initializer) : null
      }
    }
    return null
  }
  const textOf = (node: ts.Node): string | null => {
    if (ts.isAsExpression(node)) return textOf(node.expression)
    if (ts.isStringLiteralLike(node)) return node.text
    if (ts.isIdentifier(node)) return constantAt(node)
    if (!ts.isTemplateExpression(node)) return null
    let text = node.head.text
    for (const { expression, literal } of node.templateSpans) {
      const part = textOf(expression)
      if (part === null) return null
      text += part + literal.text
    }
    return text
  }
  /** The texts in a piece of the page, each with the questions that decide whether it is shown. */
  const textsIn = (node: ts.Node, skip: (node: ts.Node) => boolean = () => false): Said[] => {
    const said: Said[] = []
    const look = (one: ts.Node, when: Said['when']): void => {
      if (skip(one)) return
      if (ts.isConditionalExpression(one)) {
        const question = one.condition.getText()
        look(one.condition, when)
        look(one.whenTrue, { ...when, [question]: true })
        look(one.whenFalse, { ...when, [question]: false })
        return
      }
      const key = ts.isStringLiteralLike(one) || ts.isTemplateExpression(one) ? textOf(one) : null
      if (key !== null && formsOf(english, key).length > 0) said.push({ key, when })
      ts.forEachChild(one, (child) => look(child, when))
    }
    look(node, {})
    return said
  }
  const together = (one: Said, other: Said): boolean => Object.entries(one.when).every(([question, answer]) => (other.when[question] ?? answer) === answer)
  const notSeen = (node: ts.Node): boolean => ts.isJsxAttribute(node) || (ts.isJsxElement(node) && /\bsr-only\b|aria-hidden/.test(node.openingElement.getText()))
  const found: Array<[string, string]> = []
  const look = (node: ts.Node): void => {
    if (ts.isJsxElement(node) && PRESSED.test(node.openingElement.tagName.getText())) {
      const label = node.openingElement.attributes.properties.find((one): one is ts.JsxAttribute => ts.isJsxAttribute(one) && one.name.getText() === 'aria-label')
      if (label?.initializer) {
        const shown = node.children.flatMap((child) => textsIn(child, notSeen))
        for (const name of textsIn(label.initializer)) for (const text of shown) if (together(name, text)) found.push([name.key, text.key])
      }
    }
    ts.forEachChild(node, look)
  }
  look(file)
  return found
}

/** For each name the texts that it holds in English, for whole keys (`…_one`): a translation of the name holds their translations. */
export function shownBeside(english: Messages, pairs: Iterable<readonly [string, string]>): Map<string, Set<string>> {
  const beside = new Map<string, Set<string>>()
  for (const [name, text] of pairs) for (const named of formsOf(english, name)) for (const shown of formsOf(english, text)) {
    const [one, other] = [pluralOf(named), pluralOf(shown)]
    if (one !== null && other !== null && one !== other) continue
    if (heard(english[shown]!) === '' || !holds(english[named]!, english[shown]!)) continue
    beside.set(named, (beside.get(named) ?? new Set()).add(shown))
  }
  return beside
}

export function namesOfPages(english: Messages, root = ROOT): Map<string, Set<string>> {
  const pairs: Array<[string, string]> = []
  for (const folder of PAGES) for (const path of new Glob('**/*.tsx').scanSync({ cwd: resolve(root, folder) })) {
    if (/(?:^|[\\/])__tests__[\\/]|\.test\.tsx$/.test(path)) continue
    const code = readFileSync(resolve(root, folder, path), 'utf8')
    if (code.includes('aria-label')) pairs.push(...namesIn(code, english))
  }
  return shownBeside(english, pairs)
}

/** What is wrong with this translation of a name, for whoever translates it. `key` may be a form that English does not have (`…_many`). */
export function nameProblem(beside: ReadonlyMap<string, ReadonlySet<string>>, key: string, text: string, messages: Messages): string | null {
  const other = `${withoutPlural(key)}_other`
  for (const shown of beside.get(key) ?? beside.get(other) ?? []) {
    const own = pluralOf(shown) === null ? shown : `${withoutPlural(shown)}_${pluralOf(key) ?? 'other'}`
    const said = messages[own] ?? messages[shown]
    if (said !== undefined && !holds(text, said)) return `A screen reader says it for a button on which "${said}" stands: these words must be in it as they are.`
  }
  return null
}
