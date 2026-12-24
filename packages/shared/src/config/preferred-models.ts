/**
 * The models Nexgile prefers of each provider, best first: plain data without imports, so a page of the web app can
 * offer them (Organisation settings > AI) without loading the connections' code. `llm-connections.ts` hands them on.
 */

/** OpenAI's models on its own API and on Azure, newest first (see PI_PREFERRED_DEFAULTS). */
const OPENAI_PREFERRED_MODELS: string[] = ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna', 'gpt-6.2-astra', 'gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.5', 'gpt-5.4', 'gpt-5.2', 'gpt-5.1'];

/**
 * Preferred default model IDs per Pi auth provider.
 * The Pi SDK returns models in arbitrary order (alphabetical by ID), which means
 * deprecated models like claude-3-5-haiku-20241022 can end up first.
 * This map ensures getDefaultModelForConnection() picks a modern, capable model,
 * and orders the model lists Craft stores (sortPiModelsByPreference), so it is also
 * the order of the model menu: keep a provider's current generation together.
 *
 * Format: bare model IDs (without pi/ prefix). Matched against pi/{id} or pi/{id}-*.
 */
export const PI_PREFERRED_DEFAULTS: Record<string, string[]> = {
  // TODO(opus-4.6-sunset): drop 'claude-opus-4-6' from anthropic and amazon-bedrock
  // when Opus 4.6 is deprecated.
  // Opus 5.6 (in the Pi catalog since SDK 1.11.0) is the default for new
  // connections, matching the Claude Agent SDK path; older Opus generations follow.
  anthropic: ['claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8', 'claude-opus-4-7', 'claude-opus-4-6', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-fable-5', 'claude-sonnet-5-6', 'claude-sonnet-5-5', 'claude-sonnet-5', 'claude-sonnet-4-6', 'claude-haiku-5-5', 'claude-haiku-4-5'],
  // The newest Astra is the default for new connections, on the API-key and the
  // ChatGPT-account (openai-codex) flows alike: GPT-6.3 Astra since Pi 1.11.0 (same
  // price as GPT-6.2 Astra), then GPT-6.2 Sol, then the previous generations.
  openai: OPENAI_PREFERRED_MODELS,
  // Azure deployments are named by the customer; the list mirrors OpenAI's.
  azure: OPENAI_PREFERRED_MODELS,
  'openai-codex': ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna', 'gpt-6.2-astra', 'gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.5'],
  // Gemini Helium leads because an API key without billing can call it. Gemini Neon and
  // Carbon are stronger but have no free tier, so as the default they would fail the
  // connection test of every free AI Studio key. Preview models stay unranked.
  google: ['gemini-helium', 'gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.5-flash'],
  // Google Cloud projects are always billed, and the Pi catalog lists no Helium there.
  'google-vertex': ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.5-flash'],
  // Pi 0.86.0 replaced the retired `deepseek-v4-flash` alias (and the experimental
  // vision variant) with `deepseek-flash`; stored ids migrate via DEPRECATED_MODEL_REPLACEMENTS.
  deepseek: ['deepseek-v4-pro', 'deepseek-flash'],
  // Moonshot retires the whole K2 series at the end of December 2026.
  moonshotai: ['kimi-k3.1-pro', 'kimi-k3', 'kimi-k3.1-pro-highspeed'],
  'moonshotai-cn': ['kimi-k3.1-pro', 'kimi-k3', 'kimi-k3.1-pro-highspeed'],
  'kimi-coding': ['k3.1-pro', 'k3', 'k3.1-pro-highspeed', 'k3-256k', 'kimi-for-coding'],
  xai: ['grok-4.7', 'grok-4.6', 'grok-4.5', 'grok-4.3'],
  zai: ['glm-5.4', 'glm-5.3', 'glm-5.3-flash'],
  'zai-coding-cn': ['glm-5.4', 'glm-5.3', 'glm-5.3-flash'],
  // The catalog also lists DeepSeek-Flash on MiniMax's own endpoint, first in the alphabet.
  minimax: ['MiniMax-M4', 'MiniMax-M4-Highspeed', 'MiniMax-M3.1-Flash', 'MiniMax-M3'],
  'minimax-cn': ['MiniMax-M4', 'MiniMax-M4-Highspeed', 'MiniMax-M3.1-Flash', 'MiniMax-M3'],
  mistral: ['mistral-large-4', 'mistral-medium-latest', 'mistral-5-flash', 'mistral-5-nano', 'mistral-small-latest', 'codestral-latest'],
  // Copilot's catalog writes Claude versions with dots (claude-sonnet-5.6). Sonnet 5.6 is on
  // every Copilot plan; Opus 5.6 needs Pro+ or higher, so it is listed but not the default.
  'github-copilot': ['claude-sonnet-5.6', 'claude-sonnet-5.5', 'claude-opus-5.6', 'claude-opus-5.5', 'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-sol', 'claude-haiku-5.5', 'claude-haiku-4.5'],
  // Bedrock refuses Opus 5.6 until the AWS account turns on its data retention mode, so
  // Opus 5.5 stays the default there and 5.6 comes right after it.
  'amazon-bedrock': ['claude-opus-5-5', 'claude-opus-5-6', 'claude-opus-5', 'claude-opus-4-8', 'claude-opus-4-7', 'claude-opus-4-6', 'claude-sonnet-5-6', 'claude-sonnet-5-5', 'claude-sonnet-5', 'claude-sonnet-4-6', 'claude-haiku-5-5', 'claude-haiku-4-5'],
  // Cloudflare AI Gateway proxies Anthropic, OpenAI and Workers AI; Claude first.
  'cloudflare-ai-gateway': ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2', 'claude-fable-5-1', 'gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6-astra', 'gpt-6.2-sol', 'gpt-6.1-sol', 'claude-haiku-5-5', 'claude-haiku-4-5'],
  // Catalogs of many labs: the current model of each, so a new connection does not start with
  // whatever is first in the alphabet or most expensive.
  openrouter: ['anthropic/claude-opus-5.6', 'anthropic/claude-sonnet-5.6', 'openai/gpt-6.3-astra', 'openai/gpt-6.2-sol', 'google/gemini-4-neon', 'google/gemini-helium', 'moonshotai/kimi-k3.1-pro', 'z-ai/glm-5.4', 'x-ai/grok-4.7', 'minimax/minimax-m4', 'deepseek/deepseek-v4-pro', 'anthropic/claude-haiku-5.5'],
  'vercel-ai-gateway': ['anthropic/claude-opus-5.6', 'anthropic/claude-sonnet-5.6', 'openai/gpt-6.3-astra', 'openai/gpt-6.2-sol', 'google/gemini-4-neon', 'google/gemini-helium', 'moonshotai/kimi-k3.1-pro', 'zai/glm-5.4', 'spacexai/grok-4.7', 'minimax/minimax-m4', 'deepseek/deepseek-v4-pro', 'anthropic/claude-haiku-5.5'],
  huggingface: ['moonshotai/Kimi-K3.1-Pro', 'zai-org/GLM-5.3', 'deepseek-ai/DeepSeek-V4.1-Flash-1214', 'MiniMaxAI/MiniMax-M3.1-Flash', 'mistralai/Mistral-Large-4-1T-A52B', 'openai/gpt-oss-120b'],
  groq: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'],
  cerebras: ['gpt-oss-120b', 'qwen-3.8-27b', 'inkling-2-small'],
};
