/** What a release still needs, and what to do about it (STU-8). Pure: `service.ts` finds the facts, and asks again at every step. */
import { STUDIO_RELEASE_LIMITS as L, type StudioFinding, type StudioReleaseNeed } from '@nexgile/platform-client'
import type { KnownAnswers } from '../ontology/catch-up.ts'
import type { ReleasedNumber } from './store.ts'
import type { ReleaseSeverities } from '../judges/severity.ts'
import type { Looked } from './tasks.ts'

export interface ReleaseFacts {
  digest: string
  package: { name: string; version: string } | null
  errors: number
  findings: StudioFinding[]
  warnings: number
  warned: StudioFinding[]
  /** Errors that only say that the file of an entry does not say `approved`. */
  notApproved: Looked['notApproved']
  /** The entries of the map by their files: approved in Studio for exactly what the file says, or not. A variant of a table is `…/refund.yaml#austria`. */
  map: { approved: readonly string[]; notApproved: readonly string[] }
  /** Numbers of the package with a known answer. Null: this organisation has no such numbers. */
  known: KnownAnswers | null
  /** Null: nobody ran the tests with these files. */
  reasons: Looked['reasons'] | null
  /** The numbers that the organisation gave this package, the one that Runtimes have now first. */
  numbers: readonly ReleasedNumber[]
  /**
   * The published release whose files are signed once more: they keep its number. Null: this is a release of its own, and `canSignAgain` names the one
   * with the same files that newer tests are about.
   */
  again: string | null
  canSignAgain: string | null
  /** The agents of the package, and those for which nobody answers. Null: this organisation does not ask for it. */
  owners: { nobody: readonly string[]; total: number } | null
  isPersonal: boolean
  /** How many people may approve a release and changed nothing in this one. */
  others: number
  /** The ready connections of the package that the rules of its unit do not allow, by their names (ORG-3). Null: no rule is about one of them. */
  connections: { refused: readonly string[]; total: number } | null
  /** The unit of which somebody has to approve it, by a rule. `name` null: the reader does not see it. */
  approverOf: { name: string | null } | null
  /** How bad the judges say that a finding is (EVA-2). Null: no judge says it, and the organisation wrote nothing about one of them. */
  severity: ReleaseSeverities | null
  /** Only some people see the project (ORG-1): others with the right to release are no help until they are among them. */
  isOfSome: boolean
  /** A second person has approved exactly these files. It stays so when they leave or lose the right: it is about what they saw. */
  isApproved: boolean
  hasKey: boolean
  /** The branch from which it would come (BLD-8). Null: the project has one alone. */
  branch: { name: string; mayRelease: boolean } | null
}

const NUMBER = /^(\d+)\.(\d+)\.(\d+)$/
/** 1.10.0 is newer than 1.9.0. Zero for two versions of which one has a word behind its number. */
export function compareNumbers(a: string, b: string): number {
  const [x, y] = [NUMBER.exec(a), NUMBER.exec(b)]
  if (!x || !y) return 0
  const at = [1, 2, 3].find((place) => x[place] !== y[place])
  return at === undefined ? 0 : Number(x[at]) - Number(y[at])
}

/** In the order in which a page shows them. */
export function needsFor(facts: ReleaseFacts, forTests: boolean): StudioReleaseNeed[] {
  if (forTests) return [checkNeed(facts, true), numberNeed(facts, true), ...connectionsNeed(facts), keyNeed(facts)]
  return [...branchNeed(facts), checkNeed(facts, false), mapNeed(facts), ...knownNeed(facts), testsNeed(facts), ...severityNeed(facts), numberNeed(facts, false), ...ownersNeed(facts), ...connectionsNeed(facts), personNeed(facts), keyNeed(facts)]
}

/** A request needs everything but the key, which only the signature needs. */
export const missingFor = (needs: readonly StudioReleaseNeed[], step: 'ask' | 'sign'): StudioReleaseNeed[] => needs.filter(({ ok, code }) => !ok && (step === 'sign' || code !== 'key'))

const count = (number: number, one: string, many: string): string => `${number} ${number === 1 ? one : many}`

/** Not for tests: such a release is how a branch is tried in an area for tests before it goes into one that may be released. */
function branchNeed({ branch }: ReleaseFacts): StudioReleaseNeed[] {
  if (!branch) return []
  const message = branch.mayRelease ? '' : `No release for the real work comes from the branch "${branch.name}". Release it for tests only, or let somebody who manages the project allow it on the page Git.`
  return [{ code: 'branch', ok: branch.mayRelease, message, branch: branch.name }]
}

function checkNeed({ errors: own, findings, warnings, warned, notApproved, map }: ReleaseFacts, forTests: boolean): StudioReleaseNeed {
  // an entry that nobody approved stands under "map". For tests nobody has to approve one, but no Runtime takes a file that does not say it
  const waiting = new Set(forTests ? [] : map.notApproved.map((place) => place.split('#')[0]!))
  const more = notApproved.filter(({ file }) => !waiting.has(file)).map(({ finding }) => finding)
  const errors = own + more.length
  const message = errors === 0 ? '' : `The check of the package found ${count(errors, 'error', 'errors')}. Repair ${errors === 1 ? 'it' : 'them'} in the project, on the canvas, in the chat or on the code page.`
  return { code: 'check', ok: errors === 0, message, errors, findings: [...findings, ...more].slice(0, L.findings), warnings, warned }
}

function mapNeed({ map: { approved, notApproved } }: ReleaseFacts): StudioReleaseNeed {
  const message = notApproved.length === 0 ? '' : `${count(notApproved.length, 'entry of the business map is', 'entries of the business map are')} not approved. Ask ${notApproved.length === 1 ? 'its owner' : 'their owners'} to approve ${notApproved.length === 1 ? 'it' : 'them'} on the page of the map.`
  return { code: 'map', ok: notApproved.length === 0, message, waiting: notApproved.slice(0, L.entries), left: notApproved.length, total: approved.length + notApproved.length }
}

/** Only for a package with such numbers. A wrong one stands still in an area anyway, and until then an agent would say it to people. */
function knownNeed({ known }: ReleaseFacts): StudioReleaseNeed[] {
  if (!known || known.total === 0) return []
  const { wrong, unchecked, total, at } = known
  const message = wrong.length === 0 ? '' : `${count(wrong.length, 'number no longer gives', 'numbers no longer give')} the known answer: ${wrong.slice(0, 5).map(({ title }) => title).join(', ')}${wrong.length > 5 ? ' and others' : ''}. Repair the number, or the answer when the business has changed, and check it again.`
  return [{ code: 'known_answers', ok: wrong.length === 0, message, wrong: wrong.slice(0, L.findings), left: wrong.length, unchecked, total, at }]
}

function testsNeed({ reasons }: ReleaseFacts): StudioReleaseNeed {
  const message = reasons === null ? 'There is no test report about exactly these files. Run the tests, and add the report.' : reasons.length === 0 ? '' : `${reasons[0]!.message}${reasons.length > 1 ? ` There ${reasons.length === 2 ? 'is one more reason' : `are ${reasons.length - 1} more reasons`}.` : ''}`
  return { code: 'tests', ok: reasons?.length === 0, message, reasons: (reasons ?? []).slice(0, 20) }
}

/** Not for tests: such a release is where somebody finds out what a judge says. */
function severityNeed({ severity }: ReleaseFacts): StudioReleaseNeed[] {
  if (!severity) return []
  const { looser, total } = severity
  const message = looser.length === 0 ? '' : `${count(looser.length, 'judge says', 'judges say')} that a finding is less bad than the organisation does: ${named(looser)}. Take the values of the organisation, on the page Judges of the project. A project may be stricter, never looser.`
  return [{ code: 'severity', ok: looser.length === 0, message, looser: looser.slice(0, L.entries), total }]
}
const named = (names: readonly string[]): string => `${names.slice(0, 5).join(', ')}${names.length > 5 ? ' and others' : ''}`

function numberNeed({ package: named, numbers, digest, again, canSignAgain }: ReleaseFacts, forTests: boolean): StudioReleaseNeed {
  // a release for tests is none that others are compared with, except by those that are only for tests too
  const counted = numbers.filter((one) => forTests || !one.forTests)
  const now = counted[0]
  const elsewhere = now && !now.isOurs ? { version: now.version, project: now.project, ...(now.isShut && { shut: true as const }) } : null
  const need = (problem: 'none' | 'taken' | 'draft' | 'missing', message = '', lowerThan: string | null = null): Extract<StudioReleaseNeed, { code: 'number' }> => ({ code: 'number', ok: problem === 'none', message, problem, lowerThan, elsewhere })
  if (!named) return need('missing', 'The name and the version of the package cannot be read yet. Both stand in "agent-package.yaml", for example version: "1.0.0", and it may have no errors.')
  const { name, version } = named
  if (again !== null) return need('none')
  if (!forTests && !NUMBER.test(version)) return need('draft', `"${version}" is the number of a draft. Write three numbers without a word behind them into "agent-package.yaml", for example "${version.replace(/[-+].*$/, '')}".`)
  // the same files can be released for tests first, and then for the real work
  const taken = numbers.find((one) => one.version === version && (one.digest !== digest || !one.forTests || forTests))
  if (taken && taken.id === canSignAgain) return { ...need('taken', `${name} ${version} is released already. Its tests have run again since then, so it can be signed again with their report.`), again: taken.id }
  if (taken?.digest === digest) return { ...need('taken', `${name} ${version} is released already.`), same: true }
  if (taken) return need('taken', `${name} ${version} was released with other files, and a number stands for one set of files for ever. Write a new number into "agent-package.yaml".`)
  const highest = numbers.filter((one) => !one.forTests).reduce<string | null>((high, one) => (high === null || compareNumbers(one.version, high) > 0 ? one.version : high), null)
  return need('none', '', highest !== null && compareNumbers(version, highest) < 0 ? highest : null)
}

/** Only for the real work: a release for tests is a try, and an agent can get its owner after it. */
function ownersNeed({ owners }: ReleaseFacts): StudioReleaseNeed[] {
  if (!owners) return []
  const { nobody, total } = owners
  const message = nobody.length === 0 ? '' : `Nobody answers for ${nobody.length} of ${count(total, 'agent', 'agents')}: ${nobody.slice(0, 5).join(', ')}${nobody.length > 5 ? ' and others' : ''}. This organisation wants somebody for each one. Name them in the list of all agents.`
  return [{ code: 'owners', ok: nobody.length === 0, message, waiting: nobody.slice(0, L.entries), left: nobody.length, total }]
}

/** Also for tests: a connection that nobody may use is not to be tried either. */
function connectionsNeed({ connections }: ReleaseFacts): StudioReleaseNeed[] {
  if (!connections) return []
  const { refused, total } = connections
  const message = refused.length === 0 ? '' : `The rules of the organisation or of the unit do not allow ${refused.length === 1 ? 'the ready connection' : 'the ready connections'} ${refused.slice(0, 5).join(', ')}${refused.length > 5 ? ' and others' : ''}. Take ${refused.length === 1 ? 'it' : 'them'} out of "connections.yaml", or ask whoever manages the unit.`
  return [{ code: 'connections', ok: refused.length === 0, message, refused: refused.slice(0, L.entries), total }]
}

const NOBODY = 'Nobody can approve this: everybody with the right to release has changed something in it.'
function personNeed({ isPersonal, others, isApproved, isOfSome, approverOf, severity }: ReleaseFacts): StudioReleaseNeed {
  const lowered = isApproved ? [] : (severity?.lowered ?? [])
  const of = { ...(approverOf && !isApproved && { of: approverOf.name }), ...(lowered.length > 0 && { lowered: lowered.slice(0, L.entries) }) }
  if (isApproved) return { code: 'second_person', ok: true, message: '', people: 0 }
  const ok = !isPersonal && others > 0
  const message = ok
    ? ''
    : isPersonal
      ? 'You are alone in your personal space, and a release for the real work needs a second person. Make the project in an organisation, or release it for tests only.'
      : lowered.length > 0
        ? `Nobody can approve this: a finding of ${named(lowered)} is less bad than in the last release, and the agents see people. That takes an Owner or Admin who changed nothing in it. Ask one, or write what the last release said.`
      : approverOf
        ? `Nobody can approve this: a rule wants somebody of ${approverOf.name ? `"${approverOf.name}"` : 'the unit of this project'}, and nobody there has the right to release and changed nothing in it. Give somebody of the unit that right, or release it for tests only.`
      : isOfSome
        ? `${NOBODY} Only some people see this project. Give somebody else the right to approve its releases (the project's page Members), or release it for tests only.`
        : `${NOBODY} Invite another Owner or Admin, make a member a Studio approver (Settings, Members), or release it for tests only.`
  return { code: 'second_person', ok, message, people: isPersonal ? 0 : others, ...of }
}

const keyNeed = ({ hasKey }: ReleaseFacts): StudioReleaseNeed => ({ code: 'key', ok: hasKey, message: hasKey ? '' : 'The organisation has no key to sign with yet. An Owner or Admin makes one.' })
