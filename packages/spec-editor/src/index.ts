/**
 * @nexgile/spec-editor: the document model of collaborative specs. One editor schema for every
 * spec document kind (the same list of TipTap extensions on the server and in the browser), a
 * Markdown codec that writes back, byte for byte, every part of a document an edit did not touch,
 * the task reader and edits, and the D5 adapter to the CRDT document (Yjs). Browser-safe and
 * Bun-safe: no React, no Node built-ins. See README.md.
 */

export {
  SPEC_DOCUMENT_KINDS,
  KNOWLEDGE_DOCUMENT_MAX_BYTES,
  MARKDOWN_DOCUMENT_KINDS,
  SPECS_MAX_DOCUMENT_BYTES,
  SpecDocTooLarge,
  assertSpecDocSize,
  documentByteLimit,
  documentMaxBytes,
  isSpecDocumentKind,
  kindHasFrontMatter,
  kindHasLanguageOnly,
  kindNamesItems,
  kindIsSource,
  utf8Length,
  type SpecDocumentKind,
} from './kinds.ts'
export { BLOCK_SUGGESTION_NODES, END_OF_DOCUMENT, MARK_ATTRS, MARK_ORDER, N, NODE_ATTRS, SOURCE_ATTRS, SOURCED_NODES, TASK_STATES, type MarkJSON, type NodeName, type SourceAttr, type TaskStateChar } from './nodes.ts'
export { specEditorExtensions, specSchema } from './schema.ts'
export { parseSpecMarkdown, roundTrip, serializeSpecDoc, serializeSpecDocWithLines, specDocMetaOf, splitSpecBlocks, type SpecDocMeta } from './codec.ts'
export { isSourceDoc, lineChanges, sourceBlockText, sourceLines, type TextChange } from './source-text.ts'
export { itemNumbers, SpecSerializeError } from './serialize.ts'
export { deleteAcrossTasks, insertTask, leaveList, readSpecTasks, removeMetaLine, removeTask, removeTaskLine, setTaskMeta, setTaskState, splitListLine, type NewSpecTask, type SpecTaskNode } from './tasks.ts'
export { MAX_NESTING } from './blocks.ts'
export { blocksOfPastedMarkdown } from './paste.ts'
export {
  NODE_USE,
  PICTURE_CHARACTER,
  acceptedOffset,
  acceptedTree,
  documentTree,
  headingsOfTree,
  inlineByPlace,
  inlineText,
  placeFingerprint,
  placeOfPosition,
  placedTexts,
  textBlocks,
  type PlacedText,
  type PlacedTextBlock,
  type TaskState,
  type TreeBlock,
  type TreeBlockType,
  type TreeCell,
  type TreeChange,
  type TreeInline,
  type TreePicture,
  type TreeTaskLine,
  type TreeText,
} from './document-tree.ts'
export { HeadingAnchors, combineDocuments, type CombineInput, type CombinedDocument, type CombinedFile, type CombinedFolder, type CombinedGroup, type CombinedItem } from './combine.ts'
export {
  FRONT_MATTER_EDIT_MAX_BYTES,
  FRONT_MATTER_MAX_ALIAS_COUNT,
  FrontMatterNotEditable,
  bodyOfMarkdown,
  frontMatterChanges,
  frontMatterFieldIssues,
  frontMatterOfDoc,
  frontMatterOfMarkdown,
  frontMatterProblem,
  readFrontMatter,
  replaceFrontMatter,
  setFrontMatterFields,
  type FrontMatterChangedField,
  type FrontMatterFieldIssue,
  type FrontMatterFields,
  type FrontMatterProblem,
  type FrontMatterState,
} from './front-matter.ts'
export { isSafeHref, isSafeImageSrc } from './links.ts'
export { newItemsOf, type NewItem } from './new-items.ts'
export { furtherBlocks, hasNewLines, insertPlace, newLinesPlace, numberedFrom, ownWordsAt, type NewLinesPlace } from './new-lines.ts'
export { EMBED_MARKER, embedLine, isEmbedHref, parseEmbedLine, type EmbedAttrs } from './embeds.ts'
export { isTableAlign, TABLE_ALIGNS, type TableAlign } from './tables.ts'
export { SpecDocumentEdgeKeys, toDocumentEdge } from './document-edges.ts'
export { joinListsBackward, SpecListKeys } from './list-keys.ts'
export {
  columnAlignAt,
  insertTable,
  isTableCell,
  newTable,
  setColumnAlign,
  SpecTableBehaviour,
  SpecTableKeys,
  specTableEditing,
  TABLE_COMMANDS,
  type TableCommandId,
} from './table-editing.ts'
export {
  ownInsertedText,
  SUGGESTION_KINDS,
  SuggestionTargetError,
  blockSuggestionOf,
  decideSuggestion,
  isSuggestionMark,
  mayAddSuggestions,
  overtakenBy,
  proposeBlockSuggestion,
  proposeInsertions,
  proposeSuggestion,
  replacesNothing,
  rivalsAmong,
  suggestionIdOf,
  suggestionIdsAt,
  suggestionMark,
  suggestionPartKind,
  suggestionsIn,
  withoutTheirHeading,
  type ProposedBlockSuggestion,
  type ProposedSuggestion,
  type SuggestionDecision,
  type SuggestionInDoc,
  type SuggestionKind,
  type SuggestionPart,
  type SuggestionPartKind,
  type SuggestionTargetReason,
} from './suggestions.ts'
export { editInTurn, ownAround, ownTextIn, proposeTyped, TYPED_ON_MS, type TypedSuggestion } from './typed-suggestion.ts'
export { applyUndo, findUndo, reopen, reopenPlaces, storedUndo, undoPlaces, type ReopenPlace, type StoredUndoPlace, type UndoPlace } from './decision-undo.ts'
export {
  findQuoteInDoc,
  SPEC_COLLAB_FIELD,
  SPEC_QUOTE_LIMITS,
  yjsAdapter,
  type CollabDoc,
  type CollabDocAdapter,
  type PlacedComment,
  type SpecAlike,
  type SpecAnchor,
  type SpecQuote,
  type ValidateUpdateResult,
} from './collab/adapter.ts'
export {
  COLLAB_CLOSE,
  COLLAB_MESSAGE,
  backoffDelay,
  clearOfflineCopies,
  clearOfflineCopiesOf,
  createCollabProvider,
  offlineDatabaseName,
  type CollabProvider,
  type CollabProviderOptions,
  type CollabReadOnlyReason,
  type CollabSocket,
  type CollabStatus,
  type CollabTicket,
} from './collab/provider.ts'
export {
  parseProjectEvent,
  projectEventsUrl,
  subscribeProjectEvents,
  type EventSourceFactory,
  type EventSourceLike,
  type ProjectEvent,
  type ProjectEventsStatus,
  type SubscribeProjectEventsOptions,
} from './collab/events.ts'
