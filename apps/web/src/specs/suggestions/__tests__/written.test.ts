/**
 * What a dialog writes as a whole: into the shared document where the person may write, and through the server where
 * nobody may, as in an approved document.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState, Plugin, type Transaction } from '@tiptap/pm/state'
import { PlatformApiError } from '@nexgile/platform-client'
import { parseSpecMarkdown, proposeBlockSuggestion, serializeSpecDoc, specSchema, suggestionsIn } from '@nexgile/spec-editor'
import { applySuggestionSteps, type SuggestionSteps } from '@nexgile/spec-editor/suggestion-steps'
import { suggestRemoteKey } from '../suggest-remote'
import { marksOf, suggestsOnServer, writeInDocument } from '../written'

const KIND = 'design'
const MD = '# Design\n\nThe text.\n'
const [ONE, TWO] = ['01a2273d-97a2-7000-9e62-918f72541c90', '01a2273d-97a2-7000-9e62-918f72541c91']
const PLACE = { orgId: 'o', documentId: 'd' }

/** An editor whose document takes no change of the person when `approved`, as `suggest-remote.ts` has it; `arrive` is one of the server. */
function open({ approved = false } = {}) {
  const schema = specSchema(KIND)
  let state = EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(MD, KIND).doc), plugins: approved ? [new Plugin({ key: suggestRemoteKey as never, state: { init: () => ({ drafts: [], on: true }), apply: (_tr, v) => v }, filterTransaction: (tr) => !tr.docChanged || tr.getMeta('server') === true })] : [] })
  const listeners = new Set<() => void>()
  const editor = {
    get state() {
      return state
    },
    view: { dispatch: (tr: Transaction) => void (state = state.apply(tr)) },
    isDestroyed: false,
    isEditable: true,
    on: (_event: string, fn: () => void) => void listeners.add(fn),
    off: (_event: string, fn: () => void) => void listeners.delete(fn),
  }
  const arrive = (tr: Transaction) => {
    state = state.apply(tr.setMeta('server', true))
    for (const fn of [...listeners]) fn()
  }
  return { editor: editor as never as Parameters<typeof writeInDocument>[0] & { state: EditorState }, arrive, listeners }
}
const suggest = (state: EditorState, ...ids: string[]) => {
  const { tr } = state
  for (const id of ids) proposeBlockSuggestion(tr, { id, from: 0, to: 0, blocks: [state.schema.nodes.paragraph!.create(null, state.schema.text(`New ${id.slice(-2)}`))] })
  return tr
}
const calls = (answer: (body: { id: string } & SuggestionSteps) => void = () => {}) => {
  const seen: Array<[string, string]> = []
  return { seen, client: { call: async (route: string, { body }: { body: { id: string } & SuggestionSteps }) => (seen.push([route, body.id]), answer(body)) } as never }
}

describe('where the person may write', () => {
  test('a suggestion is in the document at once, and each one is registered', async () => {
    const { editor } = open()
    const { seen, client } = calls(() => {
      throw new Error('away')
    })
    expect(suggestsOnServer(editor)).toBe(false)
    expect(await writeInDocument(editor, PLACE, suggest(editor.state, ONE, TWO), [ONE, TWO], client)).toBeNull()
    expect([...suggestionsIn(editor.state.doc).keys()].sort()).toEqual([ONE, TWO])
    expect(seen).toEqual([['specs.suggestions.register', ONE], ['specs.suggestions.register', TWO]])
  })

  test('a direct change is registered nowhere; an editor that takes no change says so', async () => {
    const { editor } = open()
    const { seen, client } = calls()
    expect(await writeInDocument(editor, PLACE, editor.state.tr.insertText('Our ', 1), [], client)).toBeNull()
    expect(serializeSpecDoc(editor.state.doc)).toBe(MD.replace('Design', 'Our Design'))
    expect(await writeInDocument(editor, PLACE, editor.state.tr, [], client)).toBe('readOnly')
    expect(await writeInDocument({ ...editor, isEditable: false } as never, PLACE, editor.state.tr, [], client)).toBe('readOnly')
    expect(await writeInDocument(null, PLACE, editor.state.tr, [], client)).toBe('readOnly')
    expect(seen).toEqual([])
  })
})

describe('in an approved document', () => {
  test('a suggestion goes to the server, and it is done when its marks are there', async () => {
    const { editor, arrive, listeners } = open({ approved: true })
    expect(suggestsOnServer(editor)).toBe(true)
    let isDone = false
    const { seen, client } = calls(({ id, ...sent }) =>
      setTimeout(() => {
        expect(isDone).toBe(false)
        const tr = editor.state.tr
        expect(applySuggestionSteps(tr, id, JSON.parse(JSON.stringify(sent)))).toBeNull()
        arrive(tr)
      }, 5),
    )
    expect(await writeInDocument(editor, PLACE, suggest(editor.state, ONE), [ONE, ONE], client)).toBeNull()
    isDone = true
    expect([...suggestionsIn(editor.state.doc).keys()]).toEqual([ONE])
    expect(serializeSpecDoc(editor.state.doc)).toBe(MD)
    expect([seen, listeners.size]).toEqual([[['specs.suggestions.write', ONE]], 0])
  })

  test('a refusal is a sentence, and nothing is in the document', async () => {
    const refusals: Array<[PlatformApiError, string]> = [
      [new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason: 'document_changed' } }), 'specs.suggestions.errors.changed'],
      [new PlatformApiError({ status: 422, code: 'limit_reached', message: 'x' }), 'specs.suggestions.errors.limitReached'],
      [new PlatformApiError({ status: 503, code: 'unavailable', message: 'x' }), 'specs.suggestions.errors.notApplied'],
    ]
    for (const [error, key] of refusals) {
      const { editor } = open({ approved: true })
      const { client } = calls(() => {
        throw error
      })
      expect(await writeInDocument(editor, PLACE, suggest(editor.state, ONE), [ONE], client)).toBe(key)
      expect(suggestionsIn(editor.state.doc).size).toBe(0)
    }
  })

  test('marks that do not come are not waited for without end', async () => {
    const { editor, listeners } = open({ approved: true })
    await marksOf(editor as never, ONE, 5)
    expect(listeners.size).toBe(0)
  })
})
