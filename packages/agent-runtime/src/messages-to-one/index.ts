/**
 * To whom an action sends something, for the rule that counts what one person gets from all agents of an area (`content.messagesToOne`,
 * docs/agents/messages-to-one.md). The gateway asks before each action, and the ledger counts.
 */
import { kindOfException, MESSAGES_WITHIN_MS, type MessagesRule } from '@nexgile/agent-spec/content-rules'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import type { ContentPolicy } from '../content-checks/index.ts'
import type { ContentChecks, Json, MessagesUse, RunScope } from '../contracts/index.ts'
import { KINDS_FOR_WORK } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { formsOf, recipientsIn, writersIn } from '../said-no/index.ts'
import { inputsAbove, type Store } from '../store/index.ts'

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
/** So many runs are kept, to ask only once who had written before they began. */
const MOST_KEPT = 5_000

export class MessagesToOne {
  private readonly sealer: Sealer
  private readonly writers = new Map<string, ReadonlySet<string>>()

  constructor(private readonly parts: MessagesToOneParts) {
    this.sealer = createSealer(parts.keys)
  }

  /** Null: no rule counts it, or it goes to nobody who is counted. `input`: with the true values. */
  async of({ scope, input, isTry }: { scope: RunScope; input: Json; isTry: boolean }): Promise<CountedMessages | null> {
    const { areaId, caseId, releaseDigest } = scope
    if (!this.parts.isOn(areaId)) return null
    const { messagesToOne: rule } = await this.parts.policyOf(areaId, { caseId, release: releaseDigest })
    if (rule === null) return null
    const isLeftOut = exceptions(rule.except)
    const to = recipientsIn(input).filter((forms) => !forms.some(isLeftOut))
    if (to.length === 0) return null
    const began = await this.whoWrote(scope)
    // a try has its own count, and never counts with the real ones
    const about = ['messages to one', areaId, ...(isTry ? [caseId] : [])]
    const use = to.map((forms) => {
      const digests = forms.map((form) => this.sealer.digests(form, about))
      return { kept: digests.map((of) => of[0]!), known: digests.flat(), answers: began.find(({ wrote }) => forms.some((form) => wrote.has(form)))?.runId ?? null }
    })
    return { rule, use: { to: use, most: rule.most, withinMs: MESSAGES_WITHIN_MS } }
  }

  /** Who had written what this run, or one above it, began with. */
  private async whoWrote({ areaId, runId }: RunScope): Promise<Array<{ runId: string; wrote: ReadonlySet<string> }>> {
    const { store, content } = this.parts
    const inputs = await store.inArea(areaId, (tx) => inputsAbove(tx, runId), 'messages.began')
    return Promise.all(inputs.map(async ({ runId: of, caseId, input }) => {
      const name = `${areaId}/${of}`
      const known = this.writers.get(name)
      if (known) return { runId: of, wrote: known }
      const { value } = await content.reveal({ areaId, caseId, value: await store.load(areaId, input), kinds: KINDS_FOR_WORK })
      const wrote = writersIn(value)
      this.writers.set(name, wrote)
      if (this.writers.size > MOST_KEPT) this.writers.delete(this.writers.keys().next().value!)
      return { runId: of, wrote }
    }))
  }
}

/** Whether a spelling belongs to somebody whose messages are not counted. */
function exceptions(except: readonly string[]): (form: string) => boolean {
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
