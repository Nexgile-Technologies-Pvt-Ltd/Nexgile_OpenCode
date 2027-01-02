/**
 * Fixture of ../document-bar.test.tsx and ../side-panel-places.test.ts, run in a process of its own: loads every part of the
 * document page as a browser does, and prints the actions and the panels they register and, for each case on the standard input,
 * which of them show, and where.
 */
import { EditorState } from '@tiptap/pm/state'
import { kindIsSource, parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { actionsAt, DOCUMENT_ACTION_PLACES, documentActions, sidePanels, type SpecDocumentContext } from '../../registries'

Object.assign(globalThis, { window: Object.assign(new EventTarget(), { location: new URL('http://localhost/'), history: { state: null, length: 1, replaceState: () => {} } }) })
await import('../../document-parts')
const { shownPanels } = await import('../../SidePanel')
const { panelsOfTab, SIDE_TABS } = await import('../../side-panel-places')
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
  panels: sidePanels.list().map(({ id }) => id),
  shownPanels: cases.map((ctx) => {
    const panels = shownPanels(sidePanels.list(), ctx)
    return { all: panels.map(({ id }) => id), ...Object.fromEntries(SIDE_TABS.map((tab) => [tab, panelsOfTab(panels, tab).map(({ id }) => id)])) }
  }),
  problems,
}))
process.exit(0)
