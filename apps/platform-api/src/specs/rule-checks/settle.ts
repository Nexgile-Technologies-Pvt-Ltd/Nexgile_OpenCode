/**
 * RUL-3: what the answers about a rule mean together, after each of them and once a correction is the document's text.
 *
 * - **Confirmed**: as many people as the check asks for say that the present words are right, and nobody that they are
 *   not. The rule is confirmed (RUL-2) in the name of the person whose answer completed it. Who wrote the correction that
 *   is the text now says so too. Only an answer confirms: a confirmation that was taken back by hand stays so until
 *   somebody says again that the rule is right.
 * - **Taken back**: a confirmation by one of the people who were asked goes when their answers no longer carry it. One by
 *   somebody else, in the list of the rules, stays.
 * - **Disagreement**: one person says right and another not right of the same words, or two say different things are right.
 *   That is an open point (REG-1) with what each of them says, for the person who sent the rule to decide; the rule is not
 *   confirmed. One point for a rule while it waits for a decision.
 */
import type { OrgTx } from '@nexgile/db'
import { OPEN_POINT_LIMITS, REQUIREMENT_SOURCE_LIMITS, type OpenPointSideBody } from '@nexgile/platform-client'
import { sourceAnchorsOf } from '@nexgile/spec-model'
import { expertKey } from '@nexgile/spec-model/verdict-words'
import { ApiError } from '../../http/errors.ts'
import type { SpecsEventContext } from '../activity.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { createPoint, openPointsOn, type OpenPointsEnv, type PlacedLink } from '../open-points/service.ts'
import { takeConfirmationBack, writeConfirmation } from '../rule-confirmations.ts'
import type { SpecsChangeActor } from '../store.ts'
import { lockChecks, lockRule, type CheckRow, type LockedRule } from './store.ts'

/** What a verdict asks of an answer. */
export type Said = Pick<CheckRow, 'state' | 'wordingKey' | 'rightKey' | 'expertId' | 'expertKey' | 'needed'>

/** What the answers say of the rule's present words. */
export interface Verdict<T extends Said = CheckRow> {
  right: T[]
  wrong: T[]
  /** They contradict each other. */
  disagree: boolean
  /** Enough say right, and nobody not right. */
  enough: boolean
}

type Words = Pick<LockedRule, 'textKey' | 'confirmedKey' | 'confirmedBy' | 'confirmedExpert'>

/** Whether the rule is confirmed by what this answer says. */
const isConfirmer = (rule: Pick<Words, 'confirmedBy' | 'confirmedExpert'>, c: Pick<Said, 'expertId' | 'expertKey'>): boolean =>
  rule.confirmedExpert !== null ? c.expertKey === expertKey(rule.confirmedExpert) : c.expertId !== null && c.expertId === rule.confirmedBy

export function verdictOf<T extends Said>(rule: Words, checks: readonly T[]): Verdict<T> {
  const about = rule.textKey
  const right = checks.filter((c) => (c.state === 'confirmed' && c.wordingKey === about) || (c.state === 'corrected' && c.rightKey === about))
  const wrong = checks.filter((c) => (c.state === 'rejected' || c.state === 'corrected') && c.wordingKey === about && !right.includes(c))
  const others = rule.confirmedKey === about && (rule.confirmedBy !== null || rule.confirmedExpert !== null) && !checks.some((c) => isConfirmer(rule, c))
  const corrections = new Set(wrong.flatMap((c) => (c.rightKey ? [c.rightKey] : [])))
  const needed = Math.max(1, ...checks.map((c) => c.needed))
  return { right, wrong, disagree: (wrong.length > 0 && (right.length > 0 || others)) || corrections.size > 1, enough: wrong.length === 0 && right.length >= needed }
}

/**
 * Confirms the rule, or takes back what its people had confirmed, after `by` answered; with `expert` it was somebody without an account, for
 * whom `personId` vouches (EAS-6). The rule and its checks are locked by this. Answers whether it is confirmed now.
 */
export async function settleRule(tx: OrgTx, events: SpecsEventContext, rule: LockedRule, by: { personId: string; expert?: { key: string; name: string } | undefined; actor: SpecsChangeActor | null }, now: Date): Promise<boolean> {
  const checks = await lockChecks(tx, rule.id)
  const verdict = verdictOf(rule, checks)
  const doc = { id: rule.documentId, projectId: rule.projectId }
  const confirmed = rule.confirmedKey === rule.textKey
  if (!confirmed && verdict.enough && verdict.right.some((c) => (by.expert ? c.expertKey === by.expert.key : c.expertId === by.personId))) {
    await writeConfirmation(tx, events, doc, rule.id, by.personId, by.actor, now, by.expert?.name)
    return true
  }
  if (confirmed && !verdict.enough && checks.some((c) => isConfirmer(rule, c))) {
    await takeConfirmationBack(tx, events, doc, rule.id, by.actor, now)
    return false
  }
  return confirmed
}

const cut = (text: string, max: number) => (Array.from(text).length <= max ? text : `${Array.from(text).slice(0, max - 1).join('')}…`)
/** Who is not known by name any more. */
const LEFT = 'Someone who has left'
const names = (checks: readonly CheckRow[]) => [...new Set(checks.map((c) => c.expertName ?? LEFT))].join(', ')
const side = (statement: string): OpenPointSideBody => ({ target: { kind: 'statement', statement: cut(statement, REQUIREMENT_SOURCE_LIMITS.quoteChars) } })

/**
 * A disagreement as a point has it. Each side is a wording that somebody says is right, so that the one that is chosen
 * reads as the decision; the note says who said what.
 */
function pointOf(rule: LockedRule, verdict: Verdict, confirmedBy: string | null): { sides: OpenPointSideBody[]; note: string } {
  const said = new Map<string, CheckRow[]>()
  for (const c of verdict.wrong) said.set(c.rightKey ?? '', [...(said.get(c.rightKey ?? '') ?? []), c])
  const sides: string[] = []
  const lines: string[] = []
  const right = names(verdict.right) || confirmedBy
  if (right) {
    sides.push(rule.text)
    lines.push(`${right}: the rule is right as it is.`)
  }
  for (const checks of [...said.values()].slice(0, OPEN_POINT_LIMITS.sidesMax - sides.length)) {
    const instead = checks[0]!.rightText
    sides.push(instead ?? `This is not right: ${rule.text}`)
    lines.push(instead ? `${names(checks)}: it is not right, this is: ${cut(instead, 300)}` : `${names(checks)}: it is not right. What is, they did not say.`)
  }
  return { sides: sides.map(side), note: cut(lines.join('\n'), OPEN_POINT_LIMITS.noteChars) }
}

/** What a line of such a note says after the names: whatever else a person wrote there since stays as it is. */
const WHO_SAID = /^(.+?)(: (?:the rule is right as it is\.|it is not right, this is: .*|it is not right\. What is, they did not say\.))$/su
const SAID = ['the rule is right as it is.', 'it is not right, this is: ', 'it is not right. What is, they did not say.']

/** The names in front of such a line and what follows them; also of the last line of a note that was too long, which ends in the middle. */
function whoSaid(line: string): [string, string] | null {
  const said = WHO_SAID.exec(line)
  if (said) return [said[1]!, said[2]!]
  if (!line.endsWith('…')) return null
  const at = line.lastIndexOf(': ')
  const begun = line.slice(at + 2, -1)
  return at > 0 && SAID.some((s) => s.startsWith(begun)) ? [line.slice(0, at), line.slice(at)] : null
}

/** The note of a disagreement without the name of somebody whose account is deleted, or with `now` in its place; the same note when it does not name them. */
export function noteWithoutName(note: string, name: string, now: string = LEFT): string {
  if (name === '' || !note.includes(name)) return note
  const lines = note.split('\n').map((line) => {
    const said = whoSaid(line)
    if (!said) return line
    const who = `, ${said[0]}, `.replaceAll(`, ${name}, `, () => `, ${now}, `).slice(2, -2)
    return `${who}${said[1]}`
  })
  return cut(lines.join('\n'), OPEN_POINT_LIMITS.noteChars)
}

/**
 * The open point of a rule whose answers contradict each other, in a transaction of its own after the answer: the answer
 * stays when there can be none. Nothing while one of the rule waits for its decision already, and nothing while open
 * points are switched off or the project has as many as it may.
 */
export async function openDisagreement(env: OpenPointsEnv, actor: SpecsChangeActor, orgId: string, documentId: string, ruleId: string): Promise<void> {
  if (!openPointsOn(env, orgId, actor.userId)) return
  const run = (withPlace: boolean, withNote = true) =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        const [document] = await tx.named('specs.rule_checks.lock_document')<{ projectId: string; markdown: string; kind: string }>`
          select project_id as "projectId", markdown, kind from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null for no key update`
        const rule = document ? await lockRule(tx, ruleId) : null
        if (!document || !rule || rule.gone) return
        const checks = await lockChecks(tx, ruleId)
        const verdict = verdictOf(rule, checks)
        const involved = [...verdict.right, ...verdict.wrong]
        if (!verdict.disagree) return
        const waits = checks.find((c) => c.openPointId !== null && c.openPointWaits)
        let pointId = waits?.openPointId ?? null
        if (pointId === null) {
          // decided already: only an answer given since says something new
          if (involved.every((c) => c.openPointId !== null)) return
          const project = await findLiveProject(tx, document.projectId)
          if (!project) return
          const sender = involved.map((c) => c.sentBy).find((id) => id !== null) ?? null
          const owner = sender && (await allowedSpecsActions(tx, { userId: sender }, project)).role ? sender : null
          const others = rule.confirmedKey === rule.textKey && !checks.some((c) => isConfirmer(rule, c))
          const confirmedBy = others ? (rule.confirmedExpert ?? (rule.confirmedBy && (await nameOf(tx, rule.confirmedBy)))) : null
          const place = withPlace && rule.ref ? sourceAnchorsOf(document.markdown, document.kind).find((a) => a.id === rule.ref && !a.repeated) : undefined
          const link: PlacedLink = { documentId, ...(place ? { place } : {}) }
          const { sides, note } = pointOf(rule, verdict, confirmedBy)
          const point = await createPoint(tx, env, { userId: actor.userId }, actor, project, {
            body: { kind: 'contradiction', title: cut(`People answered a rule differently: ${rule.ref ?? rule.text}`, 300), sides, ...(withNote ? { note } : {}), ownerId: owner, evenIfThere: true },
            links: [link],
            state: 'open',
          })
          pointId = point.id
        }
        await tx.named('specs.rule_checks.disagree')`
          update rule_checks set open_point_id = ${pointId} where org_id = ${tx.orgId} and rule_id = ${ruleId}
            and id = any(array(select value::uuid from jsonb_array_elements_text((${{ v: involved.map((c) => c.id) }}::jsonb) -> 'v')))`
      },
      { userId: actor.userId, name: 'specs.rule_checks.disagree' },
    )
  try {
    await run(true)
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    // DSI-6: the organisation refuses personal data in what is written, and what somebody says is right has some
    if (err.code === 'personal_data_refused') {
      await run(true, false).catch((again: unknown) => {
        // the rule itself has some: the answers stay without a point
        if (!(again instanceof ApiError && again.code === 'personal_data_refused')) throw again
      })
    }
    // the document has as many sources as it may: the point concerns the document as a whole
    else if (err.code === 'limit_reached' && (err.details as { limit?: string } | undefined)?.limit === 'requirement_sources') await run(false)
    else if (err.code !== 'limit_reached') throw err
  }
}

async function nameOf(tx: OrgTx, userId: string): Promise<string> {
  const [row] = await tx.named('specs.rule_checks.name')<{ name: string | null }>`select left(display_name, 200) as name from users where id = ${userId}`
  return row?.name ?? LEFT
}
