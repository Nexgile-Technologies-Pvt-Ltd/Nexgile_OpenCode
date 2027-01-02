/**
 * To whom an action sends something, for the rule that counts what one person gets from all agents of an area (`content.messagesToOne`,
 * docs/agents/messages-to-one.md). The gateway asks before each action, and the ledger counts.
 */
import { kindOfException, MESSAGES_WITHIN_MS, type MessagesRule } from '@nexgile/agent-spec/content-rules'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import type { ContentPolicy } from '../content-checks/index.ts'
import type { ContentChecks, Json, MessagesUse, RunScope } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { formsOf, recipientsIn } from '../said-no/index.ts'
import type { Store } from '../store/index.ts'
import { WhoWrote } from './who-wrote.ts'

export { WhoWrote } from './who-wrote.ts'

export interface MessagesToOneParts {
  store: Store
  keys: RuntimeKeys
  content: Pick<ContentChecks, 'reveal'>
  /** The rules for this run: of the organisation, of the area and of its package, joined. */
  policyOf(areaId: string, of: { caseId: string; release: string }): Promise<Pick<ContentPolicy, 'messagesToOne'>>
  /** Whether the area has the part that holds this rule (`organization_rules`). */
  isOn(areaId: string): boolean
}
export interface CountedMessages { rule: MessagesRule; use: MessagesUse & { most: number } }

export class MessagesToOne {
  private readonly sealer: Sealer
  private readonly writers: WhoWrote

  constructor(private readonly parts: MessagesToOneParts) {
    this.writers = new WhoWrote(parts)
    this.sealer = createSealer(parts.keys)
  }

  /** Null: no rule counts it, or it goes to nobody who is counted. `input`: with the true values. */
  async of({ scope, input, apart }: { scope: RunScope; input: Json; apart: readonly string[] }): Promise<CountedMessages | null> {
    const { areaId, caseId, releaseDigest } = scope
    if (!this.parts.isOn(areaId)) return null
    const { messagesToOne: rule } = await this.parts.policyOf(areaId, { caseId, release: releaseDigest })
    if (rule === null) return null
    const isLeftOut = leftOutBy(rule.except)
    const to = recipientsIn(input).filter((forms) => !forms.some(isLeftOut))
    if (to.length === 0) return null
    const began = await this.writers.of(scope)
    // a try has its own count, and never counts with the real ones
    const about = ['messages to one', areaId, ...apart]
    const use = to.map((forms) => {
      const digests = forms.map((form) => this.sealer.digests(form, about))
      return { kept: digests.map((of) => of[0]!), known: digests.flat(), answers: began.find(({ wrote }) => forms.some((form) => wrote.has(form)))?.runId ?? null }
    })
    return { rule, use: { to: use, most: rule.most, withinMs: MESSAGES_WITHIN_MS } }
  }
}

/** Whether a spelling belongs to somebody whom a list of domains, addresses and telephone numbers names. */
export function leftOutBy(except: readonly string[]): (form: string) => boolean {
  if (except.length === 0) return () => false
  const forms = new Set<string>()
  const domains: string[] = []
  for (const entry of except) {
    const kind = kindOfException(entry)
    const found = kind === null ? null : formsOf(kind === 'domain' ? { kind: 'email', is: `a@${entry}` } : { kind, is: entry })
    if (!Array.isArray(found)) continue
    if (kind === 'domain') domains.push(found[0]!.slice(found[0]!.lastIndexOf('@') + 1))
    else for (const form of found) forms.add(form)
  }
  return (form) => {
    if (forms.has(form)) return true
    if (!form.startsWith('email:')) return false
    const domain = form.slice(form.lastIndexOf('@') + 1)
    return domains.some((one) => domain === one || domain.endsWith(`.${one}`))
  }
}
