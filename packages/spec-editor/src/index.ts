/**
 * @nexgile/spec-editor: the document model of collaborative specs. One editor schema for every
 * spec document kind (the same list of TipTap extensions on the server and in the browser), and a
 * Markdown codec that writes back, byte for byte, every part of a document an edit did not touch.
 * Browser-safe and Bun-safe: no React, no Node built-ins. See README.md.
 */

export {
  SPEC_DOCUMENT_KINDS,
  SPECS_MAX_DOCUMENT_BYTES,
  SpecDocTooLarge,
  assertSpecDocSize,
  isSpecDocumentKind,
  kindHasFrontMatter,
  utf8Length,
  type SpecDocumentKind,
} from './kinds.ts'
export { END_OF_DOCUMENT, MARK_ATTRS, MARK_ORDER, N, NODE_ATTRS, SOURCE_ATTRS, SOURCED_NODES, TASK_STATES, type MarkJSON, type NodeName, type SourceAttr, type TaskStateChar } from './nodes.ts'
export { specEditorExtensions, specSchema } from './schema.ts'
export { parseSpecMarkdown, roundTrip, serializeSpecDoc, specDocMetaOf, splitSpecBlocks, type SpecDocMeta } from './codec.ts'
export { SpecSerializeError } from './serialize.ts'
export { insertTask, readSpecTasks, removeTask, setTaskMeta, setTaskState, type NewSpecTask, type SpecTaskNode } from './tasks.ts'
export { MAX_NESTING } from './blocks.ts'
export { isSafeHref, isSafeImageSrc } from './links.ts'
