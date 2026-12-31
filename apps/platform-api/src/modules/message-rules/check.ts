/**
 * The rules for messages where the platform holds a text itself (CTL-13): the chat that needs no workspace, and "Try it" on the page. It is the check that a
 * workspace's runner makes (`@nexgile/agent-runtime/content-checks/messages`), with the platform's own way to a model and to a service.
 *
 * It runs outside of every transaction: a model and a service take their time. No text goes into a table, a log or an error from here.
 */
import { type AskAboutSubjects, type CheckedText, checkText, type ReadyCheck, readyCheck, type SaidByService, SignsHere } from '@nexgile/agent-runtime/content-checks/messages'
import type { OrgTx } from '@nexgile/db'
import { MESSAGE_RULE_LIMITS, type MessagePlace, type MessageRulesForAll } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { sharedFinder } from '../../studio/content-rules/text-checks.ts'
import { type WikiModel, wikiModels } from '../../wiki/model.ts'
import { setsThere } from '../rule-sets/hold.ts'
import { secretsOf } from './service.ts'
import { askService, type CallService } from './service-call.ts'
import { countCall, readForAll, rulesInForce, serviceRule } from './store.ts'

/** The rules that count for a text, and what holds for all of them. */
export interface RulesThere {
  ready: ReadyCheck
  forAll: MessageRulesForAll
}

async function ruled(tx: OrgTx, setIds: ReadonlySet<string>): Promise<RulesThere> {
  const forAll = await readForAll(tx)
  const rules = (await rulesInForce(tx)).filter(({ setId }) => setId === null || setIds.has(setId))
  return { ready: readyCheck(rules, forAll.exceptions), forAll }
}
/** Those of everybody, with those of one set beside them. */
export const rulesOfSet = (tx: OrgTx, setId: string | null): Promise<RulesThere> => ruled(tx, new Set(setId ? [setId] : []))
/** Those that hold for a person who works without a workspace. */
export const rulesOfPerson = async (tx: OrgTx, userId: string): Promise<RulesThere> => ruled(tx, new Set((await setsThere(tx, { people: [userId] })).map(({ id }) => id)))

export interface TextOf {
  orgId: string
  place: MessagePlace
  person: { id: string; email: string } | null
  signal?: AbortSignal | undefined
  signs?: SignsHere
  isLetThrough?: (key: string) => boolean
  /** Only tried: a service hears of it, and no number of the page counts it. */
  isTried?: boolean
}

type Deps = Pick<AppDeps, 'db' | 'keys' | 'usage' | 'logger' | 'config' | 'now'>
/** Tests put a service of their own in the place of the network. */
export type MessageServiceCall = Pick<CallService, 'fetch' | 'resolve'>

const SUBJECT_TOKENS = 500

export class MessageChecks {
  private readonly models: ReturnType<typeof wikiModels>
  constructor(private readonly deps: Deps, private readonly call: MessageServiceCall = {}) {
    this.models = wikiModels(deps, { work: 'other', source: 'message_check', fakeModel: 'nexgile-fake-subjects' })
  }

  async check(text: string, { ready, forAll }: RulesThere, of: TextOf): Promise<CheckedText> {
    const { signal, signs = new SignsHere(), isLetThrough } = of
    return checkText(text, ready, {
      signs,
      meanings: sharedFinder(),
      isGiven: true,
      askSubjects: ready.subjects.length > 0 ? await this.asksModel(of) : null,
      askService: (rule, words) => this.askService(rule.id, words, of),
      ...(isLetThrough && { isLetThrough }),
      excerpt: forAll.excerpts && !of.isTried ? MESSAGE_RULE_LIMITS.excerpt : 0,
      signal,
    })
  }

  /** The model of the organisation that is asked for a subject. Null: it has none that the platform reaches. */
  private async asksModel({ orgId, person, signal }: TextOf): Promise<AskAboutSubjects<{ text: string }> | null> {
    let model: WikiModel | null = null
    try {
      model = await this.models.of(orgId, null, { userId: person?.id ?? null })
    } catch (error) {
      this.deps.logger.warn('No model could be asked about the subject of a message', { event: 'message_rules_no_model', org_id: orgId, code: error instanceof Error ? error.name : 'unknown' })
    }
    if (!model) return null
    return async (instructions, talk) => {
      const { text } = await model.ask({ instructions, message: talk.map((said) => said.text).join('\n\n') }, { signal: signal ?? AbortSignal.timeout(60_000), maxTokens: SUBJECT_TOKENS })
      return { text, message: { text: `You answered: ${text}` } }
    }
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
