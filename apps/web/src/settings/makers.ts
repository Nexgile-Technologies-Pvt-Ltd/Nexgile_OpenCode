/**
 * The makers of models that stand ready to choose on the AI page (BLD-1, #2200, behind `studio.gaps.mdl`): the same ones, in the same order, as in the Console of a
 * Runtime (docs/agents/models.md#makers-that-are-ready-to-choose). What each can, and what it says about the texts that it gets, stands in
 * `packages/agent-spec/src/model-makers`. Here stands only which preset of a shared connection leads to which of them.
 */
import { makerAt, type DataPlace, MAKER_IDS, type MakerId, type ModelMaker, makerOf, whoGets } from '@nexgile/agent-spec/model-makers'

const PRESETS_OF: Readonly<Record<MakerId, readonly string[]>> = {
  'google-gemini': ['google'],
  deepseek: ['deepseek'],
  groq: ['groq'],
  'hugging-face': ['huggingface'],
  'nvidia-nim': ['nvidia'],
  xai: ['xai'],
  openai: ['openai', 'openai-eu', 'openai-us'],
  mistral: ['mistral'],
  cohere: ['cohere'],
  openrouter: ['openrouter'],
  together: ['together'],
}
/** In the order of the list. */
export const READY_PRESETS: readonly string[] = MAKER_IDS.flatMap((id) => PRESETS_OF[id])
/** The engine knows no models of Cohere, so the form offers these names. */
export const COHERE_MODELS: readonly string[] = ['command-a-plus-05-2026', 'command-a-03-2025', 'command-a-reasoning-08-2025', 'command-r-plus-08-2024', 'command-r-08-2024']

export interface MakerNow {
  maker: ModelMaker
  /** Whether a text goes to the maker itself, whose limits and promises hold then. It does not with the address of somebody else, such as a server of one's own. */
  isAtMaker: boolean
  /** Into which parts of the world. */
  places: readonly DataPlace[]
}
/** Who gets a text of a connection with this preset. Null: nobody has read what this provider says. `usual`: the address of the preset. */
export function makerNow(presetId: string, address: string, usual: string): MakerNow | null {
  const id = MAKER_IDS.find((one) => PRESETS_OF[one].includes(presetId))
  if (!id) return null
  const to = address.trim() || usual
  return { maker: makerOf(id), isAtMaker: makerAt(to)?.maker === id, places: whoGets({ kind: 'openai-compatible', address: to, maker: id }).places }
}
