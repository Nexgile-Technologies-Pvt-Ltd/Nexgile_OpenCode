/**
 * Spec task markers in Markdown: tasks.md, and the chat replies that quote it.
 *
 * A spec's tasks.md marks an optional task with `*` straight after its checkbox
 * (`- [ ]* 4. Update the README`), and Nexgile Code writes `[~]` (queued) and `[-]`
 * (in progress) while tasks run, as `@nexgile/shared` `specs/tasks-md.ts` reads them.
 * GFM makes a checkbox only of `[ ]`, `[x]` or `[X]` followed by a space, so these lines
 * showed the raw marker ("[ ]* 4. Update README") and no checkbox, in chat and in the
 * tasks.md preview.
 *
 * Runs after remark-gfm. A list item GFM left without a checkbox, whose first paragraph
 * starts with one of these markers, gets the checkbox (ticked for x), loses the marker,
 * and gets a `spec-task-tag` element per tag at the start of that paragraph, which
 * Markdown.tsx renders as a small label ("optional", "queued", "in progress"). A task
 * indented under an optional task is labelled optional too, as the spec parser reads it
 * (`- [ ] 4.1` under `- [ ]* 4.`); the bullets under a task that are not tasks
 * (`_Requirements: …_`) get no label.
 */

import type { Plugin } from 'unified'
import type { ListItem, Parent, PhrasingContent, Root } from 'mdast'

export type SpecTaskTagKind = 'optional' | 'queued' | 'in-progress'

/** The hast element (and react-markdown component name) a tag renders as. */
export const SPEC_TASK_TAG_ELEMENT = 'spec-task-tag'
/** The attribute carrying the tag's kind. */
export const SPEC_TASK_TAG_ATTRIBUTE = 'data-spec-task-tag'

/** `[ ]*`, `[x]*`, `[~]`, `[-]*`… then whitespace, at the start of the item's text. */
const SPEC_TASK_MARKER_RE = /^\[([ xX~-])\](\*)?[ \t]+/

interface SpecTaskTagNode {
  type: 'specTaskTag'
  children: []
  data: {
    hName: typeof SPEC_TASK_TAG_ELEMENT
    hProperties: { [SPEC_TASK_TAG_ATTRIBUTE]: SpecTaskTagKind }
  }
}

function tagNode(kind: SpecTaskTagKind): PhrasingContent {
  const node: SpecTaskTagNode = {
    type: 'specTaskTag',
    children: [],
    data: { hName: SPEC_TASK_TAG_ELEMENT, hProperties: { [SPEC_TASK_TAG_ATTRIBUTE]: kind } },
  }
  return node as unknown as PhrasingContent
}

const isTagNode = (node: PhrasingContent) => (node as { type: string }).type === 'specTaskTag'

/** Adds a label after the task's labels so far ("in progress", then "optional"). */
function addTag(item: ListItem, kind: SpecTaskTagKind): void {
  const paragraph = item.children[0]
  if (!paragraph || paragraph.type !== 'paragraph') return
  let at = 0
  while (at < paragraph.children.length && isTagNode(paragraph.children[at]!)) at++
  paragraph.children.splice(at, 0, tagNode(kind))
}

/** Turns a spec task marker into the checkbox and its labels. True when the item is marked optional. */
function markItem(item: ListItem): boolean {
  if (typeof item.checked === 'boolean') return false
  const paragraph = item.children[0]
  if (!paragraph || paragraph.type !== 'paragraph') return false
  const text = paragraph.children[0]
  if (!text || text.type !== 'text') return false
  const match = SPEC_TASK_MARKER_RE.exec(text.value)
  if (!match) return false
  const mark = match[1]!
  const optional = match[2] === '*'
  // `[ ]`/`[x]` without `*` would already be GFM's checkbox: anything left is not a task line.
  if (!optional && mark !== '~' && mark !== '-') return false

  item.checked = mark === 'x' || mark === 'X'
  const cut = match[0].length
  text.value = text.value.slice(cut)
  const start = text.position?.start
  if (start) {
    start.column += cut
    if (typeof start.offset === 'number') start.offset += cut
  }
  if (!text.value) paragraph.children.shift()

  if (mark === '~') addTag(item, 'queued')
  if (mark === '-') addTag(item, 'in-progress')
  if (optional) addTag(item, 'optional')
  return optional
}

/** Parents before their children, so a task knows whether a task it is indented under is optional. */
function walk(parent: Parent, underOptionalTask: boolean): void {
  for (const child of parent.children) {
    let optional = underOptionalTask
    if (child.type === 'listItem') {
      if (markItem(child)) optional = true
      else if (underOptionalTask && typeof child.checked === 'boolean') addTag(child, 'optional')
    }
    if ('children' in child) walk(child as Parent, optional)
  }
}

const remarkSpecTaskMarkers: Plugin<[], Root> = () => {
  return (tree: Root) => {
    walk(tree, false)
  }
}

export default remarkSpecTaskMarkers
