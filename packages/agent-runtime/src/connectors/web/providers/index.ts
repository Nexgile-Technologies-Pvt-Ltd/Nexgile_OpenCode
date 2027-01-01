/** Who searches. A further one is a file beside this one, its name in `SEARCHES` and its place in `USUAL_PLACE`. */
import type { SearchName } from '../settings.ts'
import { anthropic } from './anthropic.ts'
import { brave } from './brave.ts'
import { openai } from './openai.ts'
import { perplexity } from './perplexity.ts'
import type { SearchProvider } from './provider.ts'
import { tavily } from './tavily.ts'

export const PROVIDERS: Readonly<Record<SearchName, SearchProvider>> = { brave, tavily, perplexity, anthropic, openai }
export type { FoundPage, SearchAnswer, SearchAsked, SearchProvider, WebAnswer, WebQuestion } from './provider.ts'
