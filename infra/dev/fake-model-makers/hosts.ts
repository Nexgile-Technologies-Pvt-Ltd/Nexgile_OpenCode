/** The makers of models that `../fake-model-makers.ts` plays, by the names under which the Runtime asks them. Its test holds them beside `packages/agent-spec/src/model-makers`. */
export const MODEL_MAKER_HOSTS = [
  'generativelanguage.googleapis.com', 'api.deepseek.com', 'api.groq.com', 'router.huggingface.co', 'integrate.api.nvidia.com', 'api.grok.com',
  'us.api.grok.com', 'api.openai.com', 'eu.api.openai.com', 'us.api.openai.com', 'api.mistral.ai', 'api.eu.mistral.ai',
  'api.us.mistral.ai', 'api.cohere.ai', 'openrouter.ai', 'api.together.ai', 'us-api.together.ai',
] as const
