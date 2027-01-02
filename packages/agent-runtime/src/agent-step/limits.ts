/**
 * The limits of one agent step (RTM-4): money, tokens, model calls, tool calls and time. Pure arithmetic on what was
 * used so far. The loop asks before each call, with the most that this call can use, so a limit is never found out
 * afterwards.
 */

import type { Decimal } from '../contracts/index.ts'

/** The limits of a step. */
export interface StepLimits {
  /** In US dollars, like the prices of the models. `null`: the package sets no money limit. */
  costUsd: Decimal | null
  tokens: number | null
  modelCalls: number
  toolCalls: number
  /** Time at work, in milliseconds. Waiting for a person, or for a model to be available again, does not count. */
  activeMs: number
  /** Why no call may start at all, such as a budget in a currency whose worth nobody wrote down. */
  blocked?: LimitHit
}

/** What a step used so far. */
export interface StepUse {
  /** In whole billionths of a US dollar, so that sums stay exact. */
  cost: number
  tokens: number
  modelCalls: number
  toolCalls: number
  activeMs: number
  /** Calls of which nobody could say what they used. They are counted with the most. */
  unsaid: number
}

/** The most that one model call can use. */
export interface HighestUse {
  /** In billionths of a US dollar. `null`: nobody has set a price for the model. */
  cost: number | null
  tokens: number
  /**
   * How much of it is for words that the Runtime adds by itself, such as how to answer somebody who was hurt. Whoever has set the limit could not know them. So each call of
   * the step may use this much more, or exactly the letters that matter most would have no answer.
   */
  ofRuntime?: { cost: number; tokens: number }
}

/** `budget_over`: a budget of the area has no room (docs/agents/budgets.md). The others are limits of the step itself. */
export type LimitCode = 'budget_over' | 'budget_reached' | 'too_many_tokens' | 'too_many_calls' | 'too_slow' | 'price_unknown'

export interface LimitHit {
  code: LimitCode
  message: string
}

export function emptyUse(): StepUse {
  return { cost: 0, tokens: 0, modelCalls: 0, toolCalls: 0, activeMs: 0, unsaid: 0 }
}

/** The limit that forbids the next model call, or null when it may start. */
export function limitForModelCall(use: StepUse, limits: StepLimits, highest: HighestUse): LimitHit | null {
  if (limits.blocked) return limits.blocked
  if (use.activeMs >= limits.activeMs) return outOfTime(limits)
  if (use.modelCalls >= limits.modelCalls) {
    return {
      code: 'too_many_calls',
      message: `The step may call its model ${times(limits.modelCalls)}, and has done so without a final answer.`,
    }
  }
  const calls = use.modelCalls + 1
  if (limits.tokens !== null && use.tokens + highest.tokens - calls * (highest.ofRuntime?.tokens ?? 0) > limits.tokens) {
    return {
      code: 'too_many_tokens',
      message:
        `The step may use ${limits.tokens} tokens. It has used ${use.tokens}, ` +
        `and the next model call can use up to ${highest.tokens}.${unsaid(use)}`,
    }
  }
  if (limits.costUsd !== null) {
    if (highest.cost === null) {
      return {
        code: 'price_unknown',
        message:
          'The step has a money limit, and nobody has set a price for its model. ' +
          'Set the price of the model in the settings. For a model that costs nothing it is "0".',
      }
    }
    if (use.cost + highest.cost - calls * (highest.ofRuntime?.cost ?? 0) > moneyToBillionths(limits.costUsd)) {
      return {
        code: 'budget_reached',
        message:
          `The step may cost ${limits.costUsd} US dollars. It has cost ${asMoney(use.cost)}, ` +
          `and the next model call can cost up to ${asMoney(highest.cost)}.${unsaid(use)}`,
      }
    }
  }
  return null
}

/**
 * The limit that forbids the tool calls of one answer, or null when all of them may start. Either all start or none:
 * a step that ends in the middle of an answer would leave half of its work in the business system.
 */
export function limitForToolCalls(use: StepUse, limits: StepLimits, calls: number): LimitHit | null {
  if (calls === 0) return null
  if (use.activeMs >= limits.activeMs) return outOfTime(limits)
  if (use.toolCalls + calls > limits.toolCalls) {
    return {
      code: 'too_many_calls',
      message:
        `The step may call tools ${times(limits.toolCalls)}. It has done so ${times(use.toolCalls)}, ` +
        `and the last answer asked for ${calls} more. None of these was started.`,
    }
  }
  return null
}

/**
 * Turns decimal text ("0.10") into whole billionths. A limit is rounded down and a cost is rounded up, so rounding
 * never lets a step spend more than its limit.
 */
export function moneyToBillionths(amount: Decimal, round: 'down' | 'up' = 'down'): number {
  const match = /^(\d{1,6})(?:\.(\d+))?$/.exec(amount)
  if (!match) throw new Error(`"${amount}" is not an amount of money, such as "0.10", below 1000000`)
  const digits = match[2] ?? ''
  const whole = Number(match[1]) * 1_000_000_000 + Number(digits.slice(0, 9).padEnd(9, '0'))
  return round === 'up' && /[1-9]/.test(digits.slice(9)) ? whole + 1 : whole
}

/** Whole billionths as decimal text, with at least two digits behind the point. */
export function asMoney(billionths: number): Decimal {
  const whole = Math.floor(billionths / 1_000_000_000)
  const fraction = String(billionths - whole * 1_000_000_000).padStart(9, '0').replace(/0{1,7}$/, '')
  return `${whole}.${fraction}`
}

export function outOfTime(limits: StepLimits): LimitHit {
  return {
    code: 'too_slow',
    message: `The step may work for ${Math.round(limits.activeMs / 1000)} seconds, and this time is over.`,
  }
}

/** The sum is more than what the record shows: whoever compares the two has to know why. */
function unsaid({ unsaid: calls }: StepUse): string {
  if (calls === 0) return ''
  return calls === 1 ? ' One call was cut off, so nobody knows what it used: it counts with the most.' : ` ${calls} calls were cut off, so nobody knows what they used: they count with the most.`
}

function times(count: number): string {
  return count === 1 ? 'once' : `${count} times`
}
