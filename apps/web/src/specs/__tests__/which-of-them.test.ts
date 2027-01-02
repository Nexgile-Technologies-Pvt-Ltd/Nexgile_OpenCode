/**
 * In a list each entry has the same buttons and fields. Whoever sees the page knows which one is meant by where it stands, and whoever hears it jumps from one to the next: "Take it
 * back, button. Take it back, button." So what says the same in each entry also says which entry it is about: `aria-describedby` with the line that tells them apart, or an
 * `aria-label` with its name. Several of one entry can stand in a `role="group"` (or a form) that has its name instead. In a table the first cell of the row is read out with each
 * other one, and nothing has to be said twice. (Studio and the Console have the same test for what is pressed.)
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const SRC = join(import.meta.dir, '..')
const PRESSED = /Button$|^(button|ShellLink|a|summary)$/
/** What is filled in or chosen, and our parts that draw one with the words of their `label`. */
const FILLED = /(Field|Box|Composer|Selects?|Area|Input|Search|Switch|Check|Tick|Choice)$|^(input|select|textarea|Labelled|Upload\w+)$/
const TELLS = ['aria-describedby', 'aria-description', 'aria-label', 'aria-labelledby']

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => file.endsWith('.tsx') && !file.includes('__tests__'))

type Opening = ts.JsxOpeningElement | ts.JsxSelfClosingElement
const openingOf = (node: ts.Node): Opening | null => (ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null)
const tagOf = (opening: Opening): string => opening.tagName.getText()
/** `{t('key')}`, `{t(isOn ? 'key' : 'other')}`. */
const ALWAYS = /^\{t\((?:([^{}]+) \? '[^']+' : )?'[^']+'\)\}$/
const isMap = (node: ts.Node): node is ts.CallExpression => ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ['map', 'flatMap'].includes(node.expression.name.text)

/** The same words whatever the entry is. Not so `(['old', 'new']).map((side) => … t(side === 'old' ? 'its key' : 'the other'))`. */
function isSame(words: string | undefined, at: ts.Node): boolean {
  const found = words === undefined ? null : ALWAYS.exec(words)
  if (!found) return false
  for (let parent = at.parent; parent; parent = parent.parent) {
    const entry = isMap(parent) && parent.arguments[0] && ts.isArrowFunction(parent.arguments[0]) ? parent.arguments[0].parameters[0]?.name.getText() : undefined
    if (entry && (found[1] === entry || found[1]?.startsWith(`${entry} === `))) return false
  }
  return true
}
const valueOf = (opening: Opening, name: string): string | undefined => {
  const one = opening.attributes.properties.find((property) => property.name?.getText() === name)
  return one && ts.isJsxAttribute(one) ? (one.initializer?.getText() ?? '') : undefined
}
/** The line under a field that helps or says what is wrong: the same one in each entry. */
const HINT = /(hint|(?<!de)fault|error|problem)[^$]*$|^\{describedBy\(/i
/** Our own parts take the whole name as `name`. */
const tells = (opening: Opening): boolean => (/^[A-Z]/.test(tagOf(opening)) ? [...TELLS, 'name'] : TELLS).map((name) => valueOf(opening, name)).some((words) => words !== undefined && !isSame(words, opening) && !HINT.test(words))

/** What stands in it, without the sign that nobody hears. */
const wordsOf = (node: ts.JsxElement): string[] => node.children.map((child) => child.getText().trim()).filter((one) => one !== '' && !(one.startsWith('<') && one.includes('aria-hidden="true"')))

const isPressedAndSame = (node: ts.JsxElement): boolean => {
  const words = wordsOf(node)
  return PRESSED.test(tagOf(node.openingElement)) && !tells(node.openingElement) && words.length === 1 && isSame(words[0], node)
}

/** The field inside of it, or the one with the `id` that it names. */
function fieldOf(label: ts.JsxElement): Opening | null {
  const id = valueOf(label.openingElement, 'htmlFor')
  let found: Opening | null = null
  const look = (node: ts.Node): void => {
    const opening = openingOf(node)
    if (opening && node !== label && (id ? opening.attributes.properties.some((one) => one.getText() === `id=${id}`) : /^(input|select|textarea)$/.test(tagOf(opening)))) found ??= opening
    ts.forEachChild(node, look)
  }
  look(id ? (functionOf(label) ?? label.getSourceFile()) : label)
  return found
}

function functionOf(node: ts.Node): ts.FunctionDeclaration | null {
  for (let parent = node.parent; parent; parent = parent.parent) if (ts.isFunctionDeclaration(parent)) return parent
  return null
}

const isLabelAndSame = (node: ts.JsxElement): boolean => {
  if (tagOf(node.openingElement) !== 'label') return false
  const words = wordsOf(node).filter((one) => !/^<(input|select|textarea)\b/.test(one))
  if (words.length === 0 || !words.every((one) => isSame(one, node))) return false
  const field = fieldOf(node)
  return field === null || !tells(field)
}

/** A button with a sign only, a list to choose from, a part such as `Field`: the words stand in an attribute. */
const wordsInAttribute = (opening: Opening): string | undefined => (tells(opening) || !(PRESSED.test(tagOf(opening)) || FILLED.test(tagOf(opening))) ? undefined : ['aria-label', 'label'].map((name) => valueOf(opening, name)).find((words) => isSame(words, opening)))

/** What belongs together and has a name of its own. */
const isNamed = (node: ts.JsxElement): boolean => {
  const opening = node.openingElement
  if (tagOf(opening) === 'fieldset') return node.children.some((child) => openingOf(child)?.tagName.getText() === 'legend') || tells(opening)
  return tells(opening) && (tagOf(opening) === 'form' || opening.attributes.properties.some((one) => /^role="(radio)?group"$/.test(one.getText())))
}

/** Drawn once for each entry: inside of `.map(…)`, or in a part whose whole is an `<li>`. */
function isInEach(node: ts.Node): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isJsxElement(parent) && (['Row', 'tr'].includes(tagOf(parent.openingElement)) || isNamed(parent))) return false
    if (isMap(parent)) return true
    if (ts.isJsxElement(parent) && tagOf(parent.openingElement) === 'li' && !hasElementAbove(parent)) return true
    if (ts.isFunctionDeclaration(parent)) return false
  }
  return false
}
const hasElementAbove = (node: ts.Node): boolean => {
  for (let parent = node.parent; parent && !ts.isFunctionDeclaration(parent); parent = parent.parent) if (ts.isJsxElement(parent)) return true
  return false
}

/** They need not say it, and why. */
const SAME_PAGE = 'it leads to the same page wherever it stands'
const NEED_NOT: Readonly<Record<string, string>> = {
  "agent/chat/AskAgentPanel.tsx SecondaryButton {t('specs.agent.chat.askAgain')}": 'only the last answer has it',
  "agent/chat/AskAgentPanel.tsx a {t('specs.agent.chat.notReadLink')}": SAME_PAGE,
  "agent/chat/SummaryCard.tsx SecondaryButton {t('specs.agent.chat.summary.edit')}": 'a chat has one summary',
  "agent/chat/SummaryCard.tsx SecondaryButton {t('specs.agent.chat.summary.tryAgain')}": 'a chat has one summary',
  "comments/ThreadView.tsx CommentComposer {t('specs.comments.thread.editLabel')}": 'one comment is changed at a time',
  "expert-interviews/InterviewPage.tsx ShellLink {t('specs.ruleChecks.overview.title')}": SAME_PAGE,
  "outside-actions/OutsideListPage.tsx ShellLink {t('specs.outsideActions.hindered.openSettings')}": SAME_PAGE,
  "topics/TopicsPage.tsx ShellLink {t('specs.topics.askPeople')}": 'only the topics that are missing have it',
  "topics/TopicsPage.tsx ShellLink {t('specs.topics.seeIntegrationsLink')}": SAME_PAGE,
  "topics/TopicsPage.tsx ShellLink {t('specs.topics.seeQualityLink')}": SAME_PAGE,
  "word-changes/ChangeView.tsx SecondaryButton {t(kind === 'name' ? 'specs.wordChanges.follow.showNames' : 'specs.wordChanges.follow.showTests')}": 'the two say something different',
  "word-changes/ChangeView.tsx ShellLink {t('specs.wordChanges.follow.toCompare')}": 'there is one of it',
  "word-changes/ChangeView.tsx ShellLink {t('specs.wordChanges.follow.toTerms')}": 'there is one of it',
}

test('what is pressed or filled in in each entry of a list also says which entry it is about', () => {
  const silent: string[] = []
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(join(SRC, file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const visit = (node: ts.Node): void => {
      const opening = openingOf(node)
      const words = opening && (wordsInAttribute(opening) ?? (ts.isJsxElement(node) && (isPressedAndSame(node) || isLabelAndSame(node)) ? wordsOf(node).find((one) => ALWAYS.test(one)) : undefined))
      if (words && isInEach(node)) silent.push(`${file} ${tagOf(opening)} ${words}`)
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  expect(silent.toSorted()).toEqual(Object.keys(NEED_NOT))
  // it reads each part of Specs, and a computer with a lot to do is slow at that
}, 60_000)
