/**
 * What somebody has to repair at a maker that is ready to choose (BLD-1), from the answers that say it. Read on the day of `MAKERS_READ`:
 * https://api-docs.deepseek.com/quick_start/error_codes, https://console.groq.com/docs/errors, https://docs.cohere.com/reference/errors,
 * https://docs.together.ai/docs/error-codes, https://openrouter.ai/docs/api/reference/errors-and-debugging and https://docs.grok.com/developers/debugging
 */
import { type MakerId, makerOf } from '@nexgile/agent-spec/model-makers'
import { MORE_THAN_A_MINUTE } from './failures.ts'
import type { Repair, RepairOf } from './repair.ts'

const NO_MONEY = /payment_required|insufficient[_ ](balance|credits|funds|quota)|(exceeded|depleted) your (monthly|current) (included )?credits|used all available credits|credits are depleted|spend(ing)? (cut-?off|limit)/i
const MOST_OUTPUT = /max[_ `]*(?:completion[_ ])?tokens`? must be less than or equal to `?(\d+)/i
/** Whose money it is stands at the maker, and at Hugging Face and OpenRouter for all makers behind it. */
const MONEY_AT: Partial<Record<MakerId, string>> = {
  openai: 'https://platform.openai.com/settings/organization/billing', 'google-gemini': 'https://aistudio.google.com/billing', xai: 'https://console.x.ai', deepseek: 'https://platform.deepseek.com/top_up', groq: 'https://console.groq.com/settings/billing', 'hugging-face': 'https://huggingface.co/settings/billing', openrouter: 'https://openrouter.ai/settings/credits',
  cohere: 'https://dashboard.cohere.com/billing', together: 'https://api.together.ai/settings/billing',
}

export function makerRepair(name: string, maker: MakerId, model: string): RepairOf {
  const place = `the model "${model}" of the connection "${name}"`
  const its = makerOf(maker).name
  return (status, said): Repair | null => {
    if (status === null) return null
    if (status === 402 || NO_MONEY.test(said)) {
      const at = MONEY_AT[maker]
      // as with every limit another model steps in, and a run waits: with new money it goes on
      return { code: 'rate_limited', message: `The account at ${its} has no money left, or has reached a limit that somebody has set there, so ${place} does not answer${at === undefined ? '.' : `: look at ${at}.`}` }
    }
    const [, most] = MOST_OUTPUT.exec(said) ?? []
    if (status === 400 && most !== undefined) return { code: 'bad_request', message: `${place[0]!.toUpperCase()}${place.slice(1)} writes ${most} tokens at most, and it is asked for more: write "maxOutputTokens: ${most}" beside it.` }
    // no wait helps: the request alone is more than a minute has
    if ((status === 413 && /tokens per minute|\bTPM\b/i.test(said)) || (status === 429 && MORE_THAN_A_MINUTE.test(said))) return { code: 'too_long', message: `The text is longer than what the account at ${its} may send to ${place} in one minute: a higher limit there helps, or a shorter text.` }
    switch (maker) {
      case 'groq':
        if (status === 498) return { code: 'server_error', message: `${its} has no room for ${place} now.` }
        return null
      case 'cohere':
        return status === 498 ? { code: 'filtered', message: `${its} does not take a word that stands in the text for ${place}.` } : null
      case 'hugging-face':
        return /model_not_supported|not supported by any provider you have enabled/i.test(said) ? { code: 'model_gone', message: `None of the providers that the account at ${its} has switched on answers for ${place}: switch one on at https://huggingface.co/settings/inference-providers, or choose another model.` } : null
      case 'openrouter':
        if (/data policy|privacy settings/i.test(said)) return { code: 'not_allowed', message: `The settings of the account at ${its} let nobody who could answer for ${place} have your texts: change them at https://openrouter.ai/settings/privacy, or choose another model.` }
        return /no endpoints found that support/i.test(said) ? { code: 'bad_request', isLikely: true, message: `Nobody behind ${place} can do what was asked for, such as calling a tool: choose another model.` } : null
      default:
        return null
    }
  }
}
