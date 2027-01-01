/**
 * The extensions of the spec page's editor (SPC-03 step 3): SPC-15's `specEditorExtensions(kind)`, the same list the
 * server reads documents with, plus what only the page needs. The node views are added with `.extend({ addNodeView })`
 * on SPC-15's own nodes, so the schema stays the server's.
 *
 * - Node views: task lines (`nodes/SpecTaskItemView.ts`), meta lines as chips and detail lines (`nodes/SpecMetaChip.ts`), raw blocks and
 *   front matter as monospace text (`nodes/RawBlockView.ts`), ```mermaid fences with their preview (SPC-09,
 *   `design-docs/MermaidNodeView.ts`).
 * - Keys on task lines (step 5): Enter opens the next task, Tab and Shift+Tab change its level, Mod+Enter changes its
 *   state; Enter on a selected meta chip edits it.
 * - Duplicate task ids after two people pressed Enter at once: a chip "Duplicate id 2.3" with **Use next free id**.
 * - Paste and drop: image nodes of pasted HTML are dropped, a paste over 256 KB or one that would take the document past
 *   its limit (`documentByteLimit`: 512 KB, 256 KB for product and steering documents) is refused (`onRefused`);
 *   unsafe links are already refused by SPC-15's link mark. With `attachments` (SPC-17), pasted and dropped image files
 *   and base64 images of pasted HTML are uploaded as attachments of the document (`attachments/image-uploads.ts`) and
 *   images are drawn by `attachments/image-view.ts` (an attachment loads only once it is known to be this project's);
 *   without it, dropped files are ignored.
 * - Smart paste (EDT-5, `smart-paste.ts`): plain text that is Markdown becomes the blocks it describes, code copied from
 *   an editor becomes a fenced block, and Ctrl+Shift+V (Cmd+Shift+V) pastes plain text; highlights (`==text==`) are
 *   SPC-15's `highlight` mark, toggled with Mod+Shift+H.
 * - Front matter of product and steering documents changes only through the Front matter panel (SPC-08 step 3,
 *   `product-docs/front-matter-guard.ts`): a local edit that would change it is refused (`onRefused('frontMatter')`).
 * - Collaboration on SPC-15's `SPEC_COLLAB_FIELD` with the CRDT's undo (each person undoes only their own changes) and
 *   remote carets whose labels keep a 4.5:1 contrast and never take CSS from someone else's awareness state, drawn
 *   again at most every 50 ms however often they move (`coalescedAwareness` in `presence.ts`).
 * - Shared content this version's schema cannot hold is kept, not removed for everyone: y-tiptap's `onInvalidContent`
 *   pauses editing and writes while it is there and calls `onInvalidContent`. It checks only the nodes that changed;
 *   TipTap's `enableContentCheck` instead converts and checks the whole document before every Yjs transaction (one
 *   is opened on each remote caret move), which costs about 30 ms a time on a 200 KB document.
 * - What is written over a starting document's hint, or below it, does not take over its italics (`hints.ts`).
 * - The caret stays in the person's own block when someone else's change arrives (`caretInOwnBlock`).
 * - Typing is read back with a block's line breaks as text (`LineBreaksAsText`).
 * - Backspace and Delete never choose a block of text unseen, and never join a drawing to the text beside it (`block-edges.ts`).
 * - Enter and Backspace on a phone with Android do what they do on a computer (`phoneKeysPlugin`).
 * - Tables (EDT-4): the table keys and editing (`specTableEditing`: Tab, Shift+Tab, Enter, the header row, a paste
 *   into a cell) and prosemirror-tables' column resizing, drawn by `SpecTableView`. A dragged width is a cell attribute
 *   of the shared document (everyone in it sees it, and a reload keeps it), never in the Markdown. A column is not
 *   resized while Suggesting: a suggestion holds text only.
 * - An API contract (DSI-1) is one block of source text: it gets the line gutter (`nodes/SourceBlockView.ts`), the
 *   underlines of its checks, the caret in its own place and Enter keeping the line's indentation, and none of what
 *   Markdown has (`SourceBehaviour`).
 */
import { Extension, type AnyExtension } from '@tiptap/core'
import CollaborationCaret from '@tiptap/extension-collaboration-caret'
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state'
import { columnResizing, columnResizingPluginKey, TableView } from '@tiptap/pm/tables'
import { Decoration, DecorationSet, type EditorView, type ViewMutationRecord } from '@tiptap/pm/view'
import { relativePositionToAbsolutePosition, ySyncPluginKey } from '@tiptap/y-tiptap'
import type { Doc as YDoc, RelativePosition, XmlFragment } from 'yjs'
import { parseAttachmentUrl } from '@nexgile/platform-client'
import { documentByteLimit, kindHasFrontMatter, kindHasLanguageOnly, kindIsSource, N, SPEC_COLLAB_FIELD, serializeSpecDoc, SpecDocumentEdgeKeys, specEditorExtensions, SpecListKeys, specTableEditing, utf8Length, type CollabProvider, type SpecDocumentKind } from '@nexgile/spec-editor'
import { htmlHasText } from '@nexgile/ui/copied-files'
import { SpecHints } from './hints'
import { lineStartPlugin } from './line-start'
import { startNotePlugin } from './start-note'
import { createListLineView, createMetaChipView, startMetaEdit } from './nodes/SpecMetaChip'
import { createTaskItemView, type Translate } from './nodes/SpecTaskItemView'
import { commentMarksPlugin } from './comment-marks'
import { createTextBlockView } from './nodes/RawBlockView'
import { createSourceBlockView } from './nodes/SourceBlockView'
import { frontMatterGuardPlugin } from '../product-docs/front-matter-guard'
import { coalescedAwareness, type CaretAwareness } from './presence'
import { caretLabelColours, pasteByteLimit, pasteRefusal } from './status'
import { SteadyCollaboration } from './steady-sync'
import { SpecTextLanguage } from './text-language'
import { addTypedDetail, cycleTaskState, deleteInTasks, dropTypedTaskStart, duplicateTasks, enterInListLine, enterInTask, indentTask, startTaskAt, taskLineAtSelection, useNextFreeId } from './task-ids'
import { checkDecorationsPlugin } from '../checks/CheckDecorations'
import { criterionNumbersPlugin } from '../checks/criterion-numbers'
import { insertEarsSlashPlugin } from '../checks/InsertEarsMenu'
import { imageUploadsPlugin } from './attachments/image-uploads'
import { createImageView } from './attachments/image-view'
import { createEmbedView } from './attachments/embed-view'
import { SpecBlockEdgeKeys } from './block-edges'
import { indentOf, LineBreaksAsText } from './line-breaks'
import { phoneKeysPlugin } from './phone-keys'
import { suggestionCopyPlugin } from '../suggestions/copy-plugin'
import { isSuggesting } from '../suggestions/suggest-remote'
import type { AttachmentUploadDeps } from './attachments/upload'
import { linkPickerKeysPlugin } from '../design-docs/CodeLinkPicker'
import { linkOpeningPlugin } from '../design-docs/link-opening'
import { codeReferenceNamesPlugin } from '../design-docs/CodeReferenceNames'
import { linkStatusPlugin } from '../design-docs/LinkStatusDecorations'
import { mentionChipsPlugin } from '../design-docs/MentionChips'
import { componentTriggerPlugin, mentionTriggerPlugin } from '../design-docs/MentionPicker'
import { navigateShell } from '../../shell/router'
import { searchHighlightPlugin } from '../search/jump-in-text'
import { createCodeBlockView } from '../design-docs/MermaidNodeView'
import { browserUndoPlugin } from './browser-undo'
import { copyOutPlugin } from './copy-out'
import { linkForGuests, type GuestLinks } from './guest-links'
import { clipboardOf } from './our-page'
import { picturesLeftOut } from './pasted-html'
import { pastedHtmlPlugin, smartPastePlugin } from './smart-paste'
import { ruleMarksPlugin } from '../feature-rules/rule-marks'
import { selectRule } from '../feature-rules/selected-rule'
import { showSpecSidePanel } from './registries'
import { COUNTED_KINDS, criterionTestsPlugin } from '../tests/criterion-tests'
import { termMarksPlugin } from '../terms/term-marks'
import { answersDemands, demandMarksPlugin } from '../demands/useDocumentDemands'
import { goalMarksPlugin, hasGoalMarks } from '../goals/useDocumentGoals'
import { hasScopeMarks, scopeMarksPlugin } from '../scope/useDocumentScope'
import { sourceMarksPlugin } from '../sources/source-marks'
import { placeMarkPlugin } from '../connections/place-mark'
import { hasPlaceNumbers, placeNumbersPlugin } from '../connections/place-numbers'

export interface SpecEditorSetup {
  kind: SpecDocumentKind
  t: Translate
  /** The live document (SPC-02's provider binds it). */
  doc: YDoc
  /** The provider's awareness, for the carets. */
  provider: Pick<CollabProvider, 'awareness'>
  /** The person's own name on their caret (the server sets everyone's name and colour for the others). */
  user: { name: string; color: string }
  /** Whose page it is: their caret of another tab or device is named so, not like somebody else's. */
  selfId?: string
  /**
   * A paste was refused (`pasteTooLarge`), text that its program hides was left out (`hiddenLeftOut`), its pictures were left out (`picturesLeftOut`: only their addresses came with
   * it; `picturesEditingOnly`: a suggestion holds text only), or an edit that would change the front matter (`frontMatter`).
   */
  onRefused?: (reason: SpecEditRefusal) => void
  /** A link was pressed that leads nowhere: the sentence (an i18n key) that says why. */
  onLink?: (key: string) => void
  /** The shared content stopped fitting the schema (it is kept; editing and writes pause). */
  onInvalidContent?: (error: Error) => void
  /** The document's id, for Insert EARS criterion's `/` entry (SPC-08); without it there is none. */
  documentId?: string
  /** Whether `specs.full_depth` is on: requirements of a feature are written in full depth (DPH-1). */
  fullDepth?: () => boolean
  /** SPC-17: images are uploaded to the document and attachment images checked before they load. */
  attachments?: SpecEditorAttachments
  /** SGN-2.2: a guest of this organisation reads it: links they could not open are drawn as text (`guest-links.ts`). */
  guest?: GuestLinks
}

export interface SpecEditorAttachments {
  orgId: string
  projectId: string
  documentId: string
  deps: AttachmentUploadDeps
  /** A sentence (an i18n key) to show and say aloud: a dropped or pasted file that is not an image. */
  onMessage?: (key: string, files?: string) => void
  /**
   * EDT-3: whether prototypes can be drawn on the frames origin (installing it when the page has not yet); a prototype
   * is never drawn otherwise. Without it, whether a frames host is set.
   */
  frames?: () => boolean
}

export type SpecEditRefusal = 'pasteTooLarge' | 'hiddenLeftOut' | 'picturesLeftOut' | 'picturesEditingOnly' | 'frontMatter'

/** SPC-15's extensions with the page's node views on its own nodes. `frozen`: a document of a release (SCP-4), read only. */
export function withNodeViews(kind: SpecDocumentKind, t: Translate, attachments?: SpecEditorAttachments, frozen = false): AnyExtension[] {
  return specEditorExtensions(kind).map(extension => {
    switch (extension.name) {
      case N.specTaskItem:
        return (extension as unknown as { extend: (config: object) => AnyExtension }).extend({
          addNodeView: () => ({ node, view, getPos }: { node: ProseMirrorNode; view: EditorView; getPos: () => number | undefined }) => createTaskItemView(node, view, getPos, t),
        })
      case N.specMetaLine:
        return (extension as unknown as { extend: (config: object) => AnyExtension }).extend({
          addNodeView: () => ({ node, view, getPos }: { node: ProseMirrorNode; view: EditorView; getPos: () => number | undefined }) => createMetaChipView(node, view, getPos, t),
        })
      case N.specListLine:
        return (extension as unknown as { extend: (config: object) => AnyExtension }).extend({
          addNodeView: () => ({ node, view }: { node: ProseMirrorNode; view: EditorView }) => createListLineView(node, view),
        })
      case N.rawBlock:
        return (extension as unknown as { extend: (config: object) => AnyExtension }).extend({
          addNodeView: () => ({ node, view }: { node: ProseMirrorNode; view: EditorView }) => createTextBlockView('raw-block', node, view, t),
        })
      case N.specSource:
        return (extension as unknown as { extend: (config: object) => AnyExtension }).extend({
          addNodeView: () => ({ node, view }: { node: ProseMirrorNode; view: EditorView }) => createSourceBlockView(node, view),
        })
      case N.specCodeBlock:
        // SPC-09: a ```mermaid fence previews beside its source; DOC-3: ```component, ```model and ```integration show as cards;
        // other fences keep the schema's own `pre` (null)
        return (extension as unknown as { extend: (config: object) => AnyExtension }).extend({
          addNodeView: () => ({ node, view }: { node: ProseMirrorNode; view: EditorView }) => createCodeBlockView(node, t, view),
        })
      case N.frontMatter:
        return (extension as unknown as { extend: (config: object) => AnyExtension }).extend({
          // System designs have no Front matter tab, so use the plain label without editing instructions.
          addNodeView: () => ({ node, view }: { node: ProseMirrorNode; view: EditorView }) => createTextBlockView(frozen || kind === 'system_design' ? 'frozen-front-matter' : kind === 'skill' ? 'skill-front-matter' : kindHasLanguageOnly(kind) ? 'language-front-matter' : 'front-matter', node, view, t),
        })
      case N.image:
        if (!attachments) return extension
        return (extension as unknown as { extend: (config: object) => AnyExtension }).extend({
          addNodeView: () => ({ node, view, getPos }: { node: ProseMirrorNode; view: EditorView; getPos: () => number | undefined }) =>
            createImageView(node, view, getPos, { orgId: attachments.orgId, projectId: attachments.projectId, t, client: attachments.deps.client, canEdit: canEditEmbeds }),
        })
      case N.specEmbed:
        // EDT-3: a prototype in an isolated frame or a video, this project's attachments only
        if (!attachments) return extension
        return (extension as unknown as { extend: (config: object) => AnyExtension }).extend({
          addNodeView: () => ({ node, view, getPos }: { node: ProseMirrorNode; view: EditorView; getPos: () => number | undefined }) =>
            createEmbedView(node, view, getPos, { orgId: attachments.orgId, projectId: attachments.projectId, documentId: attachments.documentId, t, client: attachments.deps.client, deps: attachments.deps, canEdit: canEditEmbeds, ...(attachments.frames ? { frames: attachments.frames } : {}) }),
        })
      default:
        return extension
    }
  })
}

/**
 * Enter, Tab, Shift+Tab and Mod+Enter on task lines; Enter on a selected meta chip; `- [ ]` and a space starting a task,
 * and `_Requirements: 1.1_` typed under one.
 * In Suggesting, SPC-04's plugins come first and take every typed character, so a task is started in Editing only.
 */
const SpecTaskKeys = Extension.create({
  name: 'specTaskKeys',
  priority: 1000,
  addProseMirrorPlugins() {
    const editor = this.editor
    return [
      new Plugin({
        key: new PluginKey('specTaskStart'),
        props: {
          handleTextInput: (view, from, to, text) => editor.isEditable && !view.composing && [startTaskAt, dropTypedTaskStart, addTypedDetail].some(rule => rule(view.state, view.dispatch, from, to, text)),
          handleDOMEvents: {
            // a cut across task lines: the text goes to the clipboard as with the editor's own cut, then the lines go as with Backspace
            cut: (view, event) => {
              if (!editor.isEditable || isSuggesting(view.state) || !event.clipboardData || !deleteInTasks(view.state, undefined, -1)) return false
              const { dom, text } = view.serializeForClipboard(view.state.selection.content())
              event.preventDefault()
              event.clipboardData.clearData()
              event.clipboardData.setData('text/html', dom.innerHTML)
              event.clipboardData.setData('text/plain', text)
              return deleteInTasks(view.state, view.dispatch, -1)
            },
          },
        },
      }),
    ]
  },
  addKeyboardShortcuts() {
    const editable = () => this.editor.isEditable
    const deleteKey = (direction: 1 | -1) => () => editable() && deleteInTasks(this.editor.state, this.editor.view.dispatch, direction)
    return {
      Backspace: deleteKey(-1),
      'Mod-Backspace': deleteKey(-1),
      Delete: deleteKey(1),
      'Mod-Delete': deleteKey(1),
      Enter: ({ editor }) => editable() && (startMetaEdit(editor.view) || enterInTask(editor.state, editor.view.dispatch) || enterInListLine(editor.state, editor.view.dispatch)),
      Tab: ({ editor }) => editable() && indentTask(editor.state, editor.view.dispatch, 1),
      'Shift-Tab': ({ editor }) => editable() && indentTask(editor.state, editor.view.dispatch, -1),
      'Mod-Enter': ({ editor }) => {
        if (!editable()) return false
        const line = taskLineAtSelection(editor.state)
        if (!line) return false
        const tr = editor.state.tr
        if (cycleTaskState(tr, line.pos)) editor.view.dispatch(tr)
        return true
      },
    }
  },
})

export const duplicateIdsKey = new PluginKey<DecorationSet>('specDuplicateIds')

function duplicateDecorations(doc: ProseMirrorNode, t: Translate): DecorationSet {
  const decorations: Decoration[] = []
  for (const duplicate of duplicateTasks(doc)) {
    const node = doc.nodeAt(duplicate.pos)
    if (!node) continue
    const end = duplicate.pos + node.nodeSize - 1
    decorations.push(
      Decoration.node(duplicate.pos, duplicate.pos + node.nodeSize, { class: 'spec-task-duplicate', 'data-duplicate-id': duplicate.writtenId }),
      Decoration.widget(end, view => duplicateChip(view, duplicate.pos, duplicate.writtenId, t), {
        side: 1,
        key: `duplicate-${duplicate.pos}-${duplicate.writtenId}`,
        stopEvent: () => true,
        ignoreSelection: true,
      }),
    )
  }
  return DecorationSet.create(doc, decorations)
}

function duplicateChip(view: EditorView, pos: number, writtenId: string, t: Translate): HTMLElement {
  const doc = view.dom.ownerDocument
  const chip = doc.createElement('span')
  chip.className = 'spec-duplicate-chip'
  chip.contentEditable = 'false'
  chip.setAttribute('data-duplicate-chip', writtenId)
  const text = doc.createElement('span')
  text.textContent = t('specs.editor.duplicateTaskId', { id: writtenId })
  const fix = doc.createElement('button')
  fix.type = 'button'
  fix.className = 'spec-duplicate-fix'
  fix.setAttribute('data-duplicate-fix', '')
  fix.setAttribute('aria-disabled', view.editable ? 'false' : 'true')
  fix.textContent = t('specs.editor.useNextFreeId')
  fix.addEventListener('mousedown', event => event.preventDefault())
  fix.addEventListener('click', event => {
    event.preventDefault()
    if (!view.editable) return
    const tr = view.state.tr
    // the task may have moved since the chip was drawn: find it again by its written id
    const now = duplicateTasks(view.state.doc).find(entry => entry.writtenId === writtenId) ?? (pos < view.state.doc.content.size ? { pos } : null)
    if (now && useNextFreeId(tr, now.pos) !== null) view.dispatch(tr)
  })
  chip.append(text, fix)
  return chip
}

/** The duplicate-id chips (task documents only). */
function duplicateIdsPlugin(t: Translate): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: duplicateIdsKey,
    state: {
      init: (_, state) => duplicateDecorations(state.doc, t),
      apply: (tr, old, _before, state: EditorState) => (tr.docChanged ? duplicateDecorations(state.doc, t) : old),
    },
    props: {
      decorations: state => duplicateIdsKey.getState(state),
    },
  })
}

/** Removes the image nodes of a pasted or dropped slice, all but those whose address `keep` takes. */
export function withoutImages(fragment: Fragment, keep: (src: string) => boolean = () => false): Fragment {
  const nodes: ProseMirrorNode[] = []
  fragment.forEach(node => {
    if (node.type.name === N.image && !keep(String(node.attrs.src))) return
    nodes.push(node.isLeaf ? node : node.copy(withoutImages(node.content, keep)))
  })
  return Fragment.fromArray(nodes)
}

/** The addresses of the pictures in a selection. */
function pictureAddresses(state: EditorState): string[] {
  const addresses: string[] = []
  state.selection.content().content.descendants(node => {
    if (node.type.name === N.image) addresses.push(String(node.attrs.src))
  })
  return addresses
}

/** The addresses of the pictures that were copied or cut in a document of this page. */
const copiedPictures = new Set<string>()

/** The document's size as stored (its Markdown); a document the codec cannot write counts its text. */
function documentBytes(doc: ProseMirrorNode): number {
  try {
    return utf8Length(serializeSpecDoc(doc))
  } catch {
    return utf8Length(doc.textContent)
  }
}

const pasteGuardKey = new PluginKey('specPasteGuard')

/**
 * Refuses a paste that is too large, and leaves out the pictures of a paste that are only an address elsewhere. A
 * picture of a document stays: its address is all a document holds of it (an uploaded one, `orgId`'s; any other one
 * that was copied or cut on this page), and a selection moved with the mouse keeps all it has.
 */
export function pasteGuardPlugin(onRefused: SpecEditorSetup['onRefused'], kind: SpecDocumentKind, orgId?: string): Plugin {
  const keep = (src: string) => copiedPictures.has(src) || (orgId !== undefined && parseAttachmentUrl(src)?.orgId === orgId)
  const remember = (view: EditorView) => {
    for (const src of pictureAddresses(view.state)) copiedPictures.add(src)
    return false
  }
  return new Plugin({
    key: pasteGuardKey,
    props: {
      handleDOMEvents: { copy: remember, cut: remember },
      transformPasted: (slice, view) => (view.dragging ? slice : new Slice(withoutImages(slice.content, keep), slice.openStart, slice.openEnd)),
      handlePaste(view, event, slice) {
        const plain = event.clipboardData?.getData('text/plain') ?? ''
        const text = slice.content.textBetween(0, slice.content.size, '\n', ' ')
        const pasted = plain.length > text.length ? plain : text
        if (pasteRefusal(pasted, documentBytes(view.state.doc), documentByteLimit(kind), pasteByteLimit(kind)) === null) {
          // a picture alone comes as a file ("Copy image"); pictures among text come as addresses only
          const html = event.clipboardData ? clipboardOf(event.clipboardData).getData('text/html') : ''
          if (html && isSuggesting(view.state) && picturesLeftOut(html) > 0) onRefused?.('picturesEditingOnly')
          else if (html && picturesLeftOut(html, keep) > 0 && ((event.clipboardData?.files.length ?? 0) === 0 || htmlHasText(html))) onRefused?.('picturesLeftOut')
          return false
        }
        onRefused?.('pasteTooLarge')
        return true
      },
      handleDrop(_view, event) {
        // files are not part of a spec's text: images go to the upload plugin when there is one, the rest is ignored
        return orgId === undefined && (event.dataTransfer?.files?.length ?? 0) > 0
      },
    },
  })
}

/** EDT-3: whether an embed may be replaced, and a picture described, here now: the editor is editable and not Suggesting (a suggestion holds text only). */
export function canEditEmbeds(view: EditorView): boolean {
  return view.editable && !isSuggesting(view.state)
}

/**
 * Keeps the boxes, chips and buttons the editor draws in step with whether it is editable; an embed's **Replace** and
 * a picture's **Describe the picture** are shown only while `canEditEmbeds`.
 */
function editableMirrorPlugin(): Plugin {
  return new Plugin({
    view(view) {
      let last = view.editable
      let lastEmbeds = canEditEmbeds(view)
      const sync = () => {
        for (const element of view.dom.querySelectorAll('[data-task-box], [data-meta-chip], [data-duplicate-fix]')) element.setAttribute('aria-disabled', view.editable ? 'false' : 'true')
        view.dom.setAttribute('aria-readonly', view.editable ? 'false' : 'true')
        for (const element of view.dom.querySelectorAll<HTMLElement>('[data-embed-replace], [data-image-describe]')) element.hidden = !lastEmbeds
      }
      sync()
      return {
        update(v) {
          const embeds = canEditEmbeds(v)
          if (v.editable === last && embeds === lastEmbeds) return
          last = v.editable
          lastEmbeds = embeds
          sync()
        },
      }
    },
  })
}

/**
 * Where the caret goes after someone else's change, given where y-tiptap put it (`state.selection`) and where the
 * CRDT's own relative position says it is (`exact`). y-tiptap 3.3.1 moves a caret at the start of a block to the first
 * block of the same type, attributes and text (its "structural change" recovery): after two people pressed Enter on
 * the same task at once, both new tasks are empty "2.3"s and both carets went to the first, so each typed into the
 * other's task. When the two blocks look exactly alike, the relative position is the one that knows which is whose.
 * Returns the position to move the caret to, or null to leave it.
 */
export function caretInOwnBlock(state: EditorState, exact: number | null): number | null {
  const selection = state.selection
  if (!(selection instanceof TextSelection) || !selection.empty || exact === null) return null
  if (exact === selection.head || exact < 0 || exact > state.doc.content.size) return null
  const $now = selection.$head
  const $exact = state.doc.resolve(exact)
  if (!$exact.parent.isTextblock || $now.depth !== $exact.depth || $now.before() === $exact.before()) return null
  const alike = $now.parent.type === $exact.parent.type && $now.parentOffset === $exact.parentOffset && $now.parent.textContent === $exact.parent.textContent && JSON.stringify($now.parent.attrs) === JSON.stringify($exact.parent.attrs)
  return alike ? exact : null
}

interface SyncBinding {
  doc: YDoc
  type: XmlFragment
  mapping: Map<unknown, unknown>
  beforeTransactionSelection: { head: RelativePosition | null } | null
}

/** Applies `caretInOwnBlock` to each change that came from someone else. */
function ownBlockCaretPlugin(): Plugin {
  return new Plugin({
    appendTransaction(transactions, _before, state) {
      if (!transactions.some(tr => (tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin)) return null
      // still the selection from before the change while y-tiptap dispatches it
      const binding = (ySyncPluginKey.getState(state) as { binding?: SyncBinding } | undefined)?.binding
      const head = binding?.beforeTransactionSelection?.head
      if (!binding || !head) return null
      let exact: number | null
      try {
        exact = relativePositionToAbsolutePosition(binding.doc, binding.type, head, binding.mapping as never)
      } catch {
        return null
      }
      const to = caretInOwnBlock(state, exact)
      return to === null ? null : state.tr.setSelection(TextSelection.create(state.doc, to)).setMeta('addToHistory', false)
    },
  })
}

/** A mark was pressed: its rule in the Rules tab (feature-rules/index.ts registers it), with the new wording. */
function openRule(documentId: string, ruleId: string): void {
  selectRule(documentId, ruleId)
  showSpecSidePanel('feature-rules')
}

const SpecPageBehaviour = (setup: Pick<SpecEditorSetup, 'kind' | 't' | 'onRefused' | 'onLink' | 'documentId' | 'attachments' | 'fullDepth'>) =>
  Extension.create({
    name: 'specPageBehaviour',
    addProseMirrorPlugins() {
      return [
        // an empty plan says so in plain words, with a button for its first task (`start-note.ts`)
        ...(setup.kind === 'tasks' ? [duplicateIdsPlugin(setup.t), startNotePlugin(setup.t)] : []),
        // a comment reads as a note, without its marks, until the caret is in it (`comment-marks.ts`)
        commentMarksPlugin(),
        // SPC-08: the checks' underlines (empty until the checks run) and Insert EARS criterion's `/`. They are the
        // editor's own from the start: a plugin added later recreates every plugin view, and the co-editing binding's
        // redraws the whole document.
        checkDecorationsPlugin(),
        ...(setup.kind === 'requirements' && setup.documentId ? [insertEarsSlashPlugin(setup.documentId)] : []),
        ...(setup.kind === 'feature' && setup.documentId ? [insertEarsSlashPlugin(setup.documentId, undefined, () => setup.fullDepth?.() === true)] : []),
        // the criteria's numbers as the document has them, kept by every edit
        ...(setup.kind === 'requirements' ? [criterionNumbersPlugin()] : []),
        // DPH-1: and those of the page of a feature
        ...(setup.kind === 'feature' ? [criterionNumbersPlugin(() => setup.fullDepth?.() === true)] : []),
        // TST-1.3: each acceptance criterion's test count (empty until the checks place them and the counts are read)
        ...(COUNTED_KINDS.has(setup.kind) ? [criterionTestsPlugin(path => navigateShell(path))] : []),
        // DSI-4: the project's terms, underlined thinly in the reading view (empty until they are read)
        termMarksPlugin(setup.t),
        // IMP-3: "Will change with <spec>" after a rule an open spec changes (empty until the rules are read)
        ...(setup.kind === 'feature' && setup.documentId ? [ruleMarksPlugin(ruleId => openRule(setup.documentId!, ruleId))] : []),
        sourceMarksPlugin(),
        // LNK-2: the requirement whose connections are shown beside the text (none until the sheet is open)
        placeMarkPlugin(),
        // LNK-3: the number of a criterion as the button to its connections (none until the page asks for them)
        ...(hasPlaceNumbers(setup.kind) ? [placeNumbersPlugin()] : []),
        // SCP-1: the demands a requirement answers (empty until they are read)
        ...(answersDemands(setup.kind) ? [demandMarksPlugin()] : []),
        // SCP-11: a requirement's importance and effort (empty until they are read)
        ...(hasScopeMarks(setup.kind) ? [scopeMarksPlugin()] : []),
        // SCP-14: the goals a requirement serves (empty until they are read)
        ...(hasGoalMarks(setup.kind) ? [goalMarksPlugin()] : []),
        // DGN-3: a reference to code reads as its file and its lines
        codeReferenceNamesPlugin(),
        // SPC-09: the statuses of code links (empty until the links are read) and Ctrl+Alt+K's link picker
        linkStatusPlugin(setup.kind, setup.t),
        // #1728: a press on a link opens what it leads to, or says why there is nothing
        linkOpeningPlugin(key => setup.onLink?.(key)),
        ...(setup.documentId ? [linkPickerKeysPlugin(setup.documentId)] : []),
        // DOC-4: mentions as chips (empty until the mentions are read) and `@`'s picker
        mentionChipsPlugin(setup.kind, setup.t, path => navigateShell(path)),
        ...(setup.documentId ? [mentionTriggerPlugin(setup.documentId), componentTriggerPlugin(setup.documentId)] : []),
        // SPC-14: the highlight of an opened search result (empty until one is opened)
        searchHighlightPlugin(),
        ...(kindHasFrontMatter(setup.kind) ? [frontMatterGuardPlugin(() => setup.onRefused?.('frontMatter'))] : []),
        suggestionCopyPlugin(),
        copyOutPlugin(setup.t),
        pastedHtmlPlugin(() => setup.onRefused?.('hiddenLeftOut')),
        pasteGuardPlugin(setup.onRefused, setup.kind, setup.attachments?.orgId),
        // after the guard: a paste too large is refused before any image of it is uploaded
        ...(setup.attachments ? [imageUploadsPlugin({ ...setup.attachments, t: setup.t, ...(setup.attachments.onMessage ? { onMessage: setup.attachments.onMessage } : {}) })] : []),
        // EDT-5: Markdown and code pasted from an editor, and Ctrl+Shift+V; after the guard and the image uploads
        smartPastePlugin({ onPicturesLeftOut: () => setup.onRefused?.('picturesLeftOut') }),
        editableMirrorPlugin(),
        ownBlockCaretPlugin(),
        lineStartPlugin(),
        new Plugin({ props: { domParser: new LineBreaksAsText(this.editor.schema) } }),
        phoneKeysPlugin(),
        browserUndoPlugin(this.editor),
      ]
    },
  })

/**
 * DSI-1: what the page adds to the source text of an API contract. Enter starts the next line where this one starts
 * (YAML's structure is its indentation); Tab leaves the editor as everywhere else on the page. While Suggesting,
 * SPC-04's plugins take the keys first.
 */
const SourceBehaviour = (setup: Pick<SpecEditorSetup, 'kind' | 't' | 'onRefused'>) =>
  Extension.create({
    name: 'specSourceBehaviour',
    priority: 1000,
    addKeyboardShortcuts() {
      return {
        Enter: ({ editor }) => {
          const { state, view, isEditable } = editor
          if (!isEditable || isSuggesting(state)) return false
          const { $from, from, to } = state.selection
          const indent = indentOf($from.parent.textBetween(0, $from.parentOffset))
          view.dispatch(state.tr.insertText(`\n${indent}`, from, to).scrollIntoView())
          return true
        },
      }
    },
    addProseMirrorPlugins() {
      const label = setup.t('specs.contracts.source.region')
      return [
        checkDecorationsPlugin(),
        searchHighlightPlugin(),
        suggestionCopyPlugin(),
        pasteGuardPlugin(setup.onRefused, setup.kind),
        editableMirrorPlugin(),
        ownBlockCaretPlugin(),
        new Plugin({ props: { domParser: new LineBreaksAsText(this.editor.schema) } }),
        phoneKeysPlugin(),
        // the block scrolls in its own box, which the keyboard reaches read-only too (as a wide table's)
        new Plugin({
          view: initial => {
            let editable: boolean | null = null
            const mark = (view: EditorView) => {
              if (view.editable === editable) return
              editable = view.editable
              for (const block of view.dom.querySelectorAll<HTMLElement>('.spec-source-block')) markScrollRegion(block, editable, label)
            }
            mark(initial)
            return { update: mark }
          },
        }),
      ]
    },
  })

/**
 * A table wider than the page scrolls in its own box (`.tableWrapper`), which the keyboard has to reach too (WCAG
 * 2.1.1, axe's scrollable-region-focusable). While the document can be edited, the caret goes into every cell and the
 * box scrolls to it: `contenteditable` on the box says so (the box inherits it anyway, so the editor behaves the
 * same). Read-only, the box is a named region in the tab order, which the arrow keys scroll.
 */
export function markScrollRegion(wrapper: HTMLElement, editable: boolean, label: string): void {
  const attributes: Record<string, string | null> = editable
    ? { contenteditable: 'true', tabindex: null, role: null, 'aria-label': null }
    : { contenteditable: null, tabindex: '0', role: 'region', 'aria-label': label }
  for (const [name, value] of Object.entries(attributes)) {
    if (value === null) wrapper.removeAttribute(name)
    else if (wrapper.getAttribute(name) !== value) wrapper.setAttribute(name, value)
  }
}

/**
 * EDT-4: a table drawn by prosemirror-tables' view (a scrolling wrapper, and the column widths a person dragged in a
 * `colgroup`), with the attributes of a whole-block suggestion on the wrapper, as the schema draws them on other blocks.
 */
export class SpecTableView extends TableView {
  constructor(node: ProseMirrorNode, cellMinWidth: number, view?: EditorView, regionLabel = '') {
    super(node, cellMinWidth)
    this.table.setAttribute('data-type', 'spec-table')
    this.mirror(node)
    markScrollRegion(this.dom, view?.editable ?? false, regionLabel)
  }

  override update(node: ProseMirrorNode): boolean {
    if (!super.update(node)) return false
    this.mirror(node)
    return true
  }

  /** The box's own attributes (the region's, set again when the editor becomes editable or read-only) are not content. */
  override ignoreMutation(record: ViewMutationRecord): boolean {
    return (record.type === 'attributes' && record.target === this.dom) || super.ignoreMutation(record)
  }

  private mirror(node: ProseMirrorNode): void {
    const s = typeof node.attrs.suggestion === 'string' ? /^(insert|delete):(.+)$/.exec(node.attrs.suggestion) : null
    if (s) {
      this.dom.setAttribute('data-suggestion-block', s[1]!)
      this.dom.setAttribute('data-suggestion-id', s[2]!)
    } else {
      this.dom.removeAttribute('data-suggestion-block')
      this.dom.removeAttribute('data-suggestion-id')
    }
  }
}

/** The narrowest a column is dragged to, and the width of a column nobody resized. */
export const TABLE_CELL_MIN_WIDTH = 48
export const TABLE_DEFAULT_CELL_WIDTH = 120

/**
 * Column resizing (before prosemirror-tables' own cell selection by mouse), none while Suggesting, and each table's
 * box marked again when the editor becomes editable or read-only (`markScrollRegion`).
 */
function specTableResizing(t: Translate): AnyExtension {
  const regionLabel = t('specs.editor.table.region')
  class View extends SpecTableView {
    constructor(node: ProseMirrorNode, cellMinWidth: number, view?: EditorView) {
      super(node, cellMinWidth, view, regionLabel)
    }
  }
  return Extension.create({
    name: 'specTableResizing',
    priority: 60,
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            handleDOMEvents: {
              mousedown: (view, event) => {
                if (!isSuggesting(view.state) || (columnResizingPluginKey.getState(view.state)?.activeHandle ?? -1) < 0) return false
                event.preventDefault()
                return true
              },
            },
          },
          view: initial => {
            let editable = initial.editable
            return {
              update: view => {
                if (view.editable === editable) return
                editable = view.editable
                for (const wrapper of view.dom.querySelectorAll<HTMLElement>('.tableWrapper')) markScrollRegion(wrapper, editable, regionLabel)
              },
            }
          },
        }),
        columnResizing({ cellMinWidth: TABLE_CELL_MIN_WIDTH, defaultCellMinWidth: TABLE_DEFAULT_CELL_WIDTH, View, lastColumnResizable: true }),
      ]
    },
  })
}

/**
 * Over this many top-level blocks a document is large: the page lays out and paints only the blocks near the screen
 * (`is-large-document`, editor.css). Without it every key and every remote caret's move laid out and painted the
 * whole document: typing in 200 KB with 20 carets moving kept the page's main thread busy 94 % of the time, and
 * SPC-03's input-to-paint target (p95 under 50 ms) was missed on CI's runners.
 */
export const LARGE_DOCUMENT_BLOCKS = 400

/**
 * Keeps React from reading the text of `dom` whenever it draws something. Before each change of the page React notes the selection in the
 * field that has the focus (`contentEditable` "true"), to put it back, and for that it walks through every node of the field: 5 ms in
 * 200 KB, for each thing that is drawn while the caret is in the text. ProseMirror keeps the selection of its text by itself. The
 * attribute stays as it is, so for the browser, for a screen reader and for ProseMirror nothing is different.
 */
export function unreadByReact(dom: HTMLElement): void {
  const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'contentEditable')
  if (!own?.get || !own.set) return
  Object.defineProperty(dom, 'contentEditable', {
    configurable: true,
    get: () => (own.get!.call(dom) === 'true' ? 'inherit' : own.get!.call(dom)),
    set: (value: string) => own.set!.call(dom, value),
  })
}

/** Marks a large document's editor element (`is-large-document`); `childCount` is kept by the document, so this is free. */
export const SpecLargeDocument = Extension.create({
  name: 'specLargeDocument',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('specLargeDocument'),
        props: {
          attributes: (state): Record<string, string> => (state.doc.childCount > LARGE_DOCUMENT_BLOCKS ? { class: 'is-large-document' } : {}),
        },
        view(view) {
          unreadByReact(view.dom)
          return {}
        },
      }),
    ]
  },
})

/** A remote caret: the person's colour behind a readable label with their name (text only). `own`: whose page this is, and what their caret of another tab or device is called. */
export function renderCaret(user: Record<string, unknown>, doc: Document = document, own?: { id: string; label: string }): HTMLElement {
  const name = own && user.id === own.id ? own.label : typeof user.name === 'string' && user.name.trim() ? user.name.slice(0, 100) : '?'
  const { background, text } = caretLabelColours(typeof user.color === 'string' ? user.color : '')
  const caret = doc.createElement('span')
  caret.className = 'collaboration-carets__caret'
  caret.style.borderColor = background
  caret.setAttribute('data-caret-user', typeof user.id === 'string' ? user.id : '')
  const label = doc.createElement('span')
  label.className = 'collaboration-carets__label'
  label.style.backgroundColor = background
  label.style.color = text
  label.textContent = name
  caret.append(label)
  return caret
}

export function renderSelection(user: Record<string, unknown>): { nodeName: string; class: string; style: string } {
  const { background } = caretLabelColours(typeof user.color === 'string' ? user.color : '')
  // 20 % of the colour (`33` alpha): the text stays readable under it
  return { nodeName: 'span', class: 'collaboration-carets__selection', style: `background-color: ${background}33` }
}

/** Everything the page's editor runs with. */
export function specPageExtensions(setup: SpecEditorSetup): AnyExtension[] {
  const { guest } = setup
  return [
    ...withNodeViews(setup.kind, setup.t, setup.attachments).map(extension => (guest && extension.name === N.link ? linkForGuests(extension, guest) : extension)),
    ...(kindIsSource(setup.kind) ? [SourceBehaviour(setup)] : [SpecBlockEdgeKeys, SpecTaskKeys, SpecListKeys, SpecDocumentEdgeKeys, ...specTableEditing(), specTableResizing(setup.t), SpecHints, SpecPageBehaviour(setup), SpecLargeDocument]),
    SpecTextLanguage,
    SteadyCollaboration.configure({ document: setup.doc, field: SPEC_COLLAB_FIELD, ySyncOptions: { onInvalidContent: error => setup.onInvalidContent?.(error) } }),
    // the carets are drawn again, and the person's own is sent, at most every 50 ms (`coalescedAwareness`)
    CollaborationCaret.configure({ provider: { awareness: coalescedAwareness(setup.provider.awareness as unknown as CaretAwareness) }, user: setup.user, render: user => renderCaret(user, document, setup.selfId === undefined ? undefined : { id: setup.selfId, label: setup.t('specs.editor.presence.elsewhere') }), selectionRender: renderSelection }),
  ]
}
