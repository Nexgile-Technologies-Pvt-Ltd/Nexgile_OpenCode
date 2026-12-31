/**
 * Suggestions while somebody types in the code editor (SHW-7) are asked without a chat, and nobody can be asked between two letters (CTL-13): a file that a rule names
 * goes to no model, also where the rule asks, and a value that was hidden on the way stands in the suggestion again only where it stood around the cursor.
 */
import { type MessageRulesHere, NOT_KNOWN_YET } from '../rules/index.ts'
import type { MessageChecker } from './checker.ts'
import { type HitHere, hitId, OUTCOMES } from './gate.ts'

export interface WhileTypingOptions {
  rulesOf: () => MessageRulesHere | typeof NOT_KNOWN_YET | null
  checker: Pick<MessageChecker, 'file' | 'putBack' | 'signsIn'>
  hits: (hits: HitHere[]) => void
}

const MOST_WRITTEN = 2_000

export class MessageRulesWhileTyping {
  private readonly written = new Set<string>()

  constructor(private readonly o: WhileTypingOptions) {}

  /** Whether a rule keeps the file from a model. The record gets a line for each file, person and day. */
  async holds(path: string, person: string | null): Promise<boolean> {
    const rules = this.o.rulesOf()
    if (rules === null) return false
    if (rules === NOT_KNOWN_YET) return true
    if (!rules.rules.some(({ what }) => what.kind === 'files')) return false
    const rule = await this.o.checker.file(rules, path)
    if (!rule) return false
    const id = hitId('typing', rule.id, path, person ?? '', new Date().toISOString().slice(0, 10))
    if (!this.written.has(id)) {
      this.written.add(id)
      if (this.written.size > MOST_WRITTEN) this.written.delete(this.written.values().next().value!)
      this.o.hits([{ id, sessionId: null, ruleId: rule.id, ruleName: rule.name, kind: 'file', count: 1, outcome: OUTCOMES[rule.then], place: 'file', ...(person !== null && { person }) }])
    }
    return rule.then !== 'note'
  }

  /** A suggestion as it may stand in the file; empty where a sign would be left in it. */
  async suggested(text: string, around: string): Promise<string> {
    const made = await this.o.checker.putBack(text, around)
    return (await this.o.checker.signsIn(made)).length > 0 ? '' : made
  }
}
