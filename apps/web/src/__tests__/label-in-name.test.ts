/**
 * A button that shows words has these words, in this order, in its name (WCAG 2.5.3, Label in Name): a person who
 * controls the app by voice says what they read. `aria-label="Open Report when needed"` on a button that shows "Open when
 * needed" cannot be pressed that way; "Open when needed: Report" can.
 *
 * axe checks the same on the pages the browser tests open. This reads the source instead, so that it sees every button of
 * the web app, in each state its conditions give it. What it cannot know (a value of a variable) it takes for right.
 */
import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const SRC = join(import.meta.dir, '..')
const texts = en as Record<string, string>
const PRESSED = /^(a|button|summary)$|(Button|Link|Tab|MenuItem|Trigger)$/
/** A part of a text that only the running app knows. */
const ANY = '\u0000'

/** The words of a text, as axe compares them: without case, signs and what stands in brackets. */
const wordsOf = (text: string): string[] => text.normalize('NFKD').replace(/\([^()]*\)/g, ' ').replace(/[^\p{L}\p{N}\u0000]+/gu, ' ').toLowerCase().split(' ').filter(Boolean)

/** Whether `name` has the words of `shown` one after the other. An unknown part of either fits anything. */
export function isNamedAsShown(shown: string, name: string): boolean {
  const said = wordsOf(name)
  const parts = shown.split(ANY).map(wordsOf).filter((part) => part.length > 0)
  return parts.every((part) => said.some((_, i) => i + part.length <= said.length && part.every((word, j) => said[i + j] === word || said[i + j]!.includes(ANY))) || (said.length > 0 && said.every((word) => word === ANY)))
}

type Conditions = Map<string, boolean>

/** The condition without its `!`, and whether it had one. */
function conditionOf(node: ts.Expression): { text: string; negated: boolean } {
  let at = node
  let negated = false
  for (;;) {
    if (ts.isParenthesizedExpression(at)) at = at.expression
    else if (ts.isPrefixUnaryExpression(at) && at.operator === ts.SyntaxKind.ExclamationToken) {
      at = at.operand as ts.Expression
      negated = !negated
    } else return { text: at.getText().replace(/\s+/g, ' '), negated }
  }
}

/** What `node` says under these conditions: a text with `ANY` for what is not known here, or null for nothing at all. */
function said(node: ts.Node, given: Conditions, asked: Set<string>): string | null {
  const holds = (condition: ts.Expression) => {
    const { text, negated } = conditionOf(condition)
    asked.add(text)
    return (given.get(text) ?? true) !== negated
  }
  const of = (n: ts.Node) => said(n, given, asked)
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isJsxText(node)) return node.text
  if (ts.isParenthesizedExpression(node)) return of(node.expression)
  if (ts.isJsxExpression(node)) return node.expression ? of(node.expression) : null
  if (node.kind === ts.SyntaxKind.NullKeyword || node.kind === ts.SyntaxKind.FalseKeyword || (ts.isIdentifier(node) && node.text === 'undefined')) return null
  if (ts.isConditionalExpression(node)) return of(holds(node.condition) ? node.whenTrue : node.whenFalse)
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return holds(node.left) ? of(node.right) : null
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((span) => (of(span.expression) ?? '') + span.literal.text).join('')
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 't' && node.arguments[0]) {
    const key = of(node.arguments[0])
    const text = key === null ? undefined : texts[key]
    if (text === undefined) return ANY
    const values = new Map<string, string>()
    if (node.arguments[1] && ts.isObjectLiteralExpression(node.arguments[1])) {
      for (const p of node.arguments[1].properties) if (ts.isPropertyAssignment(p)) values.set(p.name.getText(), of(p.initializer) ?? ANY)
    }
    return text.replace(/\{\{\s*(\w+)[^}]*\}\}/g, (_, name: string) => values.get(name) ?? ANY)
  }
  if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
    if (ts.isJsxElement(node) && /aria-hidden|sr-only|\bhidden\b/.test(node.openingElement.attributes.getText())) return null
    return node.children.map((child) => of(child) ?? '').join(' ')
  }
  if (ts.isJsxSelfClosingElement(node)) return null
  return ANY
}

/** The buttons of a file whose name does not hold what they show: line, what is shown, the name. */
export function badlyNamed(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const look = (node: ts.Node): void => {
    if (ts.isJsxElement(node) && PRESSED.test(node.openingElement.tagName.getText())) {
      const label = node.openingElement.attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === 'aria-label')?.initializer
      if (label) {
        const asked = new Set<string>()
        const both = (given: Conditions) => [node.children.map((child) => said(child, given, asked) ?? '').join(' '), said(label, given, asked)] as const
        both(new Map())
        // Each condition inside another one is met on the way: two rounds find those that stand in the first ones' other branch
        for (let round = 0; round < 2; round++) for (const c of [...asked].slice(0, 6)) both(new Map([[c, false]]))
        const conditions = [...asked].slice(0, 6)
        for (let mask = 0; mask < 1 << conditions.length; mask++) {
          const [shown, name] = both(new Map(conditions.map((c, i) => [c, (mask & (1 << i)) === 0])))
          // "Saving…" while it works: nobody presses it then
          if (name === null || /^\s*\p{L}+ing\b.*(…|\.\.\.)\s*$/su.test(shown) || isNamedAsShown(shown, name)) continue
          const line = tree.getLineAndCharacterOfPosition(node.getStart()).line + 1
          found.push(`${file}:${line} shows "${shown.replaceAll(ANY, '*').replace(/\s+/g, ' ').trim()}" and is named "${name.replaceAll(ANY, '*')}"`)
        }
      }
    }
    ts.forEachChild(node, look)
  }
  look(tree)
  return [...new Set(found)]
}

describe('the name of a button has the words it shows', () => {
  test('the check: words in between, another order and another state are found; a value that is not known is not', () => {
    const at = (jsx: string) => badlyNamed('x.tsx', `const x = ${jsx}`).map((line) => line.replace(/^x\.tsx:1 /, ''))
    expect(at('<button aria-label="Open Report when needed">Open when needed</button>')).toEqual(['shows "Open when needed" and is named "Open Report when needed"'])
    expect(at('<button aria-label="Open when needed: Report"><Icon aria-hidden="true" />Open when needed</button>')).toEqual([])
    expect(at("<SecondaryButton aria-label={open ? 'Hide files' : 'Show the files'}>{open ? 'Hide files' : 'Show files'}</SecondaryButton>")).toEqual(['shows "Show files" and is named "Show the files"'])
    expect(at("<button aria-label={done ? undefined : `Remove ${name}`}>{busy ? 'Removing…' : 'Remove'}</button>")).toEqual([])
    expect(at('<button aria-label={`Remove ${name}`}>{name}</button>')).toEqual([])
    expect(at('<button aria-label="Close">×</button>')).toEqual([])
  })

  test('every button of the web app', () => {
    const found = [...new Glob('**/*.tsx').scanSync(SRC)].filter((file) => !file.includes('__tests__')).sort()
      .flatMap((file) => {
        const source = readFileSync(join(SRC, file), 'utf8')
        return source.includes('aria-label') ? badlyNamed(file, source) : []
      })
    expect(found).toEqual([])
  }, 60_000)
})
