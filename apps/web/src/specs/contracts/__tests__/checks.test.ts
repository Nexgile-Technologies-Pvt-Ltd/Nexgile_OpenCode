/**
 * The checks of an open contract (DSI-1) on a stand-in editor: an error is listed and underlined at its line and goes
 * away once it is mended; a reference to a web address is refused; the contracts of the project it refers to are read;
 * a file too large to be checked in time is said to be so, a broken worker takes the underlines away; the credentials
 * the server finds are listed with them.
 */
import { afterEach, expect, test } from 'bun:test'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { en } from '../../__tests__/fixtures'
import { checkDecorationsKey, checkDecorationsPlugin } from '../../checks/CheckDecorations'
import { checksStore } from '../../checks/store'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { startContractChecks, type ContractChecksDeps } from '../checks'
import { runContractTask } from '../contract-tasks'
import type { ContractLibrary } from '../references'
import { ContractWorkFailed, type ContractClient, type ContractTask } from '../worker-client'

const ID = '00000000-0000-4000-8000-0000000c0de1'
const GOOD = `openapi: 3.1.0
info: { title: Orders, version: "1" }
paths:
  /orders:
    get:
      responses:
        "200":
          description: The orders
          content:
            application/json:
              schema: { $ref: "./items.yaml#/components/schemas/Item" }
`
const ITEMS = `openapi: 3.1.0
info: { title: Items, version: "1" }
paths: {}
components: { schemas: { Item: { type: object } } }
`

function standIn(text: string) {
  const schema = specSchema('contract')
  let state = EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(text, 'contract').doc), plugins: [checkDecorationsPlugin()] })
  const handlers = new Set<() => void>()
  return {
    get state() {
      return state
    },
    isDestroyed: false,
    view: {
      dispatch(tr: Transaction) {
        state = state.apply(tr)
        if (tr.docChanged) for (const handler of handlers) handler()
      },
      focus() {},
    },
    on: (_: string, handler: () => void) => void handlers.add(handler),
    off: (_: string, handler: () => void) => void handlers.delete(handler),
    /** Puts `text` in place of the whole file. */
    write(next: string) {
      this.view.dispatch(state.tr.insertText(next, 1, 1 + state.doc.firstChild!.content.size))
    },
  }
}
type StandIn = ReturnType<typeof standIn>

const client: ContractClient = { run: async (task) => runContractTask(task as ContractTask) as never, dispose() {} }
const library = (files: Record<string, string> = {}): ContractLibrary => ({ read: async (paths) => paths.flatMap((path) => (files[path] === undefined ? [] : [[path, files[path]] as [string, string]])), forget() {} })
const target = { orgId: 'o', specId: 's', documentId: ID, specSlug: 'orders', name: 'orders.yaml' }

let stop: (() => void) | null = null
afterEach(() => {
  stop?.()
  stop = null
})

const reports: unknown[] = []
function start(editor: StandIn, deps: Partial<ContractChecksDeps> = {}) {
  reports.length = 0
  stop = startContractChecks(editor as never, target, { client, library: library({ 'orders/api/items.yaml': ITEMS }), api: null, t: en, report: (error) => reports.push(error), debounceMs: 5, ...deps })
}

const view = () => checksStore.get(ID)
async function until(check: () => boolean) {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > 2000) throw new Error(`timed out: ${JSON.stringify(view())}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
/** The words underlined, in the order of the text. */
const underlined = (editor: StandIn) =>
  checkDecorationsKey.getState(editor.state)?.decorations.find().sort((a, b) => a.from - b.from).map((d) => editor.state.doc.textBetween(d.from, d.to)) ?? []

test('a good contract has no finding; an error is at its line while it is there, and gone when it is mended', async () => {
  const editor = standIn(GOOD)
  start(editor)
  await until(() => view().status === 'ready')
  expect(view().findings).toEqual([])
  editor.write(GOOD.replace('      responses:', '      answers:'))
  await until(() => view().findings.length > 0)
  expect(view().findings.some((f) => f.line === 6 && f.severity === 'error' && f.underlined)).toBe(true)
  expect(underlined(editor).length).toBeGreaterThan(0)
  // the syntax itself: one error, where it is
  editor.write(GOOD.replace('version: "1" }', 'version: "1"'))
  await until(() => view().findings.length === 1 && view().findings[0]!.line <= 3)
  editor.write(GOOD)
  await until(() => view().findings.length === 0)
  expect(underlined(editor)).toEqual([])
  expect(reports).toEqual([])
})

test('a reference to a web address is refused at its line, one to a file the project lacks is said', async () => {
  const web = standIn(GOOD.replace('./items.yaml', 'https://example.test/items.yaml'))
  start(web)
  await until(() => view().findings.length > 0)
  expect(view().findings[0]).toMatchObject({ line: 11, severity: 'error' })
  expect(view().findings[0]!.text).not.toContain('specs.')
  stop!()
  start(standIn(GOOD), { library: library() })
  await until(() => view().findings.length > 0)
  expect(view().findings[0]!.line).toBe(11)
})

test('a file that takes too long is said to be unchecked; a broken worker takes the underlines away and is reported', async () => {
  const editor = standIn(GOOD.replace('      responses:', '      answers:'))
  let reason: 'none' | 'timeout' | 'start' = 'none'
  start(editor, { client: { ...client, run: async (task) => { if (reason !== 'none') throw new ContractWorkFailed(reason); return runContractTask(task as ContractTask) as never } } })
  await until(() => underlined(editor).length > 0)
  reason = 'start'
  editor.write(GOOD)
  await until(() => view().status === 'unavailable')
  expect(view()).toMatchObject({ failure: 'start', findings: [] })
  expect(underlined(editor)).toEqual([])
  expect(reports).toHaveLength(1)
  // Try again
  reason = 'timeout'
  checksStore.retry(ID)
  await until(() => view().status === 'ready')
  expect(view().findings).toHaveLength(1)
  expect(view().findings[0]!.severity).not.toBe('error')
  expect(reports).toHaveLength(1)
})

test("the server's findings of a credential are listed for this contract only, and a failure of it is not the checks'", async () => {
  const secret = { code: 'SECRET', source: 'secret', severity: 'error', file: 'contract', line: 3, message: 'A credential.' }
  let answers = true
  const api = { call: async () => { if (!answers) throw new Error('offline'); return { findings: [{ ...secret, document: 'orders.yaml' }, { ...secret, document: 'other.yaml' }, { ...secret, file: 'design' }] } } } as unknown as SpecsClient
  start(standIn(GOOD), { api })
  await until(() => view().server.status === 'ready')
  expect(view().server.findings).toHaveLength(1)
  answers = false
  checksStore.retry(ID)
  await until(() => view().server.status === 'unavailable')
  expect(view().status).toBe('ready')
  expect(view().server.findings).toHaveLength(1)
})

test("the server's warnings of requirements the spec does not have are listed with its credentials, and its other findings are the browser's own", async () => {
  const strange = { code: 'CONTRACT_REQUIREMENT_UNKNOWN', source: 'contract', severity: 'warning', file: 'contract', document: 'orders.yaml', line: 4, message: '"5.9" is no requirement of this spec, and "GET /a" says it is for it.', messageKey: 'specs.contracts.problems.CONTRACT_REQUIREMENT_UNKNOWN', values: { id: '5.9', route: 'GET /a' } }
  const api = { call: async () => ({ findings: [strange, { ...strange, document: 'other.yaml' }, { ...strange, code: 'CONTRACT_UNKNOWN', messageKey: 'specs.contracts.problems.CONTRACT_UNKNOWN' }] }) } as unknown as SpecsClient
  start(standIn(GOOD), { api })
  await until(() => view().server.status === 'ready')
  expect(view().server.findings.map((f) => [f.code, f.line, f.severity])).toEqual([['CONTRACT_REQUIREMENT_UNKNOWN', 4, 'warning']])
})

test('nothing is written after the page has left', async () => {
  const editor = standIn(GOOD.replace('      responses:', '      answers:'))
  start(editor)
  stop!()
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect(underlined(editor)).toEqual([])
})
