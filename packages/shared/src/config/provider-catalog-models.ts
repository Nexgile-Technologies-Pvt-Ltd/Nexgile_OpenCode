/**
 * Model registries for the providers PRV-01 added, ported from the Coding Agent
 * (`packages/types/src/providers/{sambanova,qwen-code,vertex}.ts` at f23a485).
 * Prices are USD per million tokens. `deprecated` rows stay so saved connections
 * still resolve; pickers hide them unless every row is deprecated.
 *
 * Fireworks AI, Baseten and Gemini on Vertex use the Pi SDK catalog instead
 * (newer, with prices), so they are not repeated here.
 */

import type { CatalogModel } from './provider-catalog.ts'

/**
 * https://docs.sambanova.ai/docs/en/models/sambacloud-models, checked 2026-12-21 with the live list at
 * https://api.sambanova.ai/v1/models. The API allows an answer as long as the whole context window;
 * `maxTokens` is sent with every request, so it stays well below that and leaves room for the prompt.
 * The first row a TAA build may offer is its default there (PRV-07).
 */
export const SAMBANOVA_MODELS: CatalogModel[] = [
  { id: 'MiniMax-M3.1-Flash', contextWindow: 1_048_576, maxTokens: 65_536, supportsImages: true, inputPrice: 0.3, outputPrice: 1.2, cacheReadsPrice: 0.03 },
  { id: 'GLM-5.3', contextWindow: 1_048_576, maxTokens: 65_536, supportsImages: false, inputPrice: 2.8, outputPrice: 8.8, cacheReadsPrice: 0.14, reasoning: true },
  { id: 'gpt-oss-120b', contextWindow: 131_072, maxTokens: 32_768, supportsImages: false, inputPrice: 0.22, outputPrice: 0.59 },
  { id: 'gemma-4-31B-it', contextWindow: 131_072, maxTokens: 32_768, supportsImages: true, inputPrice: 0.38, outputPrice: 1.15 },
  // No longer served
  { id: 'MiniMax-M3', contextWindow: 1_048_576, maxTokens: 32_768, supportsImages: false, inputPrice: 0.6, outputPrice: 2.4, cacheReadsPrice: 0.06, deprecated: true },
  { id: 'MiniMax-M2.7', contextWindow: 196_608, maxTokens: 8192, supportsImages: false, inputPrice: 0.6, outputPrice: 2.4, deprecated: true },
  { id: 'DeepSeek-V3.2', contextWindow: 32_768, maxTokens: 7168, supportsImages: false, inputPrice: 3, outputPrice: 4.5, deprecated: true },
  { id: 'DeepSeek-V3.1', contextWindow: 131_072, maxTokens: 7168, supportsImages: false, inputPrice: 3, outputPrice: 4.5, deprecated: true },
  { id: 'DeepSeek-V3-0324', contextWindow: 32_768, maxTokens: 8192, supportsImages: false, inputPrice: 3, outputPrice: 4.5, deprecated: true },
  { id: 'DeepSeek-R1', contextWindow: 32_768, maxTokens: 8192, supportsImages: false, inputPrice: 5, outputPrice: 7, reasoning: true, deprecated: true },
  { id: 'Meta-Llama-3.3-70B-Instruct', contextWindow: 131_072, maxTokens: 3072, supportsImages: false, inputPrice: 0.6, outputPrice: 1.2, deprecated: true },
  { id: 'Meta-Llama-3.1-8B-Instruct', contextWindow: 16_384, maxTokens: 8192, supportsImages: false, inputPrice: 0.1, outputPrice: 0.2, deprecated: true },
  { id: 'Llama-4-Maverick-17B-128E-Instruct', contextWindow: 131_072, maxTokens: 8192, supportsImages: true, inputPrice: 0.63, outputPrice: 1.8, deprecated: true },
  { id: 'Qwen3-32B', contextWindow: 8192, maxTokens: 8192, supportsImages: false, inputPrice: 0.4, outputPrice: 0.8, deprecated: true },
  { id: 'gemma-3-12b-it', contextWindow: 131_072, maxTokens: 8192, supportsImages: true, inputPrice: 0.35, outputPrice: 0.59, deprecated: true },
]

export const SAMBANOVA_DEFAULT_MODEL_ID = 'MiniMax-M3.1-Flash'

/**
 * Qwen discontinued the Qwen Code OAuth free tier, the only way this provider signs in,
 * on 2026-04-15, so both rows are deprecated (as in the reference).
 */
export const QWEN_CODE_MODELS: CatalogModel[] = [
  { id: 'qwen3-coder-plus', contextWindow: 1_000_000, maxTokens: 65_536, supportsImages: false, inputPrice: 0, outputPrice: 0, cacheReadsPrice: 0, cacheWritesPrice: 0, deprecated: true },
  { id: 'qwen3-coder-flash', contextWindow: 1_000_000, maxTokens: 65_536, supportsImages: false, inputPrice: 0, outputPrice: 0, cacheReadsPrice: 0, cacheWritesPrice: 0, deprecated: true },
]

export const QWEN_CODE_DEFAULT_MODEL_ID = 'qwen3-coder-plus'

/**
 * Claude on Vertex AI (Anthropic partner models), run through the Claude Agent SDK. Ids, limits and
 * prices of Anthropic's "Claude Models on Google Cloud (Google managed)" page, global endpoint
 * (us, eu and regional endpoints cost 10% more), checked 2026-12-21.
 */
export const VERTEX_CLAUDE_MODELS: CatalogModel[] = [
  { id: 'claude-opus-5-6', contextWindow: 1_000_000, maxTokens: 128_000, supportsImages: true, inputPrice: 4, outputPrice: 20, cacheReadsPrice: 0.2, cacheWritesPrice: 5 },
  { id: 'claude-opus-5-5', contextWindow: 1_000_000, maxTokens: 128_000, supportsImages: true, inputPrice: 4, outputPrice: 20, cacheReadsPrice: 0.2, cacheWritesPrice: 5 },
  { id: 'claude-opus-5', contextWindow: 1_000_000, maxTokens: 128_000, supportsImages: true, inputPrice: 5, outputPrice: 25, cacheReadsPrice: 0.5, cacheWritesPrice: 6.25 },
  { id: 'claude-opus-4-8', contextWindow: 1_000_000, maxTokens: 128_000, supportsImages: true, inputPrice: 5, outputPrice: 25, cacheReadsPrice: 0.5, cacheWritesPrice: 6.25 },
  { id: 'claude-opus-4-7', contextWindow: 1_000_000, maxTokens: 128_000, supportsImages: true, inputPrice: 5, outputPrice: 25, cacheReadsPrice: 0.5, cacheWritesPrice: 6.25 },
  { id: 'claude-opus-4-6', contextWindow: 200_000, maxTokens: 128_000, supportsImages: true, inputPrice: 5, outputPrice: 25, cacheReadsPrice: 0.5, cacheWritesPrice: 6.25, reasoning: true },
  { id: 'claude-sonnet-5-6', contextWindow: 1_000_000, maxTokens: 128_000, supportsImages: true, inputPrice: 2, outputPrice: 10, cacheReadsPrice: 0.1, cacheWritesPrice: 2.5 },
  { id: 'claude-sonnet-5-5', contextWindow: 1_000_000, maxTokens: 128_000, supportsImages: true, inputPrice: 2, outputPrice: 10, cacheReadsPrice: 0.1, cacheWritesPrice: 2.5 },
  { id: 'claude-sonnet-5', contextWindow: 1_000_000, maxTokens: 128_000, supportsImages: true, inputPrice: 2, outputPrice: 10, cacheReadsPrice: 0.2, cacheWritesPrice: 2.5 },
  { id: 'claude-sonnet-4-6', contextWindow: 200_000, maxTokens: 128_000, supportsImages: true, inputPrice: 3, outputPrice: 15, cacheReadsPrice: 0.3, cacheWritesPrice: 3.75, reasoning: true },
  { id: 'claude-haiku-5-5', contextWindow: 1_000_000, maxTokens: 128_000, supportsImages: true, inputPrice: 0.1, outputPrice: 0.5, cacheReadsPrice: 0.01, cacheWritesPrice: 0.125 },
  { id: 'claude-haiku-4-5@20251001', contextWindow: 200_000, maxTokens: 64_000, supportsImages: true, inputPrice: 1, outputPrice: 5, cacheReadsPrice: 0.1, cacheWritesPrice: 1.25, reasoning: true },
  { id: 'claude-fable-5-2', contextWindow: 1_000_000, maxTokens: 128_000, supportsImages: true, inputPrice: 8, outputPrice: 40, cacheReadsPrice: 0.2, cacheWritesPrice: 10 },
  { id: 'claude-fable-5-1', contextWindow: 1_000_000, maxTokens: 128_000, supportsImages: true, inputPrice: 10, outputPrice: 50, cacheReadsPrice: 0.25, cacheWritesPrice: 12.5 },
  { id: 'claude-fable-5', contextWindow: 1_000_000, maxTokens: 128_000, supportsImages: true, inputPrice: 10, outputPrice: 50, cacheReadsPrice: 1, cacheWritesPrice: 12.5 },
  // Deprecated or retired by Anthropic
  { id: 'claude-opus-4-5@20251101', contextWindow: 200_000, maxTokens: 64_000, supportsImages: true, inputPrice: 5, outputPrice: 25, cacheReadsPrice: 0.5, cacheWritesPrice: 6.25, reasoning: true, deprecated: true },
  { id: 'claude-opus-4-1@20250805', contextWindow: 200_000, maxTokens: 8192, supportsImages: true, inputPrice: 15, outputPrice: 75, cacheReadsPrice: 1.5, cacheWritesPrice: 18.75, reasoning: true, deprecated: true },
  { id: 'claude-opus-4@20250514', contextWindow: 200_000, maxTokens: 8192, supportsImages: true, inputPrice: 15, outputPrice: 75, cacheReadsPrice: 1.5, cacheWritesPrice: 18.75, deprecated: true },
  { id: 'claude-sonnet-4-5@20250929', contextWindow: 200_000, maxTokens: 8192, supportsImages: true, inputPrice: 3, outputPrice: 15, cacheReadsPrice: 0.3, cacheWritesPrice: 3.75, reasoning: true, deprecated: true },
  { id: 'claude-sonnet-4@20250514', contextWindow: 200_000, maxTokens: 8192, supportsImages: true, inputPrice: 3, outputPrice: 15, cacheReadsPrice: 0.3, cacheWritesPrice: 3.75, reasoning: true, deprecated: true },
  { id: 'claude-3-7-sonnet@20250219', contextWindow: 200_000, maxTokens: 8192, supportsImages: true, inputPrice: 3, outputPrice: 15, cacheReadsPrice: 0.3, cacheWritesPrice: 3.75, deprecated: true },
  { id: 'claude-3-5-sonnet-v2@20241022', contextWindow: 200_000, maxTokens: 8192, supportsImages: true, inputPrice: 3, outputPrice: 15, cacheReadsPrice: 0.3, cacheWritesPrice: 3.75, deprecated: true },
  { id: 'claude-3-5-sonnet@20240620', contextWindow: 200_000, maxTokens: 8192, supportsImages: true, inputPrice: 3, outputPrice: 15, cacheReadsPrice: 0.3, cacheWritesPrice: 3.75, deprecated: true },
  { id: 'claude-3-5-haiku@20241022', contextWindow: 200_000, maxTokens: 8192, supportsImages: false, inputPrice: 1, outputPrice: 5, cacheReadsPrice: 0.1, cacheWritesPrice: 1.25, deprecated: true },
  { id: 'claude-3-opus@20240229', contextWindow: 200_000, maxTokens: 4096, supportsImages: true, inputPrice: 15, outputPrice: 75, cacheReadsPrice: 1.5, cacheWritesPrice: 18.75, deprecated: true },
  { id: 'claude-3-haiku@20240307', contextWindow: 200_000, maxTokens: 4096, supportsImages: true, inputPrice: 0.25, outputPrice: 1.25, cacheReadsPrice: 0.03, cacheWritesPrice: 0.3, deprecated: true },
]

/** Not Opus 5.6: Vertex AI answers 403 for it until the Google Cloud project turns data sharing on. */
export const VERTEX_CLAUDE_DEFAULT_MODEL_ID = 'claude-opus-5-5'

/**
 * Claude models on Microsoft Foundry (COW-03): the Vertex rows Foundry serves, under their
 * Anthropic ids, which are also the names Foundry gives a deployment by default. A deployment
 * named after one of them gets its context window, output limit and prices; any other name is
 * kept as typed.
 */
export const FOUNDRY_CLAUDE_MODELS: CatalogModel[] = VERTEX_CLAUDE_MODELS
  .map(model => ({ ...model, id: model.id.replace(/@\d{8}$/, '') }))
  .filter(model => !/^claude-3|^claude-(sonnet|opus)-4$/.test(model.id))

/** Claude Code's own default on Foundry: Opus 5.6 is not offered hosted on Azure, Sonnet 5.6 is. */
export const FOUNDRY_CLAUDE_DEFAULT_MODEL_ID = 'claude-sonnet-5-6'
