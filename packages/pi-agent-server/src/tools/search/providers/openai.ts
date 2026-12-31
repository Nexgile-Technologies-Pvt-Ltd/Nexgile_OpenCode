/**
 * Responses API search provider — works with any endpoint that implements the
 * OpenAI Responses API format with a built-in `web_search` tool.
 *
 * Supports:
 *   - api.openai.com/v1  (OpenAI direct)
 *   - openrouter.ai/api/v1  (OpenRouter)
 *   - Any future Responses API-compatible endpoint
 */

import type { WebSearchProvider, WebSearchResult } from '../types.ts';
import { responsesUse, type OnSearchUse } from '../use.ts';
import { parseResponsesApiResults, type ResponsesApiResponse } from './responses-api-parser.ts';

const DEFAULT_SEARCH_MODEL = 'gpt-6-luna';

export interface ResponsesApiSearchConfig {
  /** Base URL without trailing slash (e.g. "https://api.openai.com/v1") */
  apiBase: string;
  /** Bearer token for Authorization header */
  apiKey: string;
  /** Model to use for the search call (default: gpt-6-luna) */
  model?: string;
  /** Additional headers to include in the request */
  extraHeaders?: Record<string, string>;
  /** Display name for this provider (default: derived from apiBase) */
  displayName?: string;
  /** Hears what each search used. */
  onUse?: OnSearchUse;
}

export class ResponsesApiSearchProvider implements WebSearchProvider {
  name: string;

  constructor(private config: ResponsesApiSearchConfig) {
    this.name = config.displayName || deriveDisplayName(config.apiBase);
  }

  async search(query: string, count: number): Promise<WebSearchResult[]> {
    const model = this.config.model || DEFAULT_SEARCH_MODEL;
    const response = await fetch(`${this.config.apiBase}/responses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.config.apiKey}`,
        ...this.config.extraHeaders,
      },
      body: JSON.stringify({
        model,
        tools: [{ type: 'web_search' }],
        // One lookup, not research: keeps a reasoning model inside the timeout below
        reasoning: { effort: 'low' },
        input: `Search the web for: ${query}\n\nReturn the top ${count} results with title, URL, and a brief description.`,
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`${this.name} search failed (HTTP ${response.status}): ${errorText}`);
    }

    const data = (await response.json()) as ResponsesApiResponse;
    const use = responsesUse(data, model);
    if (use) this.config.onUse?.(use);
    return parseResponsesApiResults(data, query, count);
  }
}

/**
 * @deprecated Use `ResponsesApiSearchProvider` instead.
 * Kept as a re-export for backwards compatibility with existing imports.
 */
export const OpenAISearchProvider = ResponsesApiSearchProvider;

function deriveDisplayName(apiBase: string): string {
  if (apiBase.includes('openrouter')) return 'OpenRouter';
  if (apiBase.includes('openai.com')) return 'OpenAI';
  return 'Web Search';
}
