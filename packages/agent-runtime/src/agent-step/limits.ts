/**
 * The limits of one agent step (RTM-4): money, tokens, model calls, tool calls and time. Pure arithmetic on what was
 * used so far. The loop asks before each call, with the most that this call can use, so a limit is never found out
 * afterwards.
 */

/** The limits of a step. Amounts are whole billionths of `currency`, so that sums stay exact. */
export interface StepLimits {
  /** `null`: the package sets no money limit. */
  cost: { currency: string; billionths: number } | null
  tokens: number | null
  modelCalls: number
  toolCalls: number
  /** Time at work, in milliseconds. Waiting for a person, or for a model to be available again, does not count. */
  activeMs: number
}

export interface StepUse {
  costBillionths: number
  tokens: number
  modelCalls: number
  toolCalls: number
  activeMs: number
}

/** The most that one model call can use. `costBillionths: null` means that nobody knows the price. */
export interface HighestUse {
  costBillionths: number | null
  tokens: number
}

export type LimitCode = 'budget_reached' | 'too_many_tokens' | 'too_many_calls' | 'too_slow' | 'price_unknown'

export interface LimitHit {
  code: LimitCode
  message: string
}

export function emptyUse(): StepUse {
  return { costBillionths: 0, tokens: 0, modelCalls: 0, toolCalls: 0, activeMs: 0 }
}

/** The limit that forbids the next model call, or null when it may start. */
export function limitForModelCall(use: StepUse, limits: StepLimits, highest: HighestUse): LimitHit | null {
  if (use.activeMs >= limits.activeMs) return tooSlow(limits)
  if (use.modelCalls >= limits.modelCalls) {
    return {
      code: 'too_many_calls',
      message: `The step may call its model ${times(limits.modelCalls)}, and has done so without a final answer.`,
    }
  }
  if (limits.tokens !== null && use.tokens + highest.tokens > limits.tokens) {
    return {
      code: 'too_many_tokens',
      message:
        `The step may use ${limits.tokens} tokens. It has used ${use.tokens}, ` +
        `and the next model call can use up to ${highest.tokens}.`,
    }
  }
  if (limits.cost !== null) {
    if (highest.costBillionths === null) {
      return {
        code: 'price_unknown',
        message:
          'The step has a money limit, and nobody has set a price for its model. ' +
          'Set the price of the model in the settings, or take the money limit out of the agent.',
      }
    }
    if (use.costBillionths + highest.costBillionths > limits.cost.billionths) {
      const { currency } = limits.cost
      return {
        code: 'budget_reached',
        message:
          `The step may cost ${asMoney(limits.cost.billionths)} ${currency}. ` +
          `It has cost ${asMoney(use.costBillionths)} ${currency}, ` +
          `and the next model call can cost up to ${asMoney(highest.costBillionths)} ${currency}.`,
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
  if (use.activeMs >= limits.activeMs) return tooSlow(limits)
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

/** Turns the decimal text of a package ("0.10") into whole billionths, rounded down: a limit never grows. */
export function moneyToBillionths(amount: string): number {
  const match = /^(\d{1,6})(?:\.(\d+))?$/.exec(amount)
  if (!match) throw new Error(`"${amount}" is not an amount of money, such as "0.10", below 1000000`)
  const fraction = (match[2] ?? '').slice(0, 9).padEnd(9, '0')
  return Number(match[1]) * 1_000_000_000 + Number(fraction)
}

/** Whole billionths as decimal text, with at least two digits behind the point. */
export function asMoney(billionths: number): string {
  const whole = Math.floor(billionths / 1_000_000_000)
  const fraction = String(billionths - whole * 1_000_000_000).padStart(9, '0').replace(/0{1,7}$/, '')
  return `${whole}.${fraction}`
}

function tooSlow(limits: StepLimits): LimitHit {
  return {
    code: 'too_slow',
    message: `The step may work for ${Math.round(limits.activeMs / 1000)} seconds, and this time is over.`,
  }
}

function times(count: number): string {
  return count === 1 ? 'once' : `${count} times`
}
