/**
 * In a list each entry has the same buttons and fields. Whoever sees the page knows which one is meant by where it stands, and whoever hears it jumps from button to button:
 * "Sign out, button. Sign out, button." So what is pressed or filled in and says the same in each entry also says which entry it is about: `aria-describedby` with the line that
 * tells them apart, an `aria-label` with its name, or a `role="group"` around the buttons of one entry, which has its name. In a table the first cell of the row is read out with
 * each other one, and nothing has to be said twice.
 *
 * This is the web app without its two largest parts: Studio has a test of its own (`studio/__tests__/which-of-them.test.ts`), and so has Specs.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const SRC = join(import.meta.dir, '..')
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => file.endsWith('.tsx') && !file.includes('__tests__') && !/^(?:studio|specs)\//.test(file))

type Opening = ts.JsxOpeningElement | ts.JsxSelfClosingElement
const openingOf = (node: ts.Node): Opening | null => (ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null)
const nameOf = (opening: Opening): string => opening.tagName.getText()
/** What an attribute holds as it is written, or null without it. */
function written(opening: Opening, name: string): string | null {
  const one = opening.attributes.properties.find((each) => each.name?.getText() === name)
  return one && ts.isJsxAttribute(one) ? one.initializer?.getText() ?? '' : null
}

/** `{t('key')}`, or one of two such words: the same whatever the entry is. */
const ALWAYS = /^\{t\((?:[\w.!]+ \? '[^']+' : )?'[^']+'(?: : '[^']+')?\)\}$/
const PRESSED = /^(?:button|a|summary|\w*(?:Button|Link))$/
/** They only show or hold something: nobody jumps to them by what they are. */
const NOT_FILLED_IN = new Set(['svg', 'ul', 'ol', 'dl', 'nav', 'span', 'div', 'section', 'optgroup'])
/** A button with words of its own, unless it is given others. */
const WITH_OWN_WORDS = new Set(['CopyLinkButton'])

/** What stands in it, without the sign that nobody hears. */
const wordsIn = (node: ts.JsxElement): string[] => node.children.map((child) => child.getText().trim())
  .filter((one) => one !== '' && !/^<[^>]*aria-hidden="true"/.test(one) && !/^\{[^<]*<\w+ [^>]*aria-hidden="true"[^<]*(?:<\w+ [^>]*aria-hidden="true"[^<]*)*\}$/.test(one))

/** The words of a button or a field that are the same in each entry, or null. */
function sameWords(node: ts.Node, opening: Opening): string | null {
  const tag = nameOf(opening)
  const label = written(opening, 'aria-label') ?? written(opening, 'label')
  if (label !== null) return ALWAYS.test(label) && !NOT_FILLED_IN.has(tag) ? label : null
  if (WITH_OWN_WORDS.has(tag)) return 'its own words'
  if (!PRESSED.test(tag) || !ts.isJsxElement(node)) return null
  const words = wordsIn(node)
  return words.length === 1 && ALWAYS.test(words[0]!) ? words[0]! : null
}

/** Buttons and fields that belong together, with a name of their own. */
const isNamedGroup = (opening: Opening): boolean => nameOf(opening) === 'fieldset'
  || ((nameOf(opening) === 'form' || written(opening, 'role') === '"group"') && ['aria-labelledby', 'aria-label'].some((name) => written(opening, name) !== null))

/** Drawn once for each entry: inside of `.map(…)`, or in a part whose whole is an `<li>`. */
function isInEach(node: ts.Node): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isJsxElement(parent) && (['Row', 'tr'].includes(nameOf(parent.openingElement)) || isNamedGroup(parent.openingElement))) return false
    if (ts.isCallExpression(parent) && ts.isPropertyAccessExpression(parent.expression) && ['map', 'flatMap'].includes(parent.expression.name.text)) return true
    if (ts.isJsxElement(parent) && nameOf(parent.openingElement) === 'li' && !hasElementAbove(parent)) return true
    if (ts.isFunctionDeclaration(parent)) return false
  }
  return false
}
function hasElementAbove(node: ts.Node): boolean {
  for (let parent = node.parent; parent && !ts.isFunctionDeclaration(parent); parent = parent.parent) if (ts.isJsxElement(parent)) return true
  return false
}

/** They need not say it, and why. */
const NEED_NOT: Readonly<Record<string, string>> = {
  "cloud/agents/DirectChat.tsx button {t('cloud.cowork.direct.goOn')}": 'only the last answer has it',
  "cloud/wiki/OneWiki.tsx SecondaryButton {t('web.wiki.edit.button')}": 'it is about the whole page and stands once, above its first piece',
  "settings/pages/MachineDetails.tsx LoadBar {t('web.settings.machines.columnLoad')}": 'nobody presses or fills it in, and it says whose load it is with its value',
}

/** The buttons and fields of a file that do not say which entry they are about. */
function silentIn(file: string, code: string): string[] {
  const silent: string[] = []
  const visit = (node: ts.Node): void => {
    const opening = openingOf(node)
    if (opening && written(opening, 'aria-describedby') === null && written(opening, 'aria-labelledby') === null && isInEach(node)) {
      const words = sameWords(node, opening)
      if (words !== null) silent.push(`${file} ${nameOf(opening)} ${words}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX))
  return silent
}

test('what is pressed or filled in in each entry of a list also says which entry it is about', () => {
  expect(files.length).toBeGreaterThan(300)
  expect(files.flatMap((file) => silentIn(file, readFileSync(join(SRC, file), 'utf8'))).toSorted()).toEqual(Object.keys(NEED_NOT))
  // it reads some hundred files, and a computer with a lot to do is slow at that
}, 60_000)

test('which entry it is about can be said in four ways, and without one of them it is found', () => {
  const inList = (entry: string): string[] => silentIn('a.tsx', `function List() { return <ul>{all.map((one) => <li key={one.id}>${entry}</li>)}</ul> }`)
  const words = "{t('a.remove')}"
  expect(inList(`<button onClick={go}>${words}</button>`)).toEqual([`a.tsx button ${words}`])
  expect(inList(`<DangerButton><X aria-hidden="true" />${words}</DangerButton>`)).toEqual([`a.tsx DangerButton ${words}`])
  expect(inList(`<SecondaryButton>{busy ? <Loader aria-hidden="true" /> : <X aria-hidden="true" />}${words}</SecondaryButton>`)).toEqual([`a.tsx SecondaryButton ${words}`])
  expect(inList(`<button aria-label=${words}><X aria-hidden="true" /></button>`)).toEqual([`a.tsx button ${words}`])
  expect(inList(`<TextField label=${words} value={one.name} />`)).toEqual([`a.tsx TextField ${words}`])
  expect(inList('<CopyLinkButton url={one.url} />')).toEqual(['a.tsx CopyLinkButton its own words'])
  expect(silentIn('a.tsx', `function Entry() { return <li><div><button>${words}</button></div></li> }`)).toEqual([`a.tsx button ${words}`])

  expect(inList(`<button aria-describedby={one.id}>${words}</button>`)).toEqual([])
  expect(inList("<button aria-label={t('a.removeOne', { name: one.name })}><X aria-hidden=\"true\" /></button>")).toEqual([])
  expect(inList(`<div role="group" aria-label={one.name}><button>${words}</button><CopyLinkButton /></div>`)).toEqual([])
  expect(inList(`<button>${words} {one.name}</button>`)).toEqual([])
  expect(silentIn('a.tsx', `function Table() { return all.map((one) => <tr><td>{one.name}</td><td><button>${words}</button></td></tr>) }`)).toEqual([])
  // a group without a name says nothing
  expect(inList(`<div role="group"><button>${words}</button></div>`)).toEqual([`a.tsx button ${words}`])
  // and a button beside the list is about the whole
  expect(silentIn('a.tsx', `function List() { return <><ul>{all.map((one) => <li>{one.name}</li>)}</ul><button>${words}</button></> }`)).toEqual([])
})
