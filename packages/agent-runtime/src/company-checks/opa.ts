/**
 * The OPA servers of the company beside the policies of a package (SAF-7). A package decides first, with Cedar. Only what it allows goes to OPA, and
 * both have to say yes. A yes of OPA opens nothing: limits, approvals and every other check of the gateway come after it as always.
 */
import { type OpaAnswer, type OpaInput, readOpaAnswer } from '@nexgile/agent-spec/company-checks'
import type { CheckFinding, PolicyAnswer, PolicyDecider, PolicyQuestion, Principal, WhyNotTo } from '../contracts/index.ts'
import { resourceOf } from '../policy/index.ts'
import type { AreaCheck, AreaChecks } from './area-checks.ts'
import { askServer, type AskParts, NoAnswer, type OpaServer } from './servers.ts'

export interface OpaParts extends AskParts {
  servers: readonly OpaServer[]
  checksOf(areaId: string): AreaChecks
  onAway(areaId: string, server: OpaServer, why: NoAnswer): void
  onAnswer?(areaId: string, server: OpaServer): void
  whyNotTo?: WhyNotTo | undefined
}

const TYPES = { agent: 'Agent', workflow: 'Workflow', person: 'Person' } as const satisfies Record<Principal['kind'], string>

/** What a rule finds under `input`: the names of a Cedar policy, with the values as they are in the input of the call. */
export function opaInputOf({ areaId, principal, tool, object, input, mode, person, time }: PolicyQuestion): OpaInput {
  return {
    principal: { type: TYPES[principal.kind], id: principal.id, roles: principal.kind === 'person' ? principal.roles : [] },
    action: { type: 'Action', id: tool.id },
    resource: resourceOf(areaId, object),
    context: { input, area: areaId, mode, time, ...(person && { person: { type: 'Person', id: person.id, roles: person.roles } }) },
  }
}

export function besideOpa(decider: PolicyDecider, { servers, checksOf, onAway, onAnswer, whyNotTo, ...ask }: OpaParts): PolicyDecider {
  if (servers.length === 0) return decider

  async function decisionOf(server: OpaServer, question: PolicyQuestion, signal: AbortSignal): Promise<OpaAnswer | null> {
    try {
      const url = new URL(server.target.url)
      url.pathname = `${url.pathname.replace(/\/+$/, '')}/v1/data/${server.path.split('/').map(encodeURIComponent).join('/')}`
      url.search = 'provenance=true'
      const given = readOpaAnswer(await askServer(ask, server, { url: url.href, body: JSON.stringify({ input: opaInputOf(question) }), signal }), server.path)
      if (!given.ok) throw new NoAnswer('wrong_answer', given.problem)
      onAnswer?.(question.areaId, server)
      return given.answer
    } catch (err) {
      if (!(err instanceof NoAnswer)) throw err
      onAway(question.areaId, server, err)
      return null
    }
  }

  return {
    async decide(question, signal = new AbortController().signal) {
      const own = await decider.decide(question)
      if (!own.allowed || own.errors.length > 0) return own
      const checks = checksOf(question.areaId)
      const asked = servers.flatMap((server) => (Object.hasOwn(checks, server.id) ? [{ server, check: checks[server.id]! }] : []))
      if (asked.length === 0) return own
      const answers = await Promise.all(asked.map(async ({ server, check }): Promise<Asked> => {
        const kept = (await whyNotTo?.(question.areaId, { runId: question.runId }, server.id)) ?? null
        return { server, check, kept, answer: kept === null ? await decisionOf(server, question, signal) : null }
      }))
      return together(own, answers)
    },
  }
}

/** `kept`: why it did not get the question, because the class of the case does not let it go there. */
interface Asked {
  server: OpaServer
  check: AreaCheck
  answer: OpaAnswer | null
  kept: string | null
}

function together(own: PolicyAnswer, answers: readonly Asked[]): PolicyAnswer {
  const no = answers.filter(({ answer }) => answer?.allow === false)
  if (no.length > 0) return { allowed: false, decidedBy: no.map(({ server, answer }) => ({ id: nameOf(server, answer!), file: null })), errors: [], checks: no.map(({ server, answer }) => ({ check: server.name, says: 'refuse', reason: answer!.reason })) }
  const away = answers.filter(({ answer }) => answer === null)
  // to wait for one that will never get it helps nobody, so a person decides
  const checks = away.map(({ server, check, kept }): CheckFinding => ({
    check: server.name, says: ({ go_on: 'note', ask: 'ask', stop: kept === null ? 'refuse' : 'ask' } as const)[check.away], reason: kept, isAway: true, ...(kept !== null && { isForGood: true as const }),
  }))
  return {
    allowed: checks.every(({ says }) => says !== 'refuse'),
    decidedBy: [...own.decidedBy, ...answers.flatMap(({ server, answer }) => (answer ? [{ id: nameOf(server, answer), file: null }] : []))],
    errors: [],
    ...(checks.length > 0 && { checks }),
  }
}

/** For the record: `opa/Who may see prices: nexgile/prices/allow (version 2026-12-01, decision 4ca636c1)`. */
function nameOf({ name }: OpaServer, { rule, version, decisionId }: OpaAnswer): string {
  const more = [`version ${version ?? 'unknown'}`, ...(decisionId === null ? [] : [`decision ${decisionId}`])]
  return `opa/${name}: ${rule} (${more.join(', ')})`
}
