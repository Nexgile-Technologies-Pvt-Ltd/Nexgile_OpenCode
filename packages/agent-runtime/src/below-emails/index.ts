/**
 * What stands below an email that an action sends (`content.belowEmails`, docs/agents/below-emails.md): the words with which the company says who writes, in the language of the letter. The gateway
 * asks before each action, a person who decides sees them, and the connector writes them there.
 */
import { belowIn, standsThere } from '@nexgile/agent-spec/content-rules'
import { splitMail } from '@nexgile/agent-spec/mail-text'
import { writtenIn } from '@nexgile/agent-spec/written-in'
import type { ContentPolicy } from '../content-checks/index.ts'
import type { Json, RunScope } from '../contracts/index.ts'
import { leftOutBy } from '../messages-to-one/index.ts'
import { recipientsIn } from '../said-no/index.ts'

export interface BelowEmailsParts {
  /** The rules for this run: of the organisation, and of the area on top of them. */
  policyOf(areaId: string, of: { caseId: string; release: string }): Promise<Pick<ContentPolicy, 'belowEmails'>>
  /** Whether the area has the part that holds this rule (`organization_rules`). */
  isOn(areaId: string): boolean
}

export class BelowEmails {
  constructor(private readonly parts: BelowEmailsParts) {}

  /** Null: nothing stands below it. `to`: what stands in the fields that say who gets it, with the true values. `language`: of a letter whose language somebody has chosen, and no text has to tell. */
  async of({ areaId, caseId, releaseDigest }: Pick<RunScope, 'areaId' | 'caseId' | 'releaseDigest'>, { text, to, language }: { text: string; to: readonly Json[]; language?: string }): Promise<string | null> {
    if (!this.parts.isOn(areaId)) return null
    const { belowEmails: rule } = await this.parts.policyOf(areaId, { caseId, release: releaseDigest })
    if (rule === null) return null
    const people = recipientsIn({ to: [...to] })
    const isLeftOut = leftOutBy(rule.except)
    // where nobody knows who gets it, it can be a customer
    if (people.length > 0 && people.every((forms) => forms.some(isLeftOut))) return null
    // what was written to us stands quoted below the answer, and is in the language of somebody else
    const words = belowIn(rule, language ?? writtenIn(splitMail(text).text) ?? writtenIn(text))
    return standsThere(words, text) ? null : words
  }
}
