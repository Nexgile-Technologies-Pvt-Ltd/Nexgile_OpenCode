/**
 * Who works on an issue or a pull request, and whether others can still write there.
 *
 * Read on 30 December 2026: https://docs.github.com/en/rest/issues/assignees, https://docs.github.com/en/rest/issues/issues#lock-an-issue.
 */
import { BadInput, NotDone } from '../../calls/fill.ts'
import type { JsonObject } from '../../json.ts'
import { isText } from '../common.ts'
import type { AppFunction } from '../index.ts'
import { ISSUE_PATH, isSamePerson, list, loginOf, named, numberIn, personFor, repoOf, textsIn } from './common.ts'
import { issueAt, setBy } from './issues.ts'

/** "Adds up to 10 assignees to an issue" */
const MOST_PEOPLE = 10
const peopleOf = (one: JsonObject): string[] => list<JsonObject>(one.assignees).flatMap((each) => loginOf(each) ?? [])
const has = (all: readonly string[], person: string): boolean => all.some((one) => isSamePerson(one, person))
function namedIn(input: JsonObject): { add: string[]; remove: string[] } {
  const [add, remove] = (['add', 'remove'] as const).map((field) => textsIn(input[field]).map((one) => personFor(one, field))) as [string[], string[]]
  if (add.length + remove.length === 0) throw new BadInput('Say who takes it on ("add") or gives it back ("remove").')
  const both = add.find((one) => has(remove, one))
  if (both !== undefined) throw new BadInput(`"${both}" stands in "add" and in "remove".`)
  return { add, remove }
}
const assign: AppFunction = async ({ input, ask, note }) => {
  const { add, remove } = namedIn(input)
  const [repo, before] = [repoOf(input.repo), await issueAt({ ask }, input)]
  const wanted = [...peopleOf(before).filter((one) => !has(remove, one)), ...add.filter((one) => !has(peopleOf(before), one))]
  if (wanted.length > MOST_PEOPLE) throw new BadInput(`GitHub takes at most ${MOST_PEOPLE} people for one issue, and these would be ${wanted.length}.`)
  // it leaves somebody out in silence who may not have an issue there, and everybody when the account has no role
  if (add.length > 0) await setBy({ ask }, { assignees: add }, repo, null)
  const values = { ...repo, issue: numberIn(input, 'issue') }
  let there = before
  if (add.length > 0) there = (await ask({ method: 'POST', path: `${ISSUE_PATH}/assignees`, body: { assignees: '${input.people}' } }, { ...values, people: add })).value as JsonObject
  if (remove.length > 0) there = (await ask({ method: 'DELETE', path: `${ISSUE_PATH}/assignees`, body: { assignees: '${input.people}' } }, { ...values, people: remove })).value as JsonObject
  const now = peopleOf(there)
  const [missing, left] = [add.filter((one) => !has(now, one)), remove.filter((one) => has(now, one))]
  if (missing.length + left.length === add.length + remove.length) throw new NotDone('GitHub has said yes and changed nothing: the account may not set who works on an issue there. This takes the role "Triage", or more.')
  if (missing.length + left.length > 0) note(`GitHub has done it without ${named([...missing, ...left])}.`)
  return { people: now }
}
const assigned: AppFunction = async ({ input, ask }) => {
  const { add, remove } = namedIn(input)
  const now = peopleOf(await issueAt({ ask }, input))
  return { found: add.every((one) => has(now, one)) && !remove.some((one) => has(now, one)) ? [{ people: now }] : [] }
}

/** With the words of GitHub: one of them has a space. */
const REASONS: Readonly<Record<string, string>> = { 'off-topic': 'off-topic', heated: 'too heated', resolved: 'resolved', spam: 'spam' }
const LOCK = `${ISSUE_PATH}/lock`
const lock: AppFunction = async ({ input, ask }) => {
  const reason = isText(input.reason) ? REASONS[input.reason]! : null
  // it says of an issue that is not there what it says to somebody who may not lock it
  await issueAt({ ask }, input)
  // without a reason there is nothing in it, and GitHub takes that
  await ask({ method: 'PUT', path: LOCK, ...(reason !== null && { body: { lock_reason: '${input.reason}' } }) }, { ...repoOf(input.repo), issue: numberIn(input, 'issue'), reason })
  return {}
}
const unlock: AppFunction = async ({ input, ask }) => {
  await issueAt({ ask }, input)
  await ask({ method: 'DELETE', path: LOCK }, { ...repoOf(input.repo), issue: numberIn(input, 'issue') })
  return {}
}
const isLocked = (wanted: boolean): AppFunction => async ({ input, ask }) => {
  const one = await issueAt({ ask }, input)
  return { found: (one.locked === true) === wanted && (!wanted || !isText(input.reason) || one.active_lock_reason === REASONS[input.reason]) ? [{}] : [] }
}

export const CARE: Readonly<Record<string, AppFunction>> = { assign, assigned, lock, 'is-locked': isLocked(true), unlock, 'is-unlocked': isLocked(false) }
