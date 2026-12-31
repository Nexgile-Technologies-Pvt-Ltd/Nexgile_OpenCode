/** The days on which the makers that are ready to choose (BLD-1) switch a model off, as their pages said it on the day of `MAKERS_READ`. OpenAI's are in `end-of-life.ts`, and those of OpenRouter in its list. */
import type { MakerId } from '@nexgile/agent-spec/model-makers'
import type { Page } from './end-of-life.ts'

/** From then on Google answers with the model that it names, which costs something else and writes something else. */
const GEMINI: Page = {
  page: 'https://aistudio.google.com/docs/deprecations',
  ends: [
    ['gemini-2.0-flash gemini-2.0-flash-001', '2026-06-01', 'gemini-3.6-flash'],
    ['gemini-2.0-flash-lite gemini-2.0-flash-lite-001', '2026-06-01', 'gemini-3.1-flash-lite'],
    ['gemini-2.5-pro', '2026-12-01', 'gemini-3.8-flash'],
    ['gemini-2.5-flash', '2026-12-01', 'gemini-3.5-flash-lite'],
    ['gemini-3-pro-preview', '2026-03-09', 'gemini-3.1-pro-preview'],
    ['gemini-3.1-flash-lite-preview', '2026-05-25', 'gemini-3.1-flash-lite'],
    ['gemini-3.1-flash-lite', '2027-05-07', 'gemini-3.5-flash-lite'],
    ['gemini-4-argon', '2026-12-15', 'gemini-4-carbon'],
  ],
}
const DEEPSEEK: Page = { page: 'https://api-docs.deepseek.com/updates', ends: [['deepseek-chat deepseek-reasoner', '2026-07-24', 'deepseek-flash']] }
const GROQ: Page = {
  page: 'https://console.groq.com/docs/deprecations',
  ends: [
    ['meta-llama/llama-4-maverick-17b-128e-instruct', '2026-03-09', 'openai/gpt-oss-120b'],
    ['moonshotai/kimi-k2-instruct-0905', '2026-04-15', 'openai/gpt-oss-120b'],
    ['qwen/qwen3-32b meta-llama/llama-4-scout-17b-16e-instruct', '2026-07-17', 'openai/gpt-oss-120b'],
    ['llama-3.1-8b-instant', '2026-08-16', 'openai/gpt-oss-20b'],
    ['llama-3.3-70b-versatile', '2026-08-16', 'openai/gpt-oss-120b'],
    ['qwen/qwen3.6-27b', '2026-09-14', 'qwen/qwen3.8-27b'],
    ['groq/compound groq/compound-mini', '2026-09-21'],
  ],
}
const MISTRAL: Page = {
  page: 'https://docs.mistral.ai/models',
  ends: [
    ['pixtral-large-2411 pixtral-large-latest mistral-large-2411 devstral-medium-2507', '2026-05-31', 'mistral-medium-2604'],
    ['mistral-small-2506 magistral-small-2509 magistral-small-latest', '2026-07-31', 'mistral-small-2603'],
    ['open-mistral-nemo-2407 open-mistral-nemo', '2026-07-31', 'ministral-8b-2512'],
    ['magistral-medium-2509 magistral-medium-latest devstral-2512 devstral-latest devstral-medium-latest', '2026-07-31', 'mistral-medium-2604'],
    ['mistral-medium-2505 mistral-medium-2508', '2026-08-31', 'mistral-medium-2604'],
    ['zai-glm-5-2 glm-5-2', '2026-10-31', 'zai-glm-5-3'],
    ['codestral-2508 codestral-latest', '2026-12-31'],
    ['mistral-large-2512 mistral-medium-3-5 mistral-medium-2604 mistral-medium-latest', '2027-04-30', 'mistral-large-4'],
  ],
}
const TOGETHER: Page = {
  page: 'https://docs.together.ai/docs/deprecations',
  ends: [
    ['openai/gpt-oss-20b google/gemma-4-31B-it thinkingmachines/Inkling-Small', '2026-09-15'],
    ['meta-llama/Llama-3.3-70B-Instruct-Turbo deepseek-ai/DeepSeek-V4-Flash-0731', '2026-10-22'],
    ['Qwen/Qwen3.8-2.4T-A95B', '2026-11-04'],
    ['MiniMaxAI/MiniMax-M3', '2026-11-07'],
    ['deepseek-ai/DeepSeek-V4-Pro-0813 thinkingmachines/Inkling openai/gpt-oss-120b', '2026-12-09'],
    ['reflection/Beam-1.0-501B-A23B', '2026-12-18', 'thinkingmachines/Inkling-2-Small'],
    ['Qwen/Qwen3.8-Flash Qwen/Qwen4-Max Qwen/Qwen3.7-Max Qwen/Qwen3.7-Plus Qwen/Qwen3.6-Plus', '2027-01-04'],
  ],
}

export const MAKER_ENDS: Partial<Record<MakerId, Page>> = { 'google-gemini': GEMINI, deepseek: DEEPSEEK, groq: GROQ, mistral: MISTRAL, together: TOGETHER }
