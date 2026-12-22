/**
 * Local codebase index (Node only): symbol + lexical search over a workspace folder, kept
 * current by a file watcher. Used by the `#codebase` context provider.
 */

export * from './codebase-index.ts'
export * from './registry.ts'
export { extractSymbols, fileExtension, isDatabaseCode, type CodeSymbol, type SymbolKind } from './symbols.ts'
export { chunkLines, type ChunkRange } from './chunker.ts'
export { tokenize, queryTerms, splitIdentifier } from './tokenize.ts'
export { IgnoreRules, walkIndexableFiles, isIndexableFileName, DEFAULT_WALK_LIMITS, type WalkLimits } from './walker.ts'
export { TreeWatcher } from './watcher.ts'
export { classifyPath, manyUnknownTypes, type LeftOut, type LeftOutGroup, type LeftOutReason, type PathVerdict } from './file-rules.ts'
export {
  cleanFolderPath,
  contentFactsOf,
  RepositoryRules,
  type CodeRules,
  type ContentReport,
  type FolderChoice,
} from './repository-rules.ts'
