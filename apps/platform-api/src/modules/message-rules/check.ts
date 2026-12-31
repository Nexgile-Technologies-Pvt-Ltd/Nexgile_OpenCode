/**
 * The rules for messages where the platform holds a text itself (CTL-13): the chat that needs no workspace, and "Try it" on the page. It is the check that a
 * workspace's runner makes (`@nexgile/agent-runtime/content-checks/messages`), with the platform's own way to a model and to a service, which a runner asks too
 * (`runner-routes.ts`).
 *
 * It runs outside of every transaction: a model and a service take their time. No text goes into a table, a log or an error from here.
 */
import { askingModel, type AsksSubjects, type CheckedText, checkText, type SaidByService, SignsHere } from '@nexgile/agent-runtime/content-checks/messages'
import { MESSAGE_RULE_LIMITS, type MessagePlace } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { sharedFinder } from '../../studio/content-rules/text-checks.ts'
import { type WikiModel, wikiModels } from '../../wiki/model.ts'
import { secretsOf } from './service.ts'
import { askService, type CallService } from './service-call.ts'
import { countCall, rulesInForce, serviceRule } from './store.ts'
import type { RulesThere } from './there.ts'

export interface TextOf {
  orgId: string
  place: MessagePlace
  person: { id: string; email: string } | null
  signal?: AbortSignal | undefined
  signs?: SignsHere
  isLetThrough?: (key: string) => boolean
  /** Only what a program finds: no model is asked, and no service. */
  isByProgram?: boolean
  /** Only tried: a service hears of it, and no number of the page counts it. */
  isTried?: boolean
}

type Deps = Pick<AppDeps, 'db' | 'keys' | 'usage' | 'logger' | 'config' | 'now' | 'meaningFinder'>
/** Tests put a service of their own in the place of the network. */
export type MessageServiceCall = Pick<CallService, 'fetch' | 'resolve'>

const SUBJECT_TOKENS = 500

export class MessageChecks {
  private readonly models: ReturnType<typeof wikiModels>
  constructor(private readonly deps: Deps, private readonly call: MessageServiceCall = {}) {
    this.models = wikiModels(deps, { work: 'other', source: 'message_check', fakeModel: 'nexgile-fake-subjects', isLookedAt: true })
  }

  async check(text: string, { ready: all, forAll }: RulesThere, of: TextOf): Promise<CheckedText> {
    const { signal, signs = new SignsHere(), isLetThrough, isByProgram = false } = of
    const ready = isByProgram ? { ...all, subjects: [], services: [] } : all
    return checkText(text, ready, {
      signs,
      meanings: this.deps.meaningFinder ?? sharedFinder(),
      isGiven: !isByProgram,
      askSubjects: ready.subjects.length > 0 ? await this.asksModel(of) : null,
      askService: (rule, words) => this.askService(rule.id, words, of),
      ...(isLetThrough && { isLetThrough }),
      excerpt: forAll.excerpts && !of.isTried ? MESSAGE_RULE_LIMITS.excerpt : 0,
      signal,
    })
  }

  /** Which of these rules about a subject a text falls under, for a runner. Null: nobody could say. */
  async askSubjects(ruleIds: readonly string[], text: string, of: TextOf): Promise<string[] | null> {
    const rules = await this.deps.db.withOrg(of.orgId, rulesInForce, { name: 'message_rules.subjects' })
    const wanted = rules.flatMap(({ id, name, what }) => (what.kind === 'subject' && ruleIds.includes(id) ? [{ id, name, about: what.about }] : []))
    // the runner holds a rule for a minute longer than it is there
    if (wanted.length === 0) return []
    const ask = await this.asksModel(of)
    const about = ask && (await ask(wanted, text, of.signal).catch(() => null))
    of.signal?.throwIfAborted()
    return about && [...about]
  }

  /** The model of the organisation that is asked for a subject. Null: it has none that the platform reaches. */
  private async asksModel({ orgId, person, signal }: TextOf): Promise<AsksSubjects | null> {
    let model: WikiModel | null = null
    try {
      model = await this.models.of(orgId, null, { userId: person?.id ?? null })
    } catch (error) {
      this.deps.logger.warn('No model could be asked about the subject of a message', { event: 'message_rules_no_model', org_id: orgId, code: error instanceof Error ? error.name : 'unknown' })
    }
    if (!model) return null
    return askingModel(async (instructions, talk) => {
      const { text } = await model.ask({ instructions, message: talk.map((said) => said.text).join('\n\n') }, { signal: signal ?? AbortSignal.timeout(60_000), maxTokens: SUBJECT_TOKENS })
      return { text, message: { text: `You answered: ${text}` } }
    })
  }

  /** Asks the service of a rule. The rule is read again, so that one which was changed or switched off meanwhile is not called as before. */
  async askService(ruleId: string, text: string, { orgId, place, person, signal, isTried = false, workspaceId = null }: TextOf & { workspaceId?: string | null }): Promise<SaidByService> {
    const { db, keys, config, now, logger } = this.deps
    const found = await db.withOrg(orgId, async (tx) => {
      const rule = await serviceRule(tx, ruleId)
      return rule?.what.kind === 'service' ? { id: rule.id, name: rule.name, what: rule.what, secrets: await secretsOf(keys, tx, rule, now()) } : null
    }, { name: 'message_rules.service' })
    if (!found) return { rule: ruleId, ms: 0, said: 'away', problem: 'the rule is not there any more' }
    const said = await askService({ env: config.env, now, ...this.call }, found, text, { orgId, place, person, workspaceId }, signal)
    if (!isTried) await db.withOrg(orgId, (tx) => countCall(tx, ruleId, new Date(now()), said.said === 'away' ? null : said.ms), { name: 'message_rules.count_call' })
    if (said.said === 'away') logger.warn('The checking service of an organisation did not answer', { event: 'message_rules_service_away', org_id: orgId, rule_id: ruleId, ms: said.ms })
    return { rule: ruleId, ...said }
  }
}
