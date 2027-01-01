/**
 * Whoever has put the finger or the mouse on the wrong thing goes off it before they let go, and nothing has happened (WCAG 2.5.2). So what is pressed
 * acts on the click, and not while the button is still down. In a list beside a field the press may keep the focus where it is, and nothing else:
 *
 *   onMouseDown={(event) => event.preventDefault()} onClick={() => choose(person)}
 *
 * This test reads every button, link and option of the Console, Studio, the web app and the parts that they share. What is pulled, or held down, is
 * in HELD with its reason.
 */
import { expect, test } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const ROOT = join(import.meta.dir, '../..')
const FOLDERS = ['apps/web/src', 'apps/agent-console/src', 'packages/app-ui/src', 'packages/ui/src', 'packages/agent-picture/src', 'packages/spec-editor/src']
const DOWN = new Set(['onMouseDown', 'onMouseDownCapture', 'onPointerDown', 'onPointerDownCapture', 'onTouchStart', 'onTouchStartCapture'])
const PRESSED_TAGS = new Set(['button', 'a', 'label', 'summary', 'Button', 'Link'])
const PRESSED_ROLES = new Set(['button', 'link', 'option', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'radio', 'checkbox', 'switch', 'treeitem'])
/** What a handler may do while the button is down: leave the focus, the chosen text and what lies around it alone. */
const KEEPS = new Set(['preventDefault', 'stopPropagation'])

/** They are pulled or held down; a press alone is heard by their onClick, or does nothing. */
const HELD: Record<string, string> = {
  'apps/agent-console/src/models/pages/ModelRows.tsx': 'the handle that pulls a model to another place',
  'apps/agent-console/src/runs/pages/RunColumns.tsx': 'the handle that pulls a column to another place',
  'apps/web/src/specs/design-map/FeatureTray.tsx': 'a feature that is pulled onto the map',
  'apps/web/src/specs/design-map/MapDrawing.tsx': 'a feature that is pulled to another place of the map',
  'apps/web/src/studio/notes/NoteCards.tsx': 'the handle that pulls a note to another place',
  'packages/app-ui/src/renderer/components/app-shell/input/VoiceInputButton.tsx': 'it listens for as long as it is held down, and a press alone switches it on',
  'packages/app-ui/src/renderer/components/ui/entity-row.tsx': 'the second button, before its menu opens, and the long press of a finger',
  'packages/app-ui/src/renderer/dictation/DictationBar.tsx': 'it listens for as long as it is held down, and a press alone switches it on',
  'packages/ui/src/components/artifacts/whiteboard/WhiteboardBoard.tsx': 'a card that is pulled over the board',
}

interface Found { file: string; line: number; text: string }

function nameOf(tag: ts.JsxTagNameExpression): string {
  return ts.isPropertyAccessExpression(tag) ? tag.name.text : tag.getText()
}

/** Every handler of a thing that is pressed which does more than keep the focus. */
export function actsWhileDown(file: string, source: string): Found[] {
  if (![...DOWN].some((name) => source.includes(name))) return []
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: Found[] = []
  const look = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute)
      const role = attributes.find((one) => one.name.getText() === 'role')?.initializer
      if (PRESSED_TAGS.has(nameOf(node.tagName)) || (role && ts.isStringLiteral(role) && PRESSED_ROLES.has(role.text))) {
        for (const one of attributes) {
          if (!DOWN.has(one.name.getText()) || !one.initializer || !ts.isJsxExpression(one.initializer) || !one.initializer.expression) continue
          if (doesMore(one.initializer.expression)) {
            found.push({ file, line: tree.getLineAndCharacterOfPosition(one.getStart()).line + 1, text: one.getText().replace(/\s+/g, ' ').slice(0, 120) })
          }
        }
      }
    }
    ts.forEachChild(node, look)
  }
  look(tree)
  return found
}

function doesMore(handler: ts.Expression): boolean {
  // a function of another name: this test does not see what it does
  if (!ts.isArrowFunction(handler) && !ts.isFunctionExpression(handler)) return true
  let more = false
  const look = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && !(ts.isPropertyAccessExpression(node.expression) && KEEPS.has(node.expression.name.text))) more = true
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) more = true
    ts.forEachChild(node, look)
  }
  look(handler.body)
  return more
}

test('what is pressed acts when it is let go', () => {
  const found = FOLDERS.flatMap((folder) => [...new Glob('**/*.tsx').scanSync(join(ROOT, folder))]
    .filter((path) => !/__tests__|playground/.test(path))
    .flatMap((path) => actsWhileDown(`${folder}/${path.replaceAll('\\', '/')}`, readFileSync(join(ROOT, folder, path), 'utf8'))))
  expect(found.filter(({ file }) => !(file in HELD)).map(({ file, line, text }) => `${file}:${line} ${text}`)).toEqual([])
  // nothing stays in the list after it was changed
  expect(Object.keys(HELD).filter((file) => !found.some((one) => one.file === file))).toEqual([])
})

test('this test sees what it looks for', () => {
  const lines = (source: string): number => actsWhileDown('made-up.tsx', `const page = <ul>${source}</ul>`).length
  expect(lines('<li role="option" onMouseDown={(event) => { event.preventDefault(); choose(person) }}>Ada</li>')).toBe(1)
  expect(lines('<button onPointerDown={start}>Ada</button>')).toBe(1)
  expect(lines('<button onMouseDown={() => { held.current = true }}>Ada</button>')).toBe(1)
  expect(lines('<li role="option" onMouseDown={(event) => event.preventDefault()} onClick={() => choose(person)}>Ada</li>')).toBe(0)
  expect(lines('<div onPointerDown={pull}>the edge of a column</div>')).toBe(0)
})
