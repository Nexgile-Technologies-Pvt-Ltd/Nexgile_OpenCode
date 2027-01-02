/**
 * Enter on the keyboard of a phone. Chrome on Android gives Enter in a field to the page only where nothing else can be
 * filled in behind it. Where another field follows, its key says "Next" and moves there, and the page hears nothing: the
 * name is not added, the choice not taken. A field that says what its Enter does (`enterKeyHint`) always gets it
 * (`ImeAdapterImpl.performEditorAction` and `ImeUtils.getImeAction` of Chromium).
 *
 * So a field of one line that listens to Enter itself has an `enterKeyHint`: `done` for what is taken or saved, `search`,
 * `go` for an address, `send`. A field that only belongs to a form needs none: "Next" is right there. `type="search"` has
 * its own key.
 *
 * In a box of several lines Enter starts a new one, and its key shows that. Where it sends, with Shift for a new line, somebody on a phone who wants to
 * go on in the next line would send half a message: that key says `send` (or `done`), too.
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'
import ts from 'typescript'

const ROOT = join(import.meta.dir, '../../../..')
const PLACES = ['apps/web/src', 'apps/agent-console/src', 'packages/ui/src', 'packages/app-ui/src']
const FIELD = /^(input|Input|TextField)$/
const BOX = /^(textarea|RichTextInput)$/
/** Enter without Shift does something in a box of several lines. */
const SENDS = /[!=]== 'Enter'[^\n]*\bshiftKey|sendsMessage\(/
const NO_KEYBOARD = /\b(search|checkbox|radio|file|date|time|month|range|color)\b/

/** The fields of a source that listen to Enter and do not say so to the keyboard, by line. */
function silentFields(path: string, text: string): number[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: number[] = []
  const bodies = new Map<string, string>()
  const lineOf = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart()).line + 1
  const walk = (node: ts.Node): void => {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && FIELD.test(node.tagName.getText())) {
      const attributes = new Map(node.attributes.properties.filter(ts.isJsxAttribute).map((a) => [a.name.getText(), a.initializer?.getText() ?? '']))
      const keys = attributes.get('onKeyDown')
      // a function written here that asks for other keys alone, such as Escape, is not meant; a named one may be
      const isMeant = keys !== undefined && (!keys.includes('=>') || /Enter|\w+\((e|event)\b/.test(keys))
      if (isMeant && !attributes.has('enterKeyHint') && !NO_KEYBOARD.test(attributes.get('type') ?? '')) found.push(lineOf(node))
    }
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && BOX.test(node.tagName.getText())) {
      const attributes = new Map(node.attributes.properties.filter(ts.isJsxAttribute).map((a) => [a.name.getText(), a.initializer?.getText() ?? '']))
      const keys = attributes.get('onKeyDown') ?? ''
      const name = /^\{(\w+)\}$/.exec(keys)?.[1]
      const does = name === undefined ? keys : (bodies.get(name) ?? '')
      if (SENDS.test(does) && !attributes.has('enterKeyHint')) found.push(lineOf(node))
    }
    // a field that is made without React
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && /\.type$/.test(node.left.getText()) && ts.isStringLiteral(node.right) && node.right.text === 'text' && !text.includes('.enterKeyHint =')) found.push(lineOf(node))
    ts.forEachChild(node, walk)
  }
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) bodies.set(node.name.text, node.initializer.getText())
    else if (ts.isFunctionDeclaration(node) && node.name) bodies.set(node.name.text, node.getText())
    ts.forEachChild(node, collect)
  }
  collect(source)
  walk(source)
  return found
}

test('a field that listens to Enter says to the keyboard of a phone what its Enter does', async () => {
  const silent: string[] = []
  let files = 0
  for (const place of PLACES) {
    for await (const path of new Bun.Glob('**/*.{ts,tsx}').scan(join(ROOT, place))) {
      const file = `${place}/${path.replaceAll('\\', '/')}`
      if (/(^|\/)(__tests__|playground)\//.test(file)) continue
      const text = await Bun.file(join(ROOT, file)).text()
      files++
      if (/onKeyDown|createElement\('input'\)/.test(text)) silent.push(...silentFields(file, text).map((line) => `${file}:${line}`))
    }
  }
  expect(silent).toEqual([])
  expect(files).toBeGreaterThan(1_500)
}, 60_000)

test.each([
  [`<input onKeyDown={(e) => e.key === 'Enter' && add()} />`, 1],
  [`<TextField onKeyDown={onKey} />`, 1],
  [`<input onKeyDown={(event) => onKey(event, index)} />`, 1],
  [`<input enterKeyHint="done" onKeyDown={onKey} />`, 0],
  [`<input type="search" onKeyDown={onKey} />`, 0],
  [`<input onKeyDown={(e) => { if (e.key === 'Escape') close() }} />`, 0],
  [`<form onSubmit={send}><input /></form>`, 0],
  [`const field = document.createElement('input'); field.type = 'text'`, 1],
  [`<textarea onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) send() }} />`, 1],
  [`function Box() { const press = (e) => { if (e.key !== 'Enter' || e.shiftKey) return; send() }; return <textarea onKeyDown={press} /> }`, 1],
  [`<textarea enterKeyHint="send" onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) send() }} />`, 0],
  [`<textarea onKeyDown={(e) => { if (e.key === 'Enter' && e.ctrlKey) send() }} />`, 0],
])('%s', (source, count) => {
  expect(silentFields('field.tsx', source)).toHaveLength(count)
})
