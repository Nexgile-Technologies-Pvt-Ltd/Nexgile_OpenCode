/**
 * Fixture of ../document-bar.test.tsx, run in a process of its own: loads every part of the document page as a browser does,
 * and prints the actions they register and, for each case on the standard input, which of them show at each place.
 */
import { EditorState } from '@tiptap/pm/state'
import { kindIsSource, parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { actionsAt, DOCUMENT_ACTION_PLACES, documentActions, type SpecDocumentContext } from '../../registries'

Object.assign(globalThis, { window: Object.assign(new EventTarget(), { location: new URL('http://localhost/') }) })
await import('../../document-parts')
const { imageUploadsPlugin } = await import('../../attachments/image-uploads')

const cases = JSON.parse(await Bun.stdin.text()) as SpecDocumentContext[]
const actions = documentActions.list()
const problems: string[] = []
const shown = cases.map((ctx) => {
  const schema = specSchema(ctx.kind)
  const state = EditorState.create({
    schema,
    doc: schema.nodeFromJSON(parseSpecMarkdown('# A text\n\nWith a sentence.\n', ctx.kind).doc),
    // as `SpecDocumentEditor` sets it up: a knowledge note and a source text take no pictures
    plugins: ctx.kind === 'knowledge' || kindIsSource(ctx.kind) ? [] : [imageUploadsPlugin({ orgId: ctx.orgId, projectId: ctx.projectId, documentId: ctx.documentId, t: (key) => key, deps: {} as never })],
  })
  const at = { ...ctx, editor: { isDestroyed: false, isEditable: true, state } as unknown as SpecDocumentContext['editor'] }
  return Object.fromEntries(DOCUMENT_ACTION_PLACES.map((place) => [place, actionsAt(actions, place, at, (error, id) => problems.push(`${id} (${ctx.kind}): ${String(error)}`)).map((action) => action.id)]))
})
await Bun.write(Bun.stdout, JSON.stringify({
  actions: actions.map(({ id, place, group, labelKey, menuKey, icon }) => ({ id, place, group, labelKey, menuKey, hasIcon: icon !== undefined })),
  shown,
  problems,
}))
process.exit(0)
