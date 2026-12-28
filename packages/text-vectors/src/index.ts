/**
 * Vectors of texts (docs/adr/0021-search-by-meaning.md): the model, its files, and the process in which it computes. Specs uses it for
 * Knowledge, and the agent Runtime for the documents that agents search.
 */
export { EMBED_NEEDS_BYTES, EMBED_WORKER_PATH, EmbedClosed, EmbedUnavailable, processEmbedder, type EmbedKind, type KnowledgeEmbedder, type ProcessEmbedderOptions } from './embedder.ts'
export { fetchModel, type FetchModelOptions } from './fetch-model.ts'
export { freeMemoryBytes, macAvailableBytes, residentBytes } from './memory.ts'
export { devModelDir, EMBEDDING_MODEL, hasModelFiles, modelFileUrl, passageInput, type EmbeddingModel, type ModelFiles } from './model.ts'
export { decodeVector, encodeVector, MAX_TOKENS, type WorkerAnswer, type WorkerRequest } from './worker-protocol.ts'
