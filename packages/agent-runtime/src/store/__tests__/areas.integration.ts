/**
 * The areas are kept apart (RTM-1). Every function of the store that takes an area is called in `finance` with the ids of
 * `sales`: it finds nothing and changes nothing. A function without a line in ATTEMPTS fails the test, so a new one cannot be
 * forgotten. The functions over all areas are listed by name.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { serverHasVector } from '@nexgile/db/src/testing.ts'
import * as store from '../index.ts'
import type { AreaTx } from '../index.ts'
import { sqlOf } from '../internal.ts'
import { addHistory } from '../testing/history.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

const FOLDER = join(import.meta.dir, '..')

/** What was found on a page beside its words. */
const FOUND_ON_PAGE = { pieces: 2, unsurePieces: 1, words: 9, unsure: 3, certainty: 80 }
/** What is no query: opening the store, the object store, errors and constants. */
// `namesRecord` is a condition of a search: `documentsThatFit` asks with it
const NO_QUERY = ['wantedRuns', 'groupOf', 'MOST_WRONG_PASSWORDS', 'asOpened', 'isLocked', 'PROMISE_STATES', 'PROMISE_LISTS', 'CAME_BACK_WHYS', 'LETTER_DECISIONS', 'LETTER_LISTS', 'LETTERS_KEPT_MS', 'ASK_STATES', 'LETTER_ASKS', 'DANGER_STATES', 'MOST_IN_START_LIST', 'START_LIST_STATES', 'START_LIST_WHYS', 'START_LINE_STATES', 'isReadOf', 'touchedBy', 'MOST_CAME_AGAIN', 'hasUnread', 'toReadOf', 'SETTLED', 'MARK_KINDS', 'SAID_NO_TO', 'SENDER_DOUBTS', 'senderDoubtIn', 'MAIL_NOT_SENT', 'KEEPS_ROUNDS', 'IN_CIRCLES', 'MANY_FROM_ONE', 'LEAST_BEFORE', 'MOST_COUNTED', 'MOST_RULES', 'MOST_RUNS_OF_ROW', 'MOST_DAYS_AWAY', 'MOST_DECIDED', 'MOST_IN_RECHECK', 'RECHECK_OUTCOMES', 'RECHECK_RUN_STATES', 'WAITING_LISTS', 'NOT_REACHED', 'headOf', 'LAST_HERE_MS', 'MOST_RECORD_KINDS', 'namesRecord', 'BESIDE_RUNS', 'NOTHING_TAKEN', 'inRow', 'MAKING_FOLDER', 'MODEL_CALLS_DAYS', 'OUTSIDE_COMPUTERS_CHANNEL', 'asViewer', 'asRuntime', 'ownFiles', 'hiddenClasses', 'hiddenNow', 'hiding', 'VISITORS', 'visitorsPerson', 'publicIdOf', 'PUBLIC_DOORS', 'PUBLIC_COUNTS', 'PUBLIC_QUESTION_SAID', 'UNANSWERED_WHY', 'CAME_BY', 'CONFIRMED', 'statesOf', 'FIND_PLACES', 'FIND_STATES', 'PROVEN_HOW', 'IN_THEIR_NAME', 'MAY_OF', 'OVER_A2A', 'PROGRAM_MAY', 'KIND_JOB_STATES', 'KIND_PAUSES', 'CHANGE_RESULTS', 'changesWhere', 'isDone', 'MEMORY_CALLERS', 'MEMORY_COUNTED', 'MEMORY_DID', 'MEMORY_FINDINGS', 'OUT_OF_PAGE', 'OWNERS_POLICIES', 'USUAL_CHOOSING', 'ofKind', 'CASE_SET_STATES', 'MOST_IN_SET', 'SET_LEFT_OUT', 'SET_RUN_SAYS', 'SET_RUN_STATES', 'LEFT_OUT', 'ROUND_STATES', 'MOST_ROUND_WORKS', 'readAsSet', 'NO_ORIGIN', 'originColumns', 'ownerField', 'ownerOfField', 'REPOSITORY_STATES', 'CHECKS_NOW', 'READING', 'TIMES_OF_USE', 'TOLD_USE_OF', 'USE_BY', 'countsByMonth', 'RUNTIME_FULL', 'isFull', 'storeError', 'unlessLeftOut', 'withSameLetters', 'buildSearchIndexes', 'countTables', 'isOneByOne', 'isWebPage', 'stateOfComputer', 'stateOfWorkbench', 'WRONG_ANSWERS', 'pageOf', 'tookTooLong', 'ANY_MODEL', 'RUN_HAS', 'toColumns', 'RUN_SUMS', 'RUN_FILE_STATES', 'MOST_RUN_FILES', 'rowsInOrder', 'ROWS_BY', 'ROW_NUMBERS', 'MORE_NUMBERS', 'RUN_CARDS', 'USUAL_CARDS', 'MOST_CARDS', 'EVENT_OUTCOMES', 'FROM_SYSTEM', 'isSeenBy', 'newHolder', 'BANK_KINDS', 'PERSONAL_KINDS', 'toTrigger', 'triggerColumns', 'ASKING', 'ROLE_ENDS', 'changedAt', 'RUN_GROUPS', 'STEPS_OF_TIMES', 'numbersFrom', 'LAST_WAY', 'CARD_COMES_MS', 'cardKey', 'hashOfClient', 'MOST_DELETED', 'cutName', 'cutOf', 'talkColumns', 'talkOf', 'toTalk', 'waitOf', 'OUTSIDE', 'CASE_TEST_STATES', 'outsideIdOf', 'outsidePerson', 'ACQUIRE_TIMEOUT_MS', 'AccessProblem', 'AzureObjects', 'BAD_RUN_STATES', 'USAGE_BY', 'BY_ITS_DAYS', 'CONVERSATIONS_CHANNEL', 'EVENT_COLUMNS', 'FINAL_RUN_STATES', 'FolderObjects', 'INLINE_BYTES', 'LONGEST_TAG', 'MOST_TAGS', 'MOST_VIEWS', 'REST_AFTER_FAILS', 'PROGRAM_ROLE', 'ROLES', 'S3Objects', 'STORE_MIGRATIONS_DIR', 'StoreError', 'assertAreaId', 'isAway', 'isCertificateCode', 'isDown', 'isOfPeople', 'isSaveable', 'loadFile', 'madeSaveable', 'migrateStore', 'needsOf', 'openStore', 'openingError', 'roughMs', 'timeOfPart', 'RUNS_AND_ANSWERS', 'sha256', 'unsaveableIn', 'usedBy', 'NO_WORKER', 'WORKERS_CHANNEL', 'MOST_NUMBERS', 'shelfWord', 'vectorSizeOf', 'waitsForNone', 'toRepeat', 'sourceColumns', 'toSource', 'LOOK_EVERY_MS', 'nearestFirst', 'A_DAY', 'settingsFrom', 'LEFT_OUTSIDE', 'deleteAreaRows', 'handOverRows']

/** Two lists of starts of sales: one goes on, and one waits for its person. Each has a line that waits. */
const START_LISTS = { going: 'b6a51c1e-3f0c-4f5e-9d8a-2f6f4f0d7a20', held: 'b6a51c1e-3f0c-4f5e-9d8a-2f6f4f0d7a21' }
/** A session that sales has open in a place outside of its network. */
const OUTSIDE_SESSION = 'b6a51c1e-3f0c-4f5e-9d8a-2f6f4f0d7a10'
const OUTSIDE_COMPUTER = { id: 'computer-of-sales', holder: 'b6a51c1e-3f0c-4f5e-9d8a-2f6f4f0d7a11' }
const OUTSIDE_ACT = { computer: OUTSIDE_COMPUTER.id, id: 'b6a51c1e-3f0c-4f5e-9d8a-2f6f4f0d7a12' }

/** The functions of these files see all areas, and the list says why each has to. */
const SEES_ALL = ['admin.ts', 'apart.ts', 'closed-areas.ts', 'moved-people.ts', 'new-addresses.ts', 'waiting-lists.ts']
const OVER_ALL_AREAS: Record<string, string> = {
  listDeletedAreas: 'somebody at the computer asks which areas there are and were',
  noteDeletionOf: 'an area that is closed has nobody any more who could open a transaction of it',
  heldByArea: 'as noteDeletionOf: what it still holds, in numbers, and the names of what lies outside',
  endKeysOfClosed: 'one program ends the keys of all closed areas',
  takeNewAddresses: 'whoever runs the Runtime has a list of the new addresses of everybody in the company',
  takeLeftOutsideSessions: 'one program ends the sessions outside that nobody holds any more, for all areas',
  holdOutsideComputers: 'a program says that it lives, for all browsers outside to which it has the line',
  listOutsideActs: 'as holdOutsideComputers: what other programs want done there; numbers, and nothing of what is asked',
  cleanOutsideComputers: 'as holdOutsideComputers: those of programs that live no more',
  listRefusedConnections: 'one program tests the refused connections of all areas again',
  listConnectionsWaitedFor: 'as listRefusedConnections, and wakes the runs that waited',
  takeDueTalks: 'one program looks after the tasks of other agents for all areas',
  putArea: 'the settings of the installation make the areas',
  listPartsFromStart: 'as putArea: what each area began with, before anybody asks which parts it has',
  areTablesNewer: 'the number of the newest change of the tables belongs to no area',
  listKnownKeys: 'the keys of the settings are those of all areas; names of keys and no key',
  lockKnownKeys: 'as listKnownKeys',
  putKnownKeys: 'as listKnownKeys',
  deleteKnownKey: 'as listKnownKeys',
  listProgramKeys: 'the names of the keys that each program has in its settings',
  countKeyUsesBesides: 'the sessions and the connection with Studio belong to no area',
  takeEncryptedSessions: 'as countKeyUsesBesides',
  putEncryptedSessions: 'as countKeyUsesBesides',
  renewStudioKey: 'as countKeyUsesBesides',
  closeArea: 'as putArea',
  listAreas: 'the program works through all areas: schedules, health, cleaning up',
  listConnectionChecksToTake: 'as listAreas: a program works on the checks of all areas, and takes one in its own area',
  listConnectionProofsToTake: 'the same',
  areaOfRun: 'the durable engine knows a run by its id alone',
  areaOfAskedTests: 'an order of Studio has the id of what an area has asked for, and names the area for tests alone',
  putPerson: 'a person signs in once for all areas',
  renamePerson: 'as putPerson',
  forgetPlayedPeople: 'as putPerson: made-up people of tries',
  getPerson: 'as putPerson',
  countPeopleSince: 'as putPerson: a person takes one place, in however many areas they work',
  countRunsAtWork: 'the places for runs at work belong to the whole Runtime',
  startsForPlaces: 'as countRunsAtWork: the areas take turns',
  deactivatePerson: 'who left has no role anywhere',
  closeAccount: 'as deactivatePerson',
  endSignInsOfLeaver: 'a sign-in is for all areas: it ends when somebody has left one and has no role in any other',
  hasLeft: 'somebody without a role asks for what is theirs: the question comes before anything in the name of the area, and names one',
  hasLeftNow: 'the same as a part of a query, which names the area',
  hasNewAddresses: 'the same: whoever asks for many areas names each',
  reachedNobody: 'the same',
  endSignInsOf: 'as endSignInsOfLeaver: a sign-in is for all areas',
  endSignInsOfOthers: 'the company has another sign-in service: nobody of the one before is signed in any more, in whatever area',
  moveFormerPerson: 'as putPerson: who comes through the new sign-in service is the person of before in all areas',
  listServicesOfBefore: 'as putPerson: through which services people came, and how many',
  hasOtherEverywhere: 'what holds in every area of the Runtime needs somebody who administers all of them',
  toursOf: 'a tour that somebody has seen in one area is not offered in the next one',
  keepTour: 'as toursOf',
  keysNamed: 'the settings join a program that comes over gRPC with a certificate to the access key of this name, and it has no area before that',
  findPersonOfToken: 'as putPerson: the sign-in service names in a token who a program speaks for',
  findPeople: 'an administrator gives a role to somebody who has none yet, by their address',
  rolesInAreas: 'the first page after the sign-in asks which areas there are',
  absencesOf: 'as rolesInAreas: the page of a person says where they are away',
  waitingByArea: 'as rolesInAreas: whoever works in several areas hears in one of them that something waits in another',
  sayAwayEverywhere: 'whoever is on holiday is it in every area, and says it once',
  endAbsenceEverywhere: 'as sayAwayEverywhere',
  areasWithRolesOver: 'as areasWithStarts: where a role has to be taken whose last day is over',
  setGroupRoles: 'the sign-in service names groups, and the settings map them to roles in several areas',
  addSignIn: 'as putPerson',
  findSignIn: 'a request comes with a token and no area yet',
  touchSignIn: 'as findSignIn',
  openSignIns: 'a session belongs to no area, and only the ids of those that the program knows come back',
  endSignIn: 'as findSignIn',
  takeSignInsToCheck: 'the sign-in service is asked for people, who belong to several areas',
  deleteOldGroupRoles: 'as setGroupRoles',
  rolesOfWhoLeft: 'as setGroupRoles: which of these roles are of somebody who had the address before',
  appendAreaEventIn: 'as setGroupRoles: what it changed stands in the record of each area',
  deleteOldSignIns: 'cleaning up',
  findAccessKey: 'a program comes with its key, which says itself for which area it is',
  openAccessKeys: 'the program asks from time to time whether the keys of the answers that are open still hold, for all areas at once',
  touchAccessKey: 'as findAccessKey',
  addRuntimeStop: 'stops every area',
  beginAlone: 'a system that knows no account counts the calls of this whole Runtime together, whichever area they are for',
  endAlone: 'as beginAlone',
  countInHour: 'as beginAlone',
  endRuntimeStop: 'as addRuntimeStop',
  listRuntimeStops: 'as addRuntimeStop',
  remindRuntimeStop: 'as addRuntimeStop',
  areasWithStops: 'says in which areas a stop has to be carried out',
  areasWithStoppedRuns: 'as areasWithStops',
  areasWithPausesDue: 'says in which areas a pause begins or ends now',
  putReceivers: 'the settings of the installation name the systems that hear of events, for all areas',
  takeReceiver: 'as putReceivers',
  leaveReceiver: 'as putReceivers',
  listAreasWithUnsent: 'as areasWithStarts',
  deleteOldUnsent: 'as putReceivers',
  countUnsent: 'what waits is a matter of the installation',
  areasWithStarts: 'says in which areas a schedule or an event waits',
  areasWhereWaits: 'as areasWithStarts, for the other lists of work in the background',
  rolesMarks: 'says whether people of an area came, left or changed their job, so that nobody has to look into it',
  dueAppStarts: 'as areasWithStarts',
  getStudioLink: 'a Runtime is paired with Studio once, for all areas',
  addStudioLink: 'as getStudioLink',
  keepBackFromStudio: 'the settings of the installation say which numbers no area tells Studio',
  deleteStudioLink: 'as getStudioLink',
  noteStudioAnswer: 'as getStudioLink',
  putStudioReleases: 'the releases of the organisation, which every area may install',
  getStudioReleases: 'as putStudioReleases',
  putStudioRules: 'what the units of the organisation say, which holds in every area',
  getStudioRules: 'as putStudioRules',
  putStudioShares: 'as putStudioRules',
  wantLargerShare: 'a limit that Studio divides is one for all areas of the Runtime',
  listStudioCosts: 'a unit has one budget for all areas',
  putStudioContentRules: 'as getStudioLink',
  putStudioMailDesigns: 'as getStudioLink',
  lookAtOrganizationRules: 'the rules of the organisation hold in every area',
  holdOrganizationRules: 'as lookAtOrganizationRules',
  listOrganizationRules: 'as lookAtOrganizationRules',
  addOrganizationRules: 'as lookAtOrganizationRules',
  listRulesForRecord: 'as lookAtOrganizationRules',
  takeSealedRules: 'as lookAtOrganizationRules',
  putRulesSeal: 'as lookAtOrganizationRules',
  listMailDesigns: 'the designs of the organisation for emails are there for every area',
  getMailDesignFile: 'as listMailDesigns',
  lockMailDesigns: 'as listMailDesigns',
  putMailDesign: 'as listMailDesigns',
  deleteMailDesign: 'as listMailDesigns',
  lookAtStudioTrust: 'what administrators of every area changed on the page Studio holds in every area',
  lastTrustChange: 'as lookAtStudioTrust',
  holdStudioTrust: 'as lookAtStudioTrust',
  listStudioTrust: 'as lookAtStudioTrust',
  addStudioTrust: 'as lookAtStudioTrust',
  putTrustSeal: 'as lookAtStudioTrust',
  holdInstallation: 'a backup brings back the whole database',
  putInstallation: 'as holdInstallation',
  readInstallation: 'as holdInstallation',
  noteMarked: 'as holdInstallation',
  openRunsByArea: 'the program may not close an area in which runs are open: only how many they are',
  beginRecoveries: 'as holdInstallation',
  endAllSessions: 'as holdInstallation',
  endActionsOfWorkers: 'as holdInstallation',
  endChannelWork: 'as holdInstallation',
  askForSentMemory: 'as holdInstallation',
  askForSentTalks: 'as holdInstallation',
  fillOwnIndexesAgain: 'as holdInstallation',
  writeFactGraphsAgain: 'as holdInstallation',
  closeOutsidePages: 'as holdInstallation',
  endOpenRecoveries: 'as holdInstallation',
  readWhereabouts: 'a copy of the whole database is set apart',
  ofNoArea: 'the same copy goes to another company: how much in it belongs to the whole Runtime, in numbers, and no row of an area',
  noteWhereabouts: 'as readWhereabouts',
  noteApart: 'as readWhereabouts',
  takeApart: 'as readWhereabouts',
  hasSignedInSince: 'as readWhereabouts',
  areasToTellOfRecovery: 'as areasWithStarts',
  areasWithNewEvents: 'as areasWithStarts: whose changes are not beside the database yet',
  areasWithChangesToRead: 'as areasWithStarts: who has to read after a restore what the copy does not know',
  areasWithChangesToDo: 'as areasWithStarts: where something is to be taken away again after a restore',
  readChangesAgain: 'as beginRecoveries: a restore is one of all areas',
  waitsSince: 'the Runtime tells Studio to which moment its whole database went back, while an area waits',
  wentBackTo: 'as waitsSince: one restore is of the whole database',
  allOpenSince: 'as waitsSince, once no area waits any more',
  listUntoldDays: 'the numbers of all areas go to Studio in one request',
  markDaysTold: 'as listUntoldDays',
  deleteOldStudioDays: 'cleaning up',
  listUntoldAgentDays: 'as listUntoldDays',
  markAgentDaysTold: 'as listUntoldDays',
  deleteOldAgentDays: 'cleaning up',
  listUntoldProofDays: 'as listUntoldDays',
  markProofDaysTold: 'as listUntoldDays',
  deleteOldProofDays: 'cleaning up',
  tellAllWorkers: 'the programs of one database tell each other which calls of workers have ended, or wait again',
  listAskedFor: 'a program that starts hears what waits for a worker, in all areas',
  endedCalls: 'as listAskedFor',
  lookAfterCalls: 'one round looks after the calls of all areas',
  listDueSignals: 'as lookAfterCalls',
  listSettingNumbers: 'each copy of the Runtime looks every two seconds whether something was changed in any area: only the number of the newest change',
  areasWithUnanswered: 'as areasWithStarts',
  deleteOldWorkerRows: 'cleaning up',
  endWorkerTroubles: 'as deleteOldWorkerRows',
  endTroubleEverywhere: 'Studio or a receiver of telemetry works again, which is one thing for all areas',
  setRunNews: 'as putReceivers',
  beginNewSeries: 'as holdInstallation',
  listAreasWithNews: 'as areasWithStarts',
  listCaseTestsForStudio: 'as areasWithStarts: what waits for Studio, which one connection tells for all areas',
  listCaseSetsForStudio: 'as listCaseTestsForStudio',
}

const at = new Date('2026-12-04T10:00:00Z')
/** Of the area `sales`: a run of it waits for a person, because one sender has sent so much. */
const HELD_START = 'form'
const ROUNDS = { rounds: 1, levels: 1, letGo: false }
const THE_DAY = { from: new Date('2026-12-04T00:00:00Z'), to: new Date('2026-12-05T00:00:00Z') }
const HAS_VECTOR = await serverHasVector()

/** Rows of `sales`, by their ids. */
interface Ids {
  releaseId: string
  otherReleaseId: string
  runId: string
  /** One whose record is deleted. */
  goneId: string
  caseId: string
  attemptId: string
  troubleId: string
  otherwiseId: string
  itemId: string
  /** The number of a group in a document system. */
  groupThere: string
  questionId: string
  draftingId: string
  measurementId: string
  watchId: string
  /** Of all bases with the label of theirs. */
  groupMeasurementId: string
  /** Of the facts of the base. */
  thing: string
  otherThing: string
  fact: string
  /** A customer of the map that a document of the base names, and a name that fits two of them. */
  sureRecord: string
  askedRecord: string
}

/** The other rows of `sales` have these ids. */
const PERSON = 'person-of-sales'
/** It repeats the run `runId`. */
const OF_OTHERS = 'asked-by-another-package'
const REPEAT = 'repeat-of-sales'
const KEPT: store.KeptOwner = { package: 'refunds', workflow: 'refund', name: 'last', keys: [''], tryCase: null }
/** What a run or a person changes. */
const KEPT_CHANGE: Omit<store.NewKeptChange, 'by'> = { does: 'set', value: 'x', before: null, after: 'x', at: new Date('2026-12-04T10:00:00Z'), until: new Date('2030-01-01') }
const CORRECTED = { person: 'p', reason: 'r' }
const AGENT = { kind: 'agent', package: 'refunds', id: 'refund-agent' } as const
const GONE = 'person-who-left'
const ACCESS = { connection: 'service-desk', personId: PERSON }
const SEALED = { ciphertext: new Uint8Array([3]), keyId: 'k1' }
const SEEN = { connection: 'ledgerly', package: 'refunds', kind: 'read', tool: 'get-invoice', shape: 'one' } as const
const LOOK = { connection: ACCESS.connection, of: 'a'.repeat(64), problem: null, account: { id: '1', name: 'Agents' }, granted: 'read', at }
const TESTED = { connection: 'service-desk', of: 'theirs', test: { ok: false, version: null, steps: [], warnings: [], code: 'no_secret', message: 'Theirs.' }, by: null, at, isRefused: true, lookAt: at, looks: 0 }
const CHECK = { connection: TESTED.connection, id: '01950000-0000-7000-8000-0000000c4ec0', app: 'todoist', of: 'theirs', what: 'changes' as const, lasts: false, by: PERSON, at, ...SEALED }
const CHECKER = { connection: CHECK.connection, id: CHECK.id, holder: 'program-there' }
const PROOF = { kind: 'database' as const, name: TESTED.connection, id: '01950000-0000-7000-8000-0000000c4ec1', system: 'postgresql', of: 'theirs', given: { makes: false }, by: PERSON, at }
const PROVER = { kind: PROOF.kind, name: PROOF.name, id: PROOF.id, holder: 'program-there' }
const WANTED = { connection: 'service-desk', kind: 'http', isMissing: false }
const THERE = { kind: 'teams', place: 'dm', channelPersonId: 'sam-there' }
/** The card of `GONE` about the approval. */
const CARD = { id: 'card-of-sales', takes: 0, version: 1, touches: 0, wanted: 1 }
const HOOK = { id: 'hook-of-sales', kind: 'address', address: 'https://erp.acme.test/agents', events: ['run.done'], workflows: null, withOutput: false, by: PERSON, at } satisfies Parameters<typeof store.addWebhook>[1]
const HOST = { ...HOOK, id: 'host-of-sales', kind: 'host', address: 'erp.acme.test', events: [] } satisfies Parameters<typeof store.addWebhook>[1]
const WAITING_CALL = { id: 'call-of-sales', webhookId: HOOK.id }
const FAILED = { status: 500, code: 'answer', tookMs: 5 }
const OLD_KEY = { keys: ['k1'], limit: 10 }
const SETTING: store.SettingRow = { number: 1, name: 'content', value: {}, replaces: null, backTo: null, by: PERSON, approvedBy: null, at, reason: 'r', keyId: 'k1', seal: new Uint8Array([3]) }
/** As SEALED, with another key. */
const OTHER = { ciphertext: new Uint8Array([4]), keyId: 'k2' }
/** What somebody has asked about the runs, while it is answered. */
const GUARD_MAP = { id: `map_${'a1'.repeat(16)}`, by: 'access_key:of-sales', talk: 'digest-of-sales', ...SEALED, at: new Date('2026-12-04T10:00:00Z'), until: new Date('2099-01-01T00:00:00Z') }
const GUARD_CALL: store.GuardCallRow & { day: string; took: number } = {
  id: '0199f0c1-0000-7000-8000-0000000000aa', at: new Date('2026-12-04T10:00:00Z'), day: '2026-12-04', took: 3, byKind: 'access_key', byId: 'of-sales', kind: 'prompt', isPiece: false, policies: ['shop@1'], result: 'changed',
  found: [{ what: 'value', kind: 'iban', name: null, rule: 'hide', severity: 'high', count: 1 }], gaps: [], chars: 10, tookMs: 2, yesBy: null, costUsd: '1',
}
/** A request of a person about their data, and what was found of them, which the program deletes now. */
/** A key that somebody took back after a copy of the database was made. */
const CHANGE_SINCE = { life: 'life', event: 1, at, type: 'key.revoked', actor: { kind: 'person', id: PERSON }, details: { id: 'key-of-sales', reason: 'Lost.' } } as const
const SAID_NO: Parameters<typeof store.addSaidNo>[1] = { what: 'write', request: null, notedBy: PERSON, at, marks: () => [{ kind: 'email', prints: ['print'], written: { ciphertext: new Uint8Array([1]), keyId: 'k1' } }] }
const HOURS = { prints: ['calendar of sales'], hours: [{ from: '2026-12-04T09:00:00Z', until: '2026-12-04T10:00:00Z' }], at }
const PROMISE = { id: '01950000-0000-7000-8000-00000000a5d1', what: 'answer', madeAt: at, dueOn: '2026-12-04', saysDay: true, attemptId: null, plannedBy: null, prints: ['print-of-sales'], said: new Uint8Array([1, 2]) } as const
const LETTER = { connection: 'mail', place: 'place-of-sales', at, prints: ['address-of-sales'] } as const
const DANGER = {
  id: '01950000-0000-7000-8000-00000000da01', kinds: ['hurt'], cameAt: at, cameBy: 'email', foundAt: at, said: new Uint8Array([1, 2]), senders: ['sender-of-sales'], words: ['hurt-of-sales'],
} as const
const SET_DAY = { what: 'offer', madeAt: at, dueOn: '2026-12-04', isLast: true, prints: ['print-of-sales'], said: new Uint8Array([1, 2]) } as const
const PERSON_ASK = {
  id: '01950000-0000-7000-8000-00000000a5c1', what: 'delete', cameAt: at, cameOn: '2026-12-01', cameBy: 'email', said: new Uint8Array([1, 2]), marks: ['mark-of-sales'], words: ['words-of-sales'], hasSender: true, foundAt: at,
} as const
const PERSON_REQUEST = { key: '01950000-0000-4000-8000-00000000d5a1', what: 'delete', laws: ['ccpa'], cameOn: '2026-12-01', cameBy: 'email', dueOn: '2027-01-15', places: { looked: {} }, notedBy: PERSON, who: () => SEALED, at } as const
const FIND_OF_PERSON = { place: 'memory', id: 'memory-of-sales~1', about: SEALED } as const
const RUN_FILE = { id: '01950000-0000-7000-8000-00000000f11e', owner: { kind: 'person', id: PERSON }, askedAt: at, asked: { name: 'runs.csv' }, key: SEALED } as const
const FILE_TAKE = { id: RUN_FILE.id, program: 'program-of-sales', takes: 1 }
const ASKED_ROWS = { by: 'run', sort: 'at', finder: {}, until: new Date('2100-01-01') } as const
const ASKED_RUNS = { id: 'question-of-sales', personId: PERSON, day: '2026-12-04', askedAt: at, seesAll: true, program: 'program-of-sales' }
/** An alert that is open, its message to a person, and the secret of its webhook. */
const ALERT: store.AlertTimeRow = {
  id: 'alert-of-sales', alert: 'orders-away', about: { connection: 'orders' }, asked: {}, found: {}, since: at, seenAt: at, openedAt: at, fineSince: null, calmMinutes: 5, telling: 1, againAt: at, takenBy: PERSON, takenAt: at, overAt: null, overWhy: null, endTold: false,
}
const REPORT_TIME: store.UseReportTime = { report: 'week', line: '0 7 * * 1 Europe/Berlin', nextAt: new Date('2030-01-07') }
const [TOLD_DAY, TOLD_TO] = ['2026-12-04', 'studio-1']
const REPORT_SEND: store.NewUseSend = { id: 'send-of-report', report: 'week', dueAt: new Date('2030-01-07'), by: 'email', personId: PERSON, target: '', at }
const ALERT_MESSAGE: store.NewAlertMessage = { id: 'message-of-alert', timeId: ALERT.id, kind: 'open', telling: 1, way: 'email:1', place: 0, by: 'email', target: '', personId: PERSON, says: {}, at }
const ALERT_SECRET = { alert: ALERT.alert, way: 'webhook:1' }
const WAITS_AFTER_RESTORE: store.RecoveryQuestion = { questionId: 'question', recoveryId: 'recovery', saw: 'not_there', action: 'book-refund' }
const AWAY_MODEL: store.ModelStateRow = { connection: 'main', model: 'm', reason: 'away', since: at, failures: 1, triedAt: at, nextTryAt: at, message: 'x' }
const ASKED_TESTS = { id: '01a2be00-0000-7000-8000-000000000001', package: 'refunds', version: '1.0.0', releaseDigest: 'd'.repeat(64), place: 'sandbox', askedBy: PERSON, askedAt: at }
const ENDED_TESTS = { ...ASKED_TESTS, id: '01a2be00-0000-7000-8000-000000000002', package: 'complaints' }
const MODEL_TEST: store.ModelTestRow = { lines: { tool: { state: 'yes', message: null, ms: 1, at: '2026-12-04T10:00:00.000Z' } }, what: 'digest', connection: 'main', model: 'm', problem: null, ms: 1, version: null, leftOut: [], costUsd: null, byId: PERSON, at, nextAt: at }
const MEASURED = { rule: 'promises-return', digest: 'a'.repeat(64), model: 'made-up' }
const MEASURED_TEXT = { number: 0, said: 'right', why: null, tookMs: 900, costUsd: '0.0011' } as const
const FOUND_BY_RULE = { what: 'rule', rule: 'promises-return', severity: 'high', follows: 'ask', count: 1 } as const
const OTHERWISE = { package: 'refunds', action: 'make-order', connection: 'ledgerly' }
const TROUBLE: store.NewTrouble = { code: 'model.gone', about: { connection: 'main', model: 'm' }, message: 'x', at }
const PAGE = { connection: 'handbook', page: 'file/library/1', version: '1.0', title: 'Returns', address: 'https://acme.test/returns', owner: 'support-lead', from: '2027-01-01', until: '2027-12-31', holdsFor: {}, note: null, approvedBy: PERSON, approvedAt: at }
const ASKS = { requestKey: 'read/1', retries: 0 }
/** The task of an agent of another platform, on which the run of that area waits. */
const TASK = { id: 'talk-there', connection: 'freight', skill: 'find-shipment', agent: 'Freight agent', work: 'work-there', isWrite: false, messageId: 'said-there', address: { url: 'https://freight.partner.test/a2a', binding: 'JSONRPC', version: '1.0', tenant: null } as const, endsAt: new Date('2030-01-01'), callBackDigest: 'digest' }
/** What an agent of another platform has asked in that area. */
const OWNER: store.TaskOwner = { address: 'refund', key: 'key-of-sales', personId: PERSON }
const OFFER = { address: 'refund', kind: 'workflow', package: 'refunds', name: 'refund' } as const
const ASKED_TASK = { ...OWNER, contextId: 'context', messageId: 'message', conversationId: 'talk-with-them', turnId: '1', begunAt: at }
const CONTEXT = { ...OWNER, personId: PERSON, contextId: 'context' }
const ROUND = { requests: { floor: { method: 'elicitation/create' } }, digests: { floor: 'd' }, state: null }
const ANSWER: store.SourceAnswerRow = {
  package: 'refunds', agent: 'refund-agent', field: 'days', between: [{ key: 'handbook:1', version: '1.0' }, { key: 'rule:days', version: 'a' }], right: null, note: 'since May', person: PERSON, at, runId: 'r',
  said: [{ title: 'Returns', address: null, owner: 'support-lead', quote: '14 days' }, { title: 'Days', address: null, owner: 'support-lead', quote: '30' }],
}
const ERP: store.SourceName = { kind: 'database', source: 'erp' }
const INVOICE: store.EntryName = { package: 'refunds', entry: 'object/invoice' }
const PLAN: store.PlannedPauseRow = { id: 'plan-of-sales', covers: 'tool', target: 'book-refund', allowsReserve: false, reason: 'r', times: {}, timeZone: 'Europe/Berlin', nextAt: at, setBy: 'p', setAt: at }
const FINDING: Parameters<typeof store.putFinding>[1] = { ...INVOICE, ...ERP, digest: 'd', title: 'Invoice', owner: 'finance-head', state: 'asked', seen: 's', changes: [], evidence: { facts: 1 }, usedBy: { workflows: [], agents: [] }, foundAt: at, until: at, isNews: true }
const COUNT: store.EventCount = { name: 'nexgile.runs.finished', labels: { 'nexgile.result': 'done' }, value: 1, times: 1, buckets: null }
const WORKER_KEY = 'worker-key-of-sales'
const ASKED = { package: 'refunds', agent: 'reader' }
const BUDGET_RUN: store.NewBudgetRun = { runId: 'r', package: 'refunds', personId: PERSON, accessKey: null, most: { usd: '2', tokens: 20 }, agents: {}, at, until: null }
const BUDGET_ASKED: store.BudgetAsked = { id: 'each', kind: 'person', subject: PERSON, what: 'money', from: '2026-12-04', to: '2026-12-04', window: 'day:2026-12-04' }
const BUDGET_EXTRA: store.BudgetExtra = { id: 'extra-of-sales', budget: 'each', subject: '', window: BUDGET_ASKED.window, what: 'money', amount: '3', reason: 'r', by: PERSON, at, endsAt: null }
const HOUR_ASKED: store.BudgetAsked = { ...BUDGET_ASKED, id: 'hour', what: 'tokens', since: new Date(at.getTime() - 3_600_000) }
const TURN_ON_ITS_WAY = { step: 'step/model-1', callKey: 'step/model-1', budgets: [`each ${PERSON}`], most: { usd: '2', tokens: 20 }, at, until: new Date('2030-01-01') }
const REST = { step: 'step/model-1', budget: 'each', subject: PERSON, since: at, until: new Date('2030-01-01') }
const JUDGED: store.AgentOfPackage = { package: 'refunds', agent: 'refund-agent' }
const JUDGING = { program: 'their program', today: '2026-12-05', at, until: new Date('2030-01-01') }
const JUDGED_RUN = (ids: { runId: string; caseId: string }): store.WorkToJudge => ({ ...JUDGED, kind: 'run', piece: null, runId: ids.runId, caseId: ids.caseId, day: '2026-12-04', version: '1.0.0', releaseDigest: 'd', workflow: 'refund', why: 'sample', conversationId: null, turns: null, event: null, tool: '', tries: 0, said: [] })
const JUDGED_CALL = (ids: { runId: string; caseId: string }): store.WorkToJudge => ({ ...JUDGED_RUN(ids), kind: 'call', piece: `c/${ids.runId}/1`, event: 1, tool: 'action:book-refund' })
const SCORE: store.NewScore = { judge: 'judge:polite', title: 'Polite', result: 1, least: 1, most: 5, goodFrom: 4, severity: null, problem: null, model: null, reason: null, costUsd: '1' }
const RECHECK = '01950000-0000-7000-8000-0000000000c1'
const JUDGING_ROUND = '01950000-0000-7000-8000-00000000000a'
const ENDED_ROUND = '01950000-0000-7000-8000-00000000000b'
const ROUND_WORK = (ids: { runId: string }) => ({ round: JUDGING_ROUND, runId: ids.runId, agent: JUDGED.agent })
const NEW_ROUND = (ids: { runId: string; caseId: string }): store.NewRound => ({
  id: JUDGING_ROUND, name: 'After the new model', maker: { kind: 'person', id: PERSON }, askedAt: at, chosen: {}, found: 1, leftOut: {}, expectedUsd: null, expectedMs: null,
  works: [{ ...JUDGED, runId: ids.runId, caseId: ids.caseId, workflow: 'refund', kind: 'run', version: '1.0.0', releaseDigest: 'd' }], judges: [{ judge: 'judge:refunds/polite', asked: {}, title: 'Polite', least: 1, most: 5, goodFrom: 4 }],
})
const ROUND_SCORE: store.NewRoundScore = { judge: 'judge:refunds/polite', title: 'Polite', result: 1, least: 1, most: 5, goodFrom: 4, severity: null, problem: null, model: null, reason: null, costUsd: '1', tookMs: 5 }
const BUDGET_MARK: store.BudgetMark = { budget: 'each', subject: PERSON, window: BUDGET_ASKED.window, limit: '5', mark: '80', used: '4', at }
const VIEW = { id: 'view-of-sales', personId: PERSON, name: 'slow ones', isShared: true, query: { longer: '10' }, at }
const TAX: store.OfferedFunction = { name: 'computeTax', version: '1', kind: 'read' }
const TICKET: store.Ticket = { id: 'begun-call', ticket: 'ticket' }
const COMPUTER: Omit<Parameters<typeof store.beginComputer>[1], 'runId'> = { step: 'fetch', caseId: 'case-of-a-computer', title: 'Fetch prices', sites: ['portal.example.test'], mostMs: 60_000, mostUsd: '1', work: {}, forPerson: null, startedAt: at }
const WORKBENCH: Omit<store.NewWorkbench, 'runId'> = { step: 'repair', caseId: 'case-of-a-workbench', title: 'Repair the files', image: 'python', mostMs: 60_000, mostUsd: '1', mostCommands: 10, work: {}, forPerson: null, keepMs: 1000, startedAt: at }
const PART: Omit<store.WorkbenchPart, 'number'> = { head: 'folder-of-sales', pieces: ['piece-of-sales'], bytes: 5, isWhole: true }
const REPOSITORY: Omit<store.BenchRepositoryRow, 'runId'> = { step: WORKBENCH.step, number: 1, state: 'open', checks: 'green', holds: Buffer.from('a repository of sales') }
const CHANGE: store.BenchChangeRow = { step: WORKBENCH.step, number: 1, commit: 'a1'.repeat(20), holds: 'change-of-sales', madeAt: new Date('2027-01-05T10:00:00Z') }
const MOST: store.OfferLimits = { workers: 10, offers: 10, since: at }
const SHELF = '01950000-0000-7000-8000-000000000001'
const HANDBOOK = '01950000-0000-7000-8000-000000000002'
const NO_WORDS = { parts: [], candidates: 0, counts: [0] }
/** Its vectors are still to be made. */
const NEWS = '01950000-0000-7000-8000-000000000003'
/** One memory with an entry that is read whole, one that has only its words, and one that nobody has read. */
const [READ, WITHOUT_VECTOR, UNREAD] = [1, 2, 3].map((number) => ({ memory: 'read-memory-of-sales', number })) as [store.MemoryEntryKey, store.MemoryEntryKey, store.MemoryEntryKey]
const EVERY_AGENT = { package: null, agent: null }
/** The nightly look at the memory of sales, which another program is at, and what it has found: a pair that nobody has judged, and an entry that nobody has read. */
const [NIGHT, LOOKING] = [{ number: 1 }, 'their look']
const [SORTING, SORTER] = [{ number: 1 }, 'their sorter']
const READ_ONCE = { by: 'agent', package: 'refunds', agent: 'reader', did: 'read', count: 1, entries: [{ ...READ, version: 1 }] } as const
const PAIR_TO_ASK = { one: { ...READ, version: 1 }, other: { ...WITHOUT_VECTOR, version: 1 }, what: 'same', state: 'ask', likeness: null } as const
const [FOUND_PAIR, FOUND_OLD] = ['pair-of-sales', 'old-of-sales']
/** What a model has found for `memory-of-sales`, and waits for a yes. */
/** The memory service of sales, and an entry that stands there. */
/** What a program has written about a customer of `sales`. */
const [CUSTOMER, SENT] = [{ field: '@customer', subjects: ['C-1'], sameAs: null }, { digest: 'digest-of-sales', source: 'CRM', key: 'crm-1', said: 'said' }]
const FROM_PROGRAM = { text: 'Pays late.', kind: 'agreement', source: 'CRM', saidAt: new Date('2026-12-04T09:00:00Z'), accessKey: 'key-of-sales', at: new Date('2026-12-04T10:00:00Z'), until: new Date('2030-01-01') }
const ASKED_BY_PROGRAM = { ...FROM_PROGRAM, ...SENT, id: 'asked-by-program-of-sales', memory: 'program-memory-of-sales', digest: 'other-digest-of-sales', keepMs: 1_000, overAt: null, against: null, expiresAt: new Date('2030-01-01') }
const [SERVICE, CARRIED] = ['service-of-sales', { memory: 'memory-of-sales', number: 1 }]
/** The copy of a conversation in this service. */
const COPY = { conversation: 'talk-of-sales', part: 1 }
const PROPOSAL = { id: 'proposal-of-sales', requestKey: 'propose/1', caseId: 'c', kind: 'wishes', text: 'Wants mails.', sentence: 'Please write mails.', place: 'letter', said: 'd', keepMs: 1_000, overAt: null, against: null, at, expiresAt: new Date('2030-01-01') }
const VECTOR = Array.from({ length: 384 }, () => 1 / Math.sqrt(384))
const WORK = { document: NEWS, model: 'm', startsAfter: 0, shelf: SHELF, title: 'Handbook', digest: 'same parts' }
/** The vectors of the handbook stand in a store of the company, too, beside those of a document that is gone here. */
const OWN_INDEX: store.NewOwnIndex & Pick<store.OwnIndexRow, 'wholeTo'> = { id: '01950000-0000-7000-8000-00000000000a', base: 'rules', shelf: SHELF, connection: 'vectors', place: 'p', whose: 'A store', name: 'nexgile-sales', model: 'm', size: 384, texts: false, wholeTo: 0 }
const [GONE_DOCUMENT, WRITES] = ['01950000-0000-7000-8000-00000000000b', 'their writer']
const WRITTEN = { document: HANDBOOK, since: 1, until: 2, readersDigest: 'nobody', numbers: [1] }
/** The facts of this base lie in a Neo4j of the customer, too, and somebody has changed one there. */
const FACT_GRAPH: store.NewFactGraph = { id: '01950000-0000-7000-8000-00000000000d', base: 'rules', connection: 'facts-rules', place: 'digest of the place', whose: 'Neo4j at neo4j.sales.test', key: 'nxsales00000000000001' }
const CALLED: store.GraphNames = { all: 'Nx_Thing', kinds: { part: 'Nx_Part' }, links: { near: 'Nx_IS_NEAR' } }
/** A knowledge base: version 1 is there, one document is being read, one could not be read, and one change can end. */
const BASE_SHELF = '01950000-0000-7000-8000-000000000004'
const RULE = '01950000-0000-7000-8000-000000000005'
const BASE_MESSAGE = '01950000-0000-7000-8000-000000000006'
const BY_PERSON: store.MadeBy = { kind: 'person', id: PERSON }
const BASE: store.BaseRow = { id: 'rules', title: 'Rules', about: '', owner: 'builder', editors: [], searchers: [], agents: ['*'], writers: ['helpdesk'], labels: ['service'], examples: ['May I send it back?'], reading: null, needsApproval: false, forTests: false, keepDays: 365, told: null, messageId: null, startsAfter: 0, shelf: BASE_SHELF, latest: 1, inUse: 1, madeBy: BY_PERSON, madeAt: at, changedAt: at, settings: null }
/** Parts of 800 letters: the document of version 1 is being read once more for it. */
const SHORT: store.SearchSettings = { by: 'both', meaning: 0.6, limit: 5, least: 0, alike: 'keep', sort: false, draft: false, draftUsd: 1, where: [], age: null, length: 800, shared: 0 }
const REBUILD: store.RebuildRow & { settings: store.SearchSettings } = { base: 'rules', what: 'settings', settings: SHORT, documents: null, pages: false, madeBy: BY_PERSON, madeAt: at, answers: true }
/** A question of the base, with its right part, and what the first measurement has found for it. The second one is open. */
const KNOWN_ONE: Parameters<typeof store.addKnownQuestion>[2] = { question: 'What does the rule say?', state: 'known', from: 'search', madeBy: BY_PERSON }
/** Two names that can mean one thing, a fact that joins them, and a program that reads the document for more. */
const NAMES: [store.ThingName, store.ThingName] = [{ kind: 'part', name: 'P-20', key: 'p-20', loose: 'p20' }, { kind: 'part', name: 'P 20', key: 'p 20', loose: 'p20' }]
const SAID = { link: 'near', words: 'P-20 stands near P 20.', part: 1, place: '' }
/** What the base takes from the map of a package, and the program of `sales` that compares it. */
const RECORD_KIND = { id: '01950000-0000-7000-8000-00000000001d', base: 'rules', package: 'shop', thing: 'customer', madeBy: PERSON }
const [MARK, WORDS_MARK, SPACE, COMPARES] = ['a'.repeat(64), 'b'.repeat(64), '1'.repeat(64), '01950000-0000-7000-8000-00000000001e']
const NAMED: store.RecordRow = { document: RULE, part: 1, state: 'sure', how: 'number', mark: MARK, saidMark: WORDS_MARK, sealed: new Uint8Array([7]), keyId: 'k1' }
const READER: store.FactReader = { base: 'rules', edition: 1, reader: ['all'], closed: [] }
const ALL_DOCUMENTS: store.DocumentsToRead = { sources: null, names: null, again: false }
const FACTS_READ = { base: 'rules', number: 1 }
const MARKED: store.Mark = { name: 'rule', title: 'Rule', place: '', passage: null, isRight: true }
const MEASURES: Parameters<typeof store.addMeasurement>[2] = { version: 1, model: null, ways: [{ tries: null, settings: SHORT }], why: 'asked', questions: 1, madeBy: BY_PERSON }
const GROUP_MEASURED: Parameters<typeof store.addGroupMeasurement>[1] = { place: '#service', bases: ['rules'], by: 'meaning', ages: [{ days: 400, floor: 0.3, day: 'field', field: 'valid from' }, null], madeBy: BY_PERSON }
const GROUP_FOUND: Omit<store.GroupMeasuredRow, 'question'> = { base: 'rules', asked: ['rules'], place: 1, alone: 1, byAge: [2, null], lacks: null, ms: 5, aloneMs: 4 }
/** A website of the base: its first reading has ended, and its second one has read one of two pages. */
const WEBSITE = '01950000-0000-7000-8000-000000000007'
const SITE_MESSAGE = '01950000-0000-7000-8000-000000000008'
const [HOME_PAGE, NEXT_PAGE] = ['https://help.example.com/', 'https://help.example.com/next']
const OTHER_ZONE = 'Pacific/Auckland'
const SITE: store.NewSource = { id: WEBSITE, base: 'rules', kind: 'website', title: 'Help', settings: { start: [HOME_PAGE], connection: 'members' }, repeats: '0 2 * * *', timeZone: OTHER_ZONE, nextAt: at, madeBy: BY_PERSON }
const READS: store.HeldReading = { source: WEBSITE, number: 2, holder: 'their program' }
/** A folder of a document system, too: a file in it with who may read it there, a page with one below it, and where the listing goes on. */
const PLACE = '01950000-0000-7000-8000-000000000009'
const [LISTING, NEXT_LISTING] = ['01950000-0000-7000-8000-00000000000a', '01950000-0000-7000-8000-00000000000b']
const READS_PLACE: store.HeldReading = { source: PLACE, number: 1, holder: 'there: their program' }
const IN_PLACE: store.FileThere = { id: 'file', name: 'guide.docx', title: 'Guide', parent: 'folder', folders: null, url: 'https://acme.test/guide.docx', version: '1', at: null, type: 'text/plain', size: 1, attachedTo: null, leftOut: null }
const NAMED_THERE = 'sharepoint:0123456789abcdef/file'
const GOES_ON: store.SealedMarker = { bytes: new Uint8Array([1]), keyId: 'k1' }
const LONG_AFTER = new Date('2030-01-01')
const WATCHED = { system: 'sharepoint', connection: 'documents', place: '/drives/here/root' }
const CHANNEL = { id: '01950000-0000-7000-8000-0000000000ff', proof: 'a'.repeat(64), address: 'https://runtime.example.com/api/v1/notices/sharepoint?area=sales&channel=01950000-0000-7000-8000-0000000000ff' }
const PERSON_THERE = { kind: 'person', externalId: 'person' } as const
const GROUP_THERE = { kind: 'group', externalId: 'group' } as const
const PAGE_TEXT: NonNullable<store.SavedPage['text']> = { title: 'Home', canonical: null, digest: 'd', mark: 'm', etag: null, modified: null, changedOn: null, file: null, marks: [], about: {} }
const FOUND: Omit<store.MeasuredRow, 'question'> = { way: 0, place: 1, wrongPlace: null, why: null, lacks: 'meaning: away', ms: 5, found: [{ d: RULE, n: 1, s: 0.9, is: 'right' }] }
const comes = (name: 'rule' | 'next' | 'scan'): store.NewItem => ({ what: 'put', name, title: null, address: null, changedOn: null, source: null, readers: null, fields: {}, file: FILE[name] })
/** A call of a model that is on its way. */
const CALL_AT_WORK = { key: 'step/model', eventKey: 'step/model/called', actor: { kind: 'agent', id: 'refund-agent' }, most: { type: 'model.called' } } as const
const callOf = (runId: string, id: string): store.NewCall => ({ ...TAX, id, runId, question: id, step: id, connection: 'prices', input: SEALED, outputSchema: null, endsWithRun: true, files: null, at })
const NOBODY: store.CallError = { code: 'no_worker', message: 'x', again: true, nothingHappened: true }
const TIMES = { repeatKey: 'k', timeoutMs: 60_000, beginBy: null }
const TALK = { id: 'talk-of-sales', personId: PERSON, package: 'refunds', agent: 'refund-agent', title: null, beginKey: 'begun', keepMs: 1000, at }
const TURN = { conversationId: 'talk-of-sales', body: 'digest', said: new Uint8Array([1]), at, isNewer: false }
const SHEET: Omit<store.NewSheetVersion, 'runId'> = { conversationId: TALK.id, number: null, kind: 'chart', by: 'agent', basedOn: null, isForAll: false, turn: 1, requestKey: 'show', head: new Uint8Array([5]), body: new Uint8Array([6]), digest: 'd', size: 1, rests: ['seen'], at, mostSheets: 50, mostVersions: 200 }
const SUMMARY: Omit<store.NewSummary, 'runId'> = { conversationId: TALK.id, isForAll: false, basedOn: null, upTo: 1, waiting: [], messages: 1, by: 'agent', isCorrected: false, body: new Uint8Array([3]), rests: [], at, oldestAt: at }
/** An agent of sales for people without an account (#2177), one of its visitors with the conversation above, and what they have proven. */
const TERMS: store.PublicTerms = { name: 'help', byLink: true, byWindow: false, byA2a: false, sites: [], perVisitor: 30, perNetwork: 200, forAll: null, dayUsd: '10', keepDays: 30 }
const OPENED = { ...TERMS, id: 'opened', package: 'refunds', agent: 'refund-agent', title: 'Refunds', reason: 'r', by: 'p', at }
const VISITOR = { id: 'visitor', publicId: OPENED.id, secret: 'digest of a secret', door: 'page' as const, site: null, language: 'en', riddle: null, at }
const SHOWN = { id: 'proof-of-visitor', visitorId: VISITOR.id, conversation: TALK.id, tool: 'get-order', kind: 'email' as const, value: 'digest of an address', address: 'sealed', at }
const COUNTED = { publicId: OPENED.id, day: '2026-12-04', what: 'messages' as const }
const heldOf = ({ runId }: Pick<Ids, 'runId'>): store.HeldTurn => ({ conversationId: TALK.id, number: 1, runId, last: 1, isNotWanted: false, isAnswered: false, isOver: false, writer: null, shown: null })
/** new-parts.ts: whatever a part has */
const ALL_WORK = ['conversations', 'talks', 'sources', 'bases', 'basesWithFacts', 'basesOutside', 'graphsOutside', 'computers', 'askedOutside', 'tasksOfOthers', 'webhooks', 'workbenches'] as const satisfies readonly store.WorkOfParts[]
const NEW_EVENT = { at, type: 'run.started', v: 1, actor: { kind: 'system' }, releaseDigest: 'x', digest: 'a'.repeat(64) } as const

/**
 * For each function a call in `finance` that names rows of `sales`, and what it answers. `refused` is a refusal of the database.
 * Where a function makes a row of its own, the ids in it are those of `sales`.
 */
const arrivalWith = (id: string, runId: string, messageId: string | null = null): store.EventArrivalRow => ({ id, at, messageId, part: 1, event: 'order.returned', eventId: 'e-1', outcome: 'started', why: null, place: null, field: null, status: 202, times: 1, secret: 1, runId, cameAs: null, againOf: null, by: null, isExample: false })

const ATTEMPTS: Record<string, { call(tx: AreaTx, ids: Ids): Promise<unknown>; answer: unknown }> = {
  getArea: { call: (tx) => store.getArea(tx).then((area) => area?.id), answer: 'finance' },
  // asked.ts
  listAsked: { call: (tx, ids) => store.listAsked(tx, ids.runId), answer: [] },
  // letter-files.ts
  whenFilesCame: { call: (tx, ids) => store.whenFilesCame(tx, ids.caseId), answer: [] },
  // asked-tests.ts
  askTests: { call: (tx) => store.askTests(tx, ASKED_TESTS).then((row) => [row?.id, row?.state]), answer: 'refused' },
  newestAskedTests: { call: (tx) => store.newestAskedTests(tx), answer: [] },
  endedAskedTests: { call: (tx) => store.endedAskedTests(tx, 10), answer: [] },
  moveAskedTests: { call: (tx) => store.moveAskedTests(tx, ASKED_TESTS.id, ['asking'], { state: 'running', at }), answer: false },
  deleteOldAskedTests: { call: (tx) => store.deleteOldAskedTests(tx, new Date('2030-01-01')), answer: undefined },
  // model-list.ts
  modelFacts: { call: (tx) => store.modelFacts(tx).then(({ states, good }) => [states, [...good]]), answer: [[], []] },
  claimModelTry: { call: (tx) => store.claimModelTry(tx, AWAY_MODEL, at, new Date('2027-01-01')), answer: false },
  failedAgain: { call: (tx) => store.failedAgain(tx, AWAY_MODEL, () => ({ ...AWAY_MODEL, failures: 2 })).then(({ state, isNew }) => [state.failures, isNew]), answer: [2, true] },
  listModelTroubles: { call: (tx) => store.listModelTroubles(tx, new Date('2000-01-01')), answer: [] },
  refusedNow: { call: (tx) => store.refusedNow(tx, { connection: 'main', model: 'n' }, { reason: 'refused', message: 'x', begun: at, at }, 1), answer: undefined },
  answeredAgain: { call: (tx) => store.answeredAgain(tx, AWAY_MODEL), answer: undefined },
  putModelTest: { call: (tx) => store.putModelTest(tx, { ...MODEL_TEST, ms: 2, lines: {} }), answer: { ...MODEL_TEST, ms: 2, lines: {} } },
  listModelTests: { call: (tx) => store.listModelTests(tx), answer: [] },
  claimModelTest: { call: (tx) => store.claimModelTest(tx, MODEL_TEST, { at, until: new Date('2027-01-01'), ifDue: false }), answer: true },
  leaveModelTest: { call: (tx) => store.leaveModelTest(tx, MODEL_TEST.what, new Date('2027-01-01')), answer: undefined },
  deleteOldModelTests: { call: (tx) => store.deleteOldModelTests(tx, new Date('2030-01-01'), []), answer: undefined },
  // model-versions.ts: in the other area the same model has answered as another version before, and it is a first one here
  answeredAs: { call: (tx) => store.answeredAs(tx, { connection: 'main', model: 'n', version: 'n-2' }, at), answer: null },
  versionTold: { call: (tx) => store.versionTold(tx, { connection: 'main', model: 'n', version: 'n-1' }, at), answer: undefined },
  listModelVersions: { call: (tx) => store.listModelVersions(tx), answer: [] },
  deleteOldModelVersions: { call: (tx) => store.deleteOldModelVersions(tx, new Date('2030-01-01'), []), answer: undefined },
  // levels.ts: a role of `sales` has levels, and a run of it was counted
  countLevels: { call: (tx, ids) => store.countLevels(tx, [ids.runId]), answer: null },
  levelsSince: { call: (tx) => store.levelsSince(tx, { from: '2026-01-01', timeZone: 'UTC' }), answer: new Map() },
  deleteOldLevels: { call: (tx) => store.deleteOldLevels(tx, new Date('2100-01-01')), answer: undefined },
  // area-settings.ts
  holdSettings: { call: (tx) => store.holdSettings(tx), answer: { next: 1 } },
  addSetting: { call: (tx) => store.addSetting(tx, { ...SETTING, number: 1 }), answer: undefined },
  listNewestSettings: { call: (tx) => store.listNewestSettings(tx), answer: [] },
  listOlderSettings: { call: (tx) => store.listOlderSettings(tx, 'content', 9), answer: [] },
  listSettingsAfter: { call: (tx) => store.listSettingsAfter(tx, 'content', 0, 9), answer: [] },
  getSetting: { call: (tx) => store.getSetting(tx, 1), answer: null },
  getNewestSetting: { call: (tx) => store.getNewestSetting(tx, 'content'), answer: null },
  listSettingChanges: { call: (tx) => store.listSettingChanges(tx, {}), answer: [] },
  // changes-overview.ts: `sales` has at least one of each
  listSettingsFrom: { call: (tx) => store.listSettingsFrom(tx, 0, 10), answer: [] },
  listEndedProposals: { call: (tx) => store.listEndedProposals(tx, {}), answer: [] },
  countChanges: { call: (tx) => store.countChanges(tx, {}, 'UTC'), answer: { sums: { all: 0, refused: 0, outdated: 0, people: 0, settings: 0 }, days: [], results: [], names: [] } },
  sumChanges: { call: (tx) => store.sumChanges(tx, {}), answer: { all: 0, refused: 0, outdated: 0, people: 0, settings: 0 } },
  noteRefusedRequest: { call: (tx) => store.noteRefusedRequest(tx, { kind: 'person', id: PERSON }, { day: '2026-12-04', at, before: '2026-01-01' }), answer: undefined },
  listRefusedRequests: { call: (tx) => store.listRefusedRequests(tx, { from: '2026-12-01', to: '2026-12-03' }), answer: [] },
  listRefusedDays: { call: (tx) => store.listRefusedDays(tx, { from: new Date(0), to: new Date('2100-01-01') }, 'UTC'), answer: [] },
  listNightWork: { call: (tx) => store.listNightWork(tx, { from: new Date(0), to: new Date('2100-01-01') }, ['night.made'], { from: 23, until: 5 }, 'UTC'), answer: [] },
  listWaitingReceivers: { call: (tx) => store.listWaitingReceivers(tx, new Date('2100-01-01')), answer: [] },
  listEventsFrom: { call: (tx) => store.listEventsFrom(tx, new Date(0), ['night.made']), answer: [] },
  namesOfActors: { call: (tx) => store.namesOfActors(tx, [{ kind: 'access_key', id: 'k1' }]), answer: new Map() },
  listSwitchChanges: { call: (tx) => store.listSwitchChanges(tx, { startsWith: 'cont' }), answer: [] },
  // new-parts.ts: `sales` has at least one of each
  countWorkOfParts: { call: (tx) => store.countWorkOfParts(tx, ALL_WORK, at), answer: Object.fromEntries(ALL_WORK.map((what) => [what, 0])) },
  countOpenRunsOf: { call: (tx) => store.countOpenRunsOf(tx, [store.sha256('refunds 1.0.0')]), answer: 0 },
  getSettingsNumberOfRun: { call: (tx, ids) => store.getSettingsNumberOfRun(tx, ids.runId), answer: null },
  renewSettingsOfRun: { call: (tx, ids) => store.renewSettingsOfRun(tx, ids.runId), answer: undefined },
  addSettingProposal: { call: (tx) => store.addSettingProposal(tx, { ...SETTING, id: 'mine' }), answer: true },
  listSettingProposals: { call: (tx) => store.listSettingProposals(tx), answer: [] },
  getSettingProposal: { call: async (tx) => [await store.getSettingProposal(tx, { id: 'proposal-of-sales' }), await store.getSettingProposal(tx, { waitsFor: 'content' })], answer: [null, null] },
  endSettingProposal: { call: (tx) => store.endSettingProposal(tx, 'proposal-of-sales', { state: 'refused', by: 'p', at, reason: 'x', number: null }), answer: false },
  takeSealedSettings: { call: (tx) => store.takeSealedSettings(tx, { ...OLD_KEY, after: 0 }), answer: [] },
  putSettingSeal: { call: (tx) => store.putSettingSeal(tx, { number: 1, keyId: 'k2', seal: new Uint8Array([4]) }), answer: undefined },
  // code.ts
  getCodeSwitch: { call: (tx) => store.getCodeSwitch(tx), answer: null },
  setCodeSwitch: { call: (tx) => store.setCodeSwitch(tx, { isOn: false, reason: 'x', by: PERSON, at }), answer: false },
  brokenOffToday: { call: (tx) => store.brokenOffToday(tx, at), answer: [] },
  // conversations.ts
  putChatAgents: { call: (tx) => store.putChatAgents(tx, 'refunds', []), answer: undefined },
  listChatAgents: { call: (tx) => store.listChatAgents(tx), answer: [] },
  addConversation: { call: (tx, ids) => store.addConversation(tx, { ...TALK, id: 'mine', caseId: ids.caseId, firstRunId: ids.runId, releaseId: ids.releaseId }), answer: 'refused' },
  getConversation: { call: (tx) => store.getConversation(tx, TALK.id), answer: null },
  holdConversation: { call: (tx) => store.holdConversation(tx, TALK.id), answer: null },
  findConversationOfRun: { call: (tx, ids) => store.findConversationOfRun(tx, ids.runId), answer: null },
  talkersOfRuns: { call: (tx, ids) => store.talkersOfRuns(tx, [ids.runId]), answer: new Map() },
  findBegun: { call: (tx) => store.findBegun(tx, PERSON, ['begun']), answer: null },
  listConversations: { call: (tx) => store.listConversations(tx, { personId: PERSON }), answer: [] },
  renameConversation: { call: (tx) => store.renameConversation(tx, TALK.id, new Uint8Array([2])), answer: undefined },
  endConversation: { call: (tx) => store.endConversation(tx, TALK.id, at), answer: false },
  listOpenRunsOfCase: { call: (tx, ids) => store.listOpenRunsOfCase(tx, ids.caseId), answer: [] },
  emptyConversation: { call: (tx) => store.emptyConversation(tx, TALK.id), answer: undefined },
  holdWorkOfCase: { call: (tx, ids) => store.holdWorkOfCase(tx, ids.caseId), answer: true },
  holdConversationOfCase: { call: (tx, ids) => store.holdConversationOfCase(tx, ids.caseId), answer: undefined },
  getTurnOfRun: { call: (tx, ids) => store.getTurnOfRun(tx, ids.runId), answer: null },
  listConversationsToDelete: { call: (tx) => store.listConversationsToDelete(tx, new Date('2030-01-01')), answer: [] },
  addTurn: { call: (tx, ids) => store.addTurn(tx, { ...TURN, number: 2, runId: ids.runId, key: 'second' }), answer: 'refused' },
  answerTurn: { call: (tx, ids) => store.answerTurn(tx, { runId: ids.runId, answered: new Uint8Array([2]), tokens: 1, at }), answer: null },
  listTurns: { call: (tx) => store.listTurns(tx, TALK.id, {}), answer: [] },
  getTurn: { call: (tx) => store.getTurn(tx, TALK.id, { number: 1 }), answer: null },
  isAnswering: { call: (tx) => store.isAnswering(tx, TALK.id), answer: false },
  letTurnsIn: { call: (tx) => store.letTurnsIn(tx, { most: 10, now: at }), answer: { letIn: [], waiting: 0 } },
  turnsThatMayBegin: { call: (tx) => store.turnsThatMayBegin(tx, { most: 10, now: at, closed: [] }), answer: [] },
  countWaitingTurns: { call: (tx) => store.countWaitingTurns(tx), answer: 0 },
  lacksPerson: { call: (tx, ids) => store.lacksPerson(tx, ids.runId), answer: false },
  listTurnTools: { call: (tx, ids) => store.listTurnTools(tx, [ids.runId]), answer: [] },
  listTurnApprovals: { call: (tx, ids) => store.listTurnApprovals(tx, [ids.runId]), answer: [] },
  listTurnsNumbered: { call: (tx) => store.listTurnsNumbered(tx, TALK.id, [1, 2]), answer: [] },
  findTurnTool: { call: (tx, ids) => store.findTurnTool(tx, TALK.id, ids.attemptId), answer: null },
  listTurnQuestions: { call: (tx, ids) => store.listTurnQuestions(tx, [ids.runId]), answer: [] },
  statesOfActs: { call: (tx, ids) => store.statesOfActs(tx, [ids.attemptId, 'approval']), answer: [] },
  listConversationsWithOldTurns: { call: (tx) => store.listConversationsWithOldTurns(tx, new Date('2030-01-01')), answer: [] },
  listOldTurns: { call: (tx) => store.listOldTurns(tx, TALK.id, new Date('2030-01-01')), answer: [] },
  listAnswersWithFilesOf: { call: (tx, ids) => store.listAnswersWithFilesOf(tx, TALK.id, [ids.runId]), answer: [] },
  listSaidTimes: { call: (tx) => store.listSaidTimes(tx, TALK.id, 2), answer: [] },
  countTurns: { call: (tx) => store.countTurns(tx, TALK.id), answer: { count: 0, first: null } },
  // for this area there is no such conversation, so nothing is left of it
  isNothingLeft: { call: (tx) => store.isNothingLeft(tx, TALK.id), answer: true },
  listCaseWithBefore: { call: (tx, ids) => store.listCaseWithBefore(tx, ids.caseId), answer: [] },
  listCaseKeys: { call: (tx, ids) => store.listCaseKeys(tx, [ids.caseId]).then((keys) => keys.size), answer: 0 },
  // conversation-sheets.ts
  // public-agents.ts
  listPublicAgents: { call: (tx) => store.listPublicAgents(tx), answer: [] },
  getPublicAgent: { call: (tx) => store.getPublicAgent(tx, { id: OPENED.id }), answer: null },
  // both areas can have one of this name
  addPublicAgent: { call: (tx) => store.addPublicAgent(tx, { ...OPENED, id: 'mine' }), answer: 'added' },
  changePublicAgent: { call: (tx) => store.changePublicAgent(tx, { id: OPENED.id, version: 1 }, { ...TERMS, name: 'other', state: 'closed', opens: false, title: 'Other', reason: 'r', by: 'p', at }), answer: null },
  isPublicOpen: { call: (tx) => store.isPublicOpen(tx, OPENED.id), answer: false },
  addPublicVisitor: { call: (tx) => store.addPublicVisitor(tx, { ...VISITOR, id: 'mine' }), answer: 'refused' },
  findPublicVisitor: { call: (tx) => store.findPublicVisitor(tx, OPENED.id, VISITOR.secret), answer: null },
  getPublicVisitor: { call: (tx) => store.getPublicVisitor(tx, VISITOR.id), answer: null },
  seePublicVisitor: { call: (tx) => store.seePublicVisitor(tx, VISITOR.id, { language: 'de', key: 'k', at }), answer: undefined },
  deletePublicVisitor: { call: (tx) => store.deletePublicVisitor(tx, VISITOR.id), answer: false },
  addPublicTalk: { call: (tx) => store.addPublicTalk(tx, { conversation: TALK.id, publicId: OPENED.id, visitorId: VISITOR.id, at }), answer: 'refused' },
  listPublicTalks: { call: (tx) => store.listPublicTalks(tx, VISITOR.id), answer: [] },
  isPublicTalkOf: { call: (tx) => store.isPublicTalkOf(tx, VISITOR.id, TALK.id), answer: false },
  visitorOfRun: { call: (tx, ids) => store.visitorOfRun(tx, ids.runId), answer: null },
  notePublicQuestion: { call: (tx) => store.notePublicQuestion(tx, { conversation: TALK.id, turn: 1, said: 'wants_person', at }), answer: undefined },
  listUnanswered: { call: (tx) => store.listUnanswered(tx, OPENED.id), answer: [] },
  addPublicProof: { call: (tx) => store.addPublicProof(tx, { ...SHOWN, id: 'mine' }), answer: 'refused' },
  getPublicProof: { call: (tx) => store.getPublicProof(tx, VISITOR.id, SHOWN.id), answer: null },
  listOpenProofs: { call: (tx) => store.listOpenProofs(tx, VISITOR.id, TALK.id), answer: [] },
  hasProven: { call: (tx) => store.hasProven(tx, VISITOR.id, { kind: 'number', tool: null, values: ['digest of a number'], since: new Date(0) }), answer: false },
  changePublicProof: { call: (tx) => store.changePublicProof(tx, SHOWN.id, { code: 'c', sentAt: at, address: null, tries: 5, state: 'closed', provenAt: null }), answer: undefined },
  countPublic: { call: (tx) => store.countPublic(tx, { ...COUNTED, who: 'visitor v' }), answer: 'refused' },
  countPublicFor: { call: (tx) => store.countPublicFor(tx, COUNTED, 'visitor v'), answer: 'refused' },
  countPublicName: { call: (tx) => store.countPublicName(tx, { ...COUNTED, what: 'site' }, 'https://other.example', 5), answer: 'refused' },
  listPublicNames: { call: (tx) => store.listPublicNames(tx, { ...COUNTED, what: 'site' }), answer: [] },
  readPublicUsd: { call: (tx) => store.readPublicUsd(tx, store.visitorsPerson(OPENED.id), COUNTED.day), answer: '0' },
  listPublicAtWork: { call: (tx) => store.listPublicAtWork(tx, OPENED.id), answer: [] },
  readPublicCount: { call: (tx) => store.readPublicCount(tx, COUNTED), answer: 0 },
  readPublicDay: { call: (tx) => store.readPublicDay(tx, { day: COUNTED.day, from: new Date(0), to: new Date('2030-01-01') }).then((all) => all.filter(({ publicId }) => publicId === OPENED.id)), answer: [] },
  deleteOldPublic: { call: (tx) => store.deleteOldPublic(tx, { before: new Date('2030-01-01'), day: '2030-01-01', proofs: new Date('2030-01-01') }), answer: 0 },
  addSheetVersion: { call: (tx, ids) => store.addSheetVersion(tx, { ...SHEET, runId: ids.runId }), answer: { kind: 'gone' } },
  getSheet: { call: (tx) => store.getSheet(tx, TALK.id, 1), answer: null },
  listSheets: { call: (tx) => store.listSheets(tx, TALK.id), answer: [] },
  listSheetsOfRun: { call: (tx, ids) => store.listSheetsOfRun(tx, ids.runId), answer: [] },
  // conversation-summaries.ts
  addSummary: { call: (tx, ids) => store.addSummary(tx, { ...SUMMARY, runId: ids.runId }), answer: null },
  newestSummary: { call: (tx) => store.newestSummary(tx, TALK.id, false), answer: null },
  getSummary: { call: (tx) => store.getSummary(tx, TALK.id, 1), answer: null },
  listSummaries: { call: (tx) => store.listSummaries(tx, TALK.id), answer: [] },
  listSummariesOfRun: { call: (tx, ids) => store.listSummariesOfRun(tx, ids.runId), answer: [] },
  listOldSummaries: { call: (tx) => store.listOldSummaries(tx, new Date('2030-01-01')), answer: [] },
  shortenSummary: { call: (tx) => store.shortenSummary(tx, { conversationId: TALK.id, number: 1 }, { body: new Uint8Array([4]), oldestAt: at }), answer: undefined },
  deleteSummary: { call: (tx) => store.deleteSummary(tx, { conversationId: TALK.id, number: 1 }), answer: undefined },
  // conversation-events.ts
  holdTurnOfRun: { call: (tx, ids) => store.holdTurnOfRun(tx, ids.runId), answer: null },
  noteFirstShown: { call: (tx) => store.noteFirstShown(tx, { conversationId: TALK.id, number: 1 }, at), answer: undefined },
  takeWriting: { call: (tx, ids) => store.takeWriting(tx, heldOf(ids), 'me', at), answer: undefined },
  addTalkEvents: { call: (tx, ids) => store.addTalkEvents(tx, heldOf(ids), [{ type: 'turn.began', facts: {} }], at), answer: undefined },
  tellOfRun: { call: (tx, ids) => store.tellOfRun(tx, ids.runId), answer: undefined },
  tellOfAsked: { call: (tx) => store.tellOfAsked(tx, 'approval', 'approval'), answer: undefined },
  tellOfConversation: { call: (tx) => store.tellOfConversation(tx, TALK.id), answer: undefined },
  listTalkEvents: { call: (tx) => store.listTalkEvents(tx, TALK.id), answer: [] },
  listTalkWords: { call: (tx) => store.listTalkWords(tx, { personId: PERSON }), answer: [] },
  standingsOfTalks: { call: (tx) => store.standingsOfTalks(tx, [TALK.id]), answer: [] },
  stopTurns: { call: (tx) => store.stopTurns(tx, TALK.id, { at }), answer: [] },
  turnIsOver: { call: (tx, ids) => store.turnIsOver(tx, heldOf(ids), 'failed', at), answer: undefined },
  listTurnsToCancel: { call: (tx) => store.listTurnsToCancel(tx, new Date('2030-01-01')), answer: [] },
  listTurnsToFold: { call: (tx) => store.listTurnsToFold(tx, new Date('2030-01-01')), answer: [] },
  foldTurn: { call: (tx, ids) => store.foldTurn(tx, heldOf(ids), new Uint8Array([3])), answer: undefined },
  stoppedAmong: { call: (tx, ids) => store.stoppedAmong(tx, [ids.runId]), answer: [] },
  listSaid: { call: (tx) => store.listSaid(tx, TALK.id), answer: [] },
  // held.ts
  listRunsByCase: { call: (tx, ids) => store.listRunsByCase(tx, { caseId: ids.caseId }), answer: [] },
  countRuns: { call: (tx) => store.countRuns(tx), answer: 0 },
  listHeldValues: { call: (tx, ids) => store.listHeldValues(tx, ids.runId), answer: [] },
  listHeldEvents: { call: (tx) => store.listHeldEvents(tx), answer: [] },
  listHeldNotes: { call: (tx) => store.listHeldNotes(tx), answer: [] },
  listHiddenValues: { call: (tx) => store.listHiddenValues(tx, 'case-of-sales'), answer: [] },
  listFilesOfCase: { call: (tx, ids) => store.listFilesOfCase(tx, ids.caseId), answer: [] },
  // teams.ts
  holdRights: { call: (tx, ids) => store.holdRights(tx, ids.caseId, 'invoice'), answer: [] },
  openStepAround: { call: (tx, ids) => store.openStepAround(tx, ids.runId, 'read/get/1'), answer: 'read/get/1' },
  putRight: { call: (tx, ids) => store.putRight(tx, ids.caseId, 'invoice', { runId: ids.runId, step: 'read', agentId: 'mine', givenTo: null, givenStep: null }, at), answer: 'refused' },
  endGivenRights: { call: (tx, ids) => store.endGivenRights(tx, ids.runId, 'read/clerk/1', null), answer: undefined },
  endTeams: { call: (tx, ids) => store.endTeams(tx, [ids.runId]), answer: undefined },
  holdBudget: { call: (tx, ids) => store.holdBudget(tx, { runId: ids.runId, key: 'case' }, at), answer: 'refused' },
  takeFromBudget: { call: (tx, ids) => store.takeFromBudget(tx, { runId: ids.runId, key: 'case' }, { id: 'mine', usd: 1, tokens: 1, until: at }), answer: 'refused' },
  settleBudgetCall: { call: (tx) => store.settleBudgetCall(tx, 'call', { usd: 0, tokens: 0 }), answer: undefined },
  addStudioCounts: { call: (tx) => store.addStudioCounts(tx, [{ at, package: 'refunds', started: 1, ended: 'failed', costUsd: '2' }]), answer: undefined },
  // studio-agents.ts
  addStudioScore: { call: (tx) => store.addStudioScore(tx, { day: '2026-12-04', package: 'refunds', agent: 'refund-clerk', score: '1' }), answer: undefined },
  readWaitingForPeople: { call: (tx) => store.readWaitingForPeople(tx), answer: { runs: 0, since: null } },
  readProofs: { call: (tx) => store.readProofs(tx, ['run.started'], 5), answer: { events: [], deletedRuns: 0, keepsDays: null, list: null } },
  // proofs.ts: a sign-in, a changed release and more of `sales` stand on that day
  countProofs: { call: (tx) => store.countProofs(tx, THE_DAY), answer: expect.objectContaining({ releases: [0, 0], runs: [0, null], sign_ins: [0, 0], settings: [0, 0] }) },
  listExceptions: { call: (tx) => store.listExceptions(tx, THE_DAY), answer: [] },
  listAreaChanges: { call: (tx) => store.listAreaChanges(tx, THE_DAY, { types: ['setting.changed', 'role.given', 'key.created'] }), answer: [] },
  readAreaFacts: { call: async (tx) => ({ ...(await store.readAreaFacts(tx, { now: at, keyName: 'k1', unusedDays: 90 })), clock_off_seconds: null }), answer: expect.objectContaining({ administrators: 0, unused_people: 0, unused_keys: 0, access_key_days: 0, secret_age_days: 0, record_days: null }) },
  lastChanges: { call: (tx) => store.lastChanges(tx, { releases: { types: ['release.activated', 'release.retired'], settings: ['alerts'] } }), answer: new Map() },
  noteFactsOfDay: { call: (tx) => store.noteFactsOfDay(tx, at, { administrators: 9 }), answer: undefined },
  listProofDays: { call: (tx) => store.listProofDays(tx, { from: '2026-12-01', to: '2026-12-31' }), answer: [] },
  countProofDays: { call: (tx) => store.countProofDays(tx, { from: '2026-12-04', to: '2026-12-04' }), answer: expect.objectContaining({ releases: [0, 0], runs: [0, null], sign_ins: [0, 0], settings: [0, 0] }) },
  countOpenDays: { call: (tx) => store.countOpenDays(tx, at), answer: { days: 0, isMore: false } },
  noteSettingsFile: { call: (tx) => store.noteSettingsFile(tx, { digest: 'mine', numbers: {} }), answer: null },
  addAgentCounts: { call: (tx, ids) => store.addAgentCounts(tx, { calls: [{ at, package: 'refunds', agent: 'reader', costUsd: '2' }], ends: [{ at, package: 'refunds', run: ids.runId, number: 100, failed: true }] }), answer: undefined },
  listAgentSigns: { call: (tx) => store.listAgentSigns(tx), answer: [] },
  // it is another agent of the same name, which was not asked yet
  holdDueSign: { call: (tx) => store.holdDueSign(tx, { ...ASKED, now: at }), answer: [] },
  putNextSign: { call: (tx) => store.putNextSign(tx, ASKED, { at, costs: [], problem: 'too_dear' }), answer: undefined },
  putAgentSign: { call: (tx) => store.putAgentSign(tx, ASKED, { at, answers: false, tookMs: 1, problem: 'too_late' }), answer: null },
  addSignCost: { call: (tx) => store.addSignCost(tx, { ...ASKED, at, costUsd: '3' }), answer: undefined },
  readStudioArea: { call: (tx) => store.readStudioArea(tx), answer: { open: 0, active: [], troubles: {} } },
  getTraceContent: { call: (tx) => store.getTraceContent(tx), answer: null },
  setTraceContent: { call: (tx) => store.setTraceContent(tx, { from: at, until: new Date('2030-01-01') }), answer: undefined },
  // runs.ts
  takeCase: {
    // the same key is another case in another area
    call: (tx, ids) => store.takeCase(tx, { package: 'refunds', workflow: 'refund', key: `case of ${ids.runId}`, caseId: 'mine', runId: 'mine', until: at, at }).then((taken) => taken.caseId),
    answer: 'mine',
  },
  getCase: { call: (tx, ids) => store.getCase(tx, ids.caseId), answer: null },
  // the same key as one of the other area: it is another case
  hasGoneOnFrom: { call: (tx) => store.hasGoneOnFrom(tx, 'try-of-sales', 'try-before-of-sales'), answer: false },
  addTryCase: { call: (tx, ids) => store.addTryCase(tx, { package: 'refunds', workflow: 'refund', key: `case of ${ids.runId}`, caseId: 'mine', runId: 'mine', until: at, at }), answer: true },
  isTryCase: { call: (tx) => store.isTryCase(tx, 'try-of-sales'), answer: false },
  keepTries: { call: (tx, ids) => store.keepTries(tx, [ids.runId], at), answer: undefined },
  goOnInTry: { call: (tx, ids) => store.goOnInTry(tx, { caseId: ids.caseId, runId: ids.runId, until: at }), answer: undefined },
  listLeftTries: { call: (tx) => store.listLeftTries(tx, new Date('2100-01-01')), answer: [] },
  listOldTries: { call: (tx) => store.listOldTries(tx, new Date('2100-01-01')), answer: [] },
  addRun: {
    call: (tx, ids) => store.addRun(tx, { id: 'new', caseId: ids.caseId, releaseId: ids.releaseId, package: 'refunds', workflow: 'refund', state: 'running', startedBy: { kind: 'person', id: 'p' }, input: { inline: 1 }, at }),
    answer: 'refused',
  },
  classesOfCases: { call: async (tx, ids) => (await store.classesOfCases(tx, [ids.caseId])).size, answer: 0 },
  classOfRun: { call: (tx, ids) => store.classOfRun(tx, ids.runId), answer: null },
  classesOfRuns: { call: async (tx, ids) => (await store.classesOfRuns(tx, [ids.runId])).size, answer: 0 },
  documentsBehindCase: { call: (tx) => store.documentsBehindCase(tx), answer: [] },
  // it says something of a case of its own area that is not there yet, as a start does, and nothing of the other one
  addOutsideSession: { call: (tx) => store.addOutsideSession(tx, { id: crypto.randomUUID(), place: 'e2b', settings: {}, holdSeconds: 60, seconds: 60 }), answer: undefined },
  setOutsideSession: { call: (tx) => store.setOutsideSession(tx, OUTSIDE_SESSION, 'theirs'), answer: undefined },
  holdOutsideSessions: { call: (tx) => store.holdOutsideSessions(tx, [OUTSIDE_SESSION], 600), answer: undefined },
  removeOutsideSession: { call: (tx) => store.removeOutsideSession(tx, OUTSIDE_SESSION), answer: undefined },
  countOutsideSessions: { call: (tx) => store.countOutsideSessions(tx), answer: {} },
  raiseClass: { call: (tx, ids) => store.raiseClass(tx, ids.caseId, { mark: 'a', class: 'protected', rank: 3, source: 'text' }, at), answer: undefined },
  listRaisings: { call: (tx, ids) => store.listRaisings(tx, ids.caseId), answer: [] },
  listClassMarks: { call: (tx, ids) => store.listClassMarks(tx, ids.caseId), answer: [] },
  askLowerClass: { call: (tx, ids) => store.askLowerClass(tx, { id: 'change', of: { caseId: ids.caseId }, runId: ids.runId, from: 'protected', to: null, reason: 'x', askedBy: PERSON, at }).then((row) => row?.id), answer: 'change' },
  getClassChange: { call: (tx) => store.getClassChange(tx, 'change'), answer: null },
  listClassChanges: { call: (tx) => store.listClassChanges(tx, 'open'), answer: [] },
  endClassChange: { call: (tx) => store.endClassChange(tx, 'change', { decision: 'withdrawn', by: PERSON, at }), answer: false },
  lowerClass: { call: (tx, ids) => store.lowerClass(tx, ids.caseId, { to: null, changeId: 'change', at }), answer: null },
  holdDocumentClass: { call: (tx) => store.holdDocumentClass(tx, HANDBOOK), answer: null },
  setFileClass: { call: (tx) => store.setFileClass(tx, 'file-1', { class: 'protected', rank: 3, from: 'text' }), answer: false },
  classesOfFiles: { call: (tx) => store.classesOfFiles(tx, ['file-1']), answer: [] },
  classesOfShelves: { call: (tx) => store.classesOfShelves(tx, 'base', 'rules'), answer: [] },
  classFile: { call: (tx) => store.classFile(tx, 'file-1', { class: 'protected', rank: 3, from: 'text', prints: [{ key: 'k', print: 'a' }] }), answer: undefined },
  putClassPrints: { call: (tx) => store.putClassPrints(tx, 'file-1', { class: 'protected', rank: 3 }, [{ key: 'k', print: 'b' }]), answer: undefined },
  leavePrintsTo: { call: (tx) => store.leavePrintsTo(tx, { key: 'next', keys: ['k'] }), answer: undefined },
  findClassPrint: { call: (tx) => store.findClassPrint(tx, ['said']), answer: null },
  documentsToClass: { call: (tx) => store.documentsToClass(tx, { known: ['protected'] }), answer: [] },
  setDocumentClass: { call: (tx) => store.setDocumentClass(tx, HANDBOOK, 'secret'), answer: undefined },
  classOfDocument: { call: (tx) => store.classOfDocument(tx, HANDBOOK), answer: null },
  classesOfDocuments: { call: (tx) => store.classesOfDocuments(tx, [HANDBOOK]), answer: [] },
  classedFilesOf: { call: (tx, ids) => store.classedFilesOf(tx, ids.caseId), answer: [] },
  hasHigherBelow: { call: (tx, ids) => store.hasHigherBelow(tx, ids.caseId, -1), answer: false },
  // outside-computers.ts
  takeOutsideComputer: { call: (tx) => store.takeOutsideComputer(tx, { ...OUTSIDE_COMPUTER, place: 'browserbase', holdSeconds: 60 }), answer: true },
  openedOutsideComputer: { call: (tx) => store.openedOutsideComputer(tx, OUTSIDE_COMPUTER), answer: undefined },
  getOutsideComputer: { call: (tx) => store.getOutsideComputer(tx, OUTSIDE_COMPUTER.id), answer: null },
  removeOutsideComputer: { call: (tx) => store.removeOutsideComputer(tx, OUTSIDE_COMPUTER), answer: undefined },
  unwantOutsideComputer: { call: (tx) => store.unwantOutsideComputer(tx, OUTSIDE_COMPUTER.id), answer: null },
  askOutsideAct: { call: (tx) => store.askOutsideAct(tx, { ...OUTSIDE_ACT, id: crypto.randomUUID(), key: 'look', ask: SEALED }), answer: undefined },
  getOutsideAsk: { call: (tx) => store.getOutsideAsk(tx, OUTSIDE_ACT), answer: null },
  answerOutsideAct: { call: (tx) => store.answerOutsideAct(tx, { ...OUTSIDE_ACT, answer: SEALED }), answer: undefined },
  takeOutsideAnswer: { call: (tx) => store.takeOutsideAnswer(tx, OUTSIDE_ACT), answer: null },
  tellOutsideComputers: { call: (tx) => store.tellOutsideComputers(tx, { for: OUTSIDE_COMPUTER.holder }), answer: undefined },
  getRun: { call: (tx, ids) => store.getRun(tx, ids.runId), answer: null },
  listRuns: { call: (tx) => store.listRuns(tx), answer: [] },
  listFailedRuns: { call: (tx) => store.listFailedRuns(tx, { endedAfter: new Date(0), at, limit: 10 }), answer: [] },
  // the run stands there as the one that its step may have started, too
  stepsThatFailed: { call: async (tx, ids) => (await store.stepsThatFailed(tx, [{ runId: ids.runId, key: 'read', inside: ids.runId }])).map(({ runId: _, ...rest }) => rest), answer: [{ step: null, code: null, hasUnknownResult: false, inside: null }] },
  restsOfRun: { call: (tx, ids) => store.restsOfRun(tx, ids.runId), answer: [] },
  moveRun: { call: (tx, ids) => store.moveRun(tx, ids.runId, { from: ['running'], to: 'canceled', at }), answer: false },
  countOpenRuns: { call: (tx, ids) => store.countOpenRuns(tx, ids.releaseId), answer: 0 },
  startStep: { call: (tx, ids) => store.startStep(tx, { runId: ids.runId, key: 'new', step: 'new', kind: 'agent', at }), answer: 'refused' },
  moveStep: { call: (tx, ids) => store.moveStep(tx, { runId: ids.runId, key: 'read', to: 'waiting' }), answer: false },
  endStep: { call: (tx, ids) => store.endStep(tx, { runId: ids.runId, key: 'read', state: 'done', at }), answer: false },
  startStepsAgain: { call: (tx, ids) => store.startStepsAgain(tx, { runId: ids.runId, keys: ['read'], attempt: 2, at }), answer: [] },
  addCost: { call: (tx, ids) => store.addCost(tx, { runId: ids.runId, step: 'read', usd: '0.5' }), answer: undefined },
  listSteps: { call: (tx, ids) => store.listSteps(tx, ids.runId), answer: [] },
  // repeated runs (FLW-10): `REPEAT` repeats the run of the other area
  addTakenSteps: { call: (tx, ids) => store.addTakenSteps(tx, { runId: REPEAT, from: ids.runId, steps: [{ key: 'new', step: 'new', kind: 'data', state: 'done', output: { inline: 1 } }], at }), answer: 'refused' },
  giveCaseTo: { call: (tx, ids) => store.giveCaseTo(tx, ids.caseId, { from: [ids.runId, REPEAT], to: 'mine' }), answer: undefined },
  listBelow: { call: (tx, ids) => store.listBelow(tx, [ids.runId, REPEAT]), answer: [] },
  listRepeatsOf: { call: (tx, ids) => store.listRepeatsOf(tx, ids.runId), answer: [] },
  listSameWork: { call: (tx) => store.listSameWork(tx, REPEAT), answer: [] },
  listAskedRuns: { call: async (tx, ids) => [await store.listAskedRuns(tx, ids.runId), await store.listAskedRuns(tx, ids.runId, 'read/credit-check.expert/1')], answer: [[], []] },
  askedFor: { call: (tx) => store.askedFor(tx, OF_OTHERS), answer: null },
  getOthersOfRun: { call: (tx) => store.getOthersOfRun(tx, OF_OTHERS), answer: { uses: [], calledBy: null } },
  getRunsAbove: { call: (tx) => store.getRunsAbove(tx, OF_OTHERS), answer: { callers: [], workflows: [], personId: null, accessKey: null } },
  inputsAbove: { call: (tx) => store.inputsAbove(tx, OF_OTHERS), answer: [] },
  costOfOthers: { call: (tx, ids) => store.costOfOthers(tx, ids.runId), answer: '0' },
  packagesOfRuns: { call: (tx, ids) => store.packagesOfRuns(tx, [ids.runId, OF_OTHERS]), answer: new Map() },
  addRunReleases: { call: (tx, ids) => store.addRunReleases(tx, ids.runId, [{ package: 'refunds', range: '^9.0', release: null, problem: 'There is none.' }]), answer: 'refused' },
  listRunReleases: { call: (tx, ids) => store.listRunReleases(tx, ids.runId), answer: [] },
  listPackagesUsing: { call: (tx, ids) => store.listPackagesUsing(tx, ids.releaseId), answer: [] },
  listReleasesToUse: { call: (tx) => store.listReleasesToUse(tx, ['refunds']), answer: [] },
  // of nobody, so that nothing of the other area may go with it
  writePackageUses: { call: (tx) => store.writePackageUses(tx, []), answer: undefined },
  listPackageUses: { call: async (tx, ids) => [await store.listPackageUses(tx), await store.listPackageUses(tx, { of: ids.releaseId })], answer: [[], []] },
  listStarters: { call: (tx) => store.listStarters(tx, REPEAT), answer: [] },
  listTalkers: { call: (tx, ids) => store.listTalkers(tx, [REPEAT, ids.runId]), answer: new Map() },
  repeatsOfRuns: { call: (tx, ids) => store.repeatsOfRuns(tx, [ids.runId]), answer: new Map() },
  listRestsOfSteps: { call: (tx, ids) => store.listRestsOfSteps(tx, ids.runId), answer: { rests: new Map(), tooLarge: [] } },
  listAskedRequests: { call: (tx, ids) => store.listAskedRequests(tx, [ids.runId]), answer: [] },
  startOfRun: { call: (tx, ids) => store.startOfRun(tx, ids.runId), answer: null },
  beginningOf: { call: (tx, ids) => store.beginningOf(tx, ids.runId), answer: null },
  listStartedOf: { call: (tx, ids) => store.listStartedOf(tx, ids.runId, [ids.runId]), answer: new Set() },
  listStartsOfRuns: { call: (tx, ids) => store.listStartsOfRuns(tx, ids.runId), answer: [] },
  inputOfStep: { call: (tx, ids) => store.inputOfStep(tx, ids.runId, 'read'), answer: { actionId: null, input: undefined, taken: null, hasLeft: false } },
  getStep: { call: (tx, ids) => store.getStep(tx, ids.runId, { key: 'read', attempt: 1 }), answer: null },
  // run-search.ts
  searchRuns: { call: (tx, ids) => Promise.all([store.searchRuns(tx, { text: `case of ${ids.runId}` }), store.searchRuns(tx, { text: ids.runId }), store.searchRuns(tx, { text: 'receipt-of-sales' }), store.searchRuns(tx, { text: 'attempt' })]), answer: [[], [], [], []] },
  listWaitsForMorning: { call: (tx) => store.listWaitsForMorning(tx), answer: [] },
  listHeardSince: { call: (tx, ids) => store.listHeardSince(tx, ids.runId, new Date('2020-01-01')), answer: [] },
  listWaitsFor: { call: (tx, ids) => store.listWaitsFor(tx, [ids.runId]), answer: [] },
  getRunFacts: { call: (tx, ids) => store.getRunFacts(tx, ids.runId), answer: null },
  // people belong to the whole Runtime, access keys to their area
  namesOfIds: { call: (tx) => store.namesOfIds(tx, { people: [PERSON], keys: ['key-of-sales'] }).then((names) => [Object.keys(names.people), names.keys]), answer: [[PERSON], {}] },
  // run-facts.ts
  findRuns: { call: (tx, ids) => Promise.all([{}, { text: ids.runId }, { tag: 'tag-of-sales' }, { who: { kind: 'api', id: 'key-of-sales' } as const }, { releaseId: ids.releaseId }].map((finder) => store.findRuns(tx, finder))), answer: [[], [], [], [], []] },
  // run-files.ts
  getGuardMap: { call: (tx) => store.getGuardMap(tx, { id: GUARD_MAP.id, by: GUARD_MAP.by, at }), answer: null },
  getGuardMapOfTalk: { call: (tx) => store.getGuardMapOfTalk(tx, { by: GUARD_MAP.by, digests: [GUARD_MAP.talk], at }), answer: null },
  holdGuardMap: { call: (tx) => store.holdGuardMap(tx, GUARD_MAP.id), answer: null },
  // the same talk of the same program here is another one
  startGuardMap: { call: (tx) => store.startGuardMap(tx, { ...GUARD_MAP, ...OTHER }).then(({ keyId }) => keyId), answer: OTHER.keyId },
  putGuardMap: { call: (tx) => store.putGuardMap(tx, { id: GUARD_MAP.id, until: new Date('2100-01-01'), ...OTHER }), answer: undefined },
  endGuardMaps: { call: (tx) => store.endGuardMaps(tx, new Date('2101-01-01')), answer: 0 },
  takeGuardMaps: { call: (tx) => store.takeGuardMaps(tx, { ...OLD_KEY, after: null }), answer: [] },
  putGuardMapKey: { call: (tx) => store.putGuardMapKey(tx, { id: GUARD_MAP.id, ...OTHER }), answer: undefined },
  addGuardCalls: { call: (tx) => store.addGuardCalls(tx, [GUARD_CALL]), answer: undefined },
  listGuardCalls: { call: (tx) => store.listGuardCalls(tx, {}), answer: [] },
  listGuardDays: { call: (tx) => store.listGuardDays(tx, { from: '2026-01-01', to: '2099-12-31' }), answer: [] },
  sumGuardFinds: { call: (tx) => store.sumGuardFinds(tx, { from: '2026-01-01', to: '2099-12-31' }), answer: [] },
  sumGuardCosts: { call: (tx) => store.sumGuardCosts(tx, { day: GUARD_CALL.day, policy: 'shop' }), answer: '0' },
  endGuardCalls: { call: (tx) => store.endGuardCalls(tx, new Date('2100-01-01')), answer: 0 },
  endGuardDays: { call: (tx) => store.endGuardDays(tx, '2099-12-31'), answer: 0 },
  addRunFile: { call: (tx) => store.addRunFile(tx, { ...RUN_FILE, key: OTHER }), answer: 'added' },
  listRunFiles: { call: (tx) => store.listRunFiles(tx, { kind: 'person', id: 'somebody-of-sales' }, at), answer: [] },
  getRunFile: { call: (tx) => store.getRunFile(tx, RUN_FILE.id, { kind: 'person', id: 'somebody-of-sales' }, at), answer: null },
  readRunFilePart: { call: (tx) => store.readRunFilePart(tx, RUN_FILE.id, 0), answer: null },
  nextRunFilePart: { call: (tx) => store.nextRunFilePart(tx, RUN_FILE.id), answer: null },
  readRunFileKeys: { call: (tx) => store.readRunFileKeys(tx, RUN_FILE.id), answer: [] },
  planRunFile: { call: (tx) => store.planRunFile(tx, FILE_TAKE, ASKED_ROWS, { most: 10, perPart: 5 }), answer: null },
  putRunFilePart: { call: (tx) => store.putRunFilePart(tx, FILE_TAKE, { number: 0, body: new Uint8Array([1]), rows: 1, bytes: 1, until: at }), answer: false },
  endRunFile: { call: (tx) => store.endRunFile(tx, FILE_TAKE, { state: 'done', at, endsAt: at }), answer: false },
  leaveRunFile: { call: (tx) => store.leaveRunFile(tx, FILE_TAKE), answer: undefined },
  putRunFileKey: { call: (tx) => store.putRunFileKey(tx, { id: RUN_FILE.id, ...OTHER }), answer: undefined },
  takeRunFileKeys: { call: (tx) => store.takeRunFileKeys(tx, { ...OLD_KEY, after: null }), answer: [] },
  forgetRunFiles: { call: (tx, ids) => store.forgetRunFiles(tx, [ids.runId]), answer: undefined },
  deleteRunFile: { call: (tx) => store.deleteRunFile(tx, RUN_FILE.id, { kind: 'person', id: 'somebody-of-sales' }), answer: false },
  deleteOldRunFiles: { call: (tx) => store.deleteOldRunFiles(tx, new Date('2100-01-01')), answer: 0 },
  takeRunFile: { call: (tx) => store.takeRunFile(tx, { program: 'another', now: at, until: at }).then((row) => row?.key ?? null), answer: null },
  // run-rows.ts
  findRunRows: { call: async (tx) => (await Promise.all(store.ROWS_BY.flatMap((by) => (['at', 'cost', 'score'] as const).map((sort) => store.findRunRows(tx, { by, sort, finder: {}, until: new Date('2100-01-01'), limit: 10 }))))).flat(), answer: [] },
  readRunRows: { call: async (tx, ids) => (await Promise.all(store.ROWS_BY.map((by) => store.readRunRows(tx, { by, finder: {}, until: new Date('2100-01-01'), keys: [ids.runId, ids.caseId] })))).flat(), answer: [] },
  runsOfRows: { call: async (tx, ids) => (await Promise.all(store.ROWS_BY.map(async (by) => [...(await store.runsOfRows(tx, { by, finder: {}, until: new Date('2100-01-01') }, [ids.runId, ids.caseId]))]))).flat(), answer: [] },
  countRunsSince: { call: (tx) => store.countRunsSince(tx, new Date(0)), answer: {} },
  countRunsOutsideTalks: { call: (tx) => store.countRunsOutsideTalks(tx, {}, new Date('2100-01-01')), answer: 0 },
  numbersOfRuns: { call: async (tx) => (await store.numbersOfRuns(tx, {}, [new Date(0), new Date('2100-01-01')])).all, answer: 0 },
  // run-compare.ts
  groupsOfRuns: { call: async (tx) => (await Promise.all(store.RUN_GROUPS.map((by) => store.groupsOfRuns(tx, {}, by)))).flat(), answer: [] },
  usesOfRuns: { call: (tx) => store.usesOfRuns(tx, {}), answer: [] },
  topRuns: { call: async (tx) => [...(await store.topRuns(tx, {}, 'slowest', 10)), ...(await store.topRuns(tx, {}, 'dearest', 10))], answer: [] },
  stepsOfRun: { call: (tx, ids) => store.stepsOfRun(tx, ids.runId, 10), answer: { steps: [], all: 0 } },
  // run-times.ts and model-times.ts: a call of a model of `sales` was measured
  readTimesOfRun: { call: (tx, ids) => store.readTimesOfRun(tx, ids.runId), answer: null },
  moreNumbersOfRuns: {
    call: async (tx) => (await store.moreNumbersOfRuns(tx, {}, [new Date(0), new Date('2100-01-01')], store.MORE_NUMBERS)).total,
    answer: { firstWord: { runs: 0, half: null, p95: null }, talks: { runs: 0, talks: 0 }, people: { runs: 0, people: 0 }, scores: { runs: 0, judged: 0, mean: null }, waited: { runs: 0, half: null, p95: null } },
  },
  timesOfModels: { call: (tx) => store.timesOfModels(tx, { days: 90, now: at }), answer: [] },
  deleteOldModelCalls: { call: (tx) => store.deleteOldModelCalls(tx, new Date('2100-01-01')), answer: 0 },
  // run-questions.ts: `sales` has a question of the same person with the same id, and the same program works on it
  addRunQuestion: { call: (tx) => store.addRunQuestion(tx, { ...ASKED_RUNS, ...OTHER }, { program: ASKED_RUNS.program, until: at }), answer: 'added' },
  listRunQuestions: { call: (tx) => store.listRunQuestions(tx, ASKED_RUNS), answer: [] },
  keepRunQuestion: { call: (tx) => store.keepRunQuestion(tx, ASKED_RUNS, { ...OTHER, calls: 9, inputTokens: 9, outputTokens: 9, costUsd: '9', until: new Date('2030-01-01') }), answer: false },
  holdRunQuestion: { call: (tx) => store.holdRunQuestion(tx, ASKED_RUNS, new Date('2030-01-01')), answer: false },
  endRunQuestion: { call: (tx) => store.endRunQuestion(tx, { id: ASKED_RUNS.id, program: null }, { state: 'stopped', reason: null, at }), answer: false },
  takeRunQuestion: { call: (tx) => store.takeRunQuestion(tx, { program: 'another', now: new Date('2100-01-01'), until: new Date('2100-01-02') }), answer: null },
  forgetRunQuestions: { call: (tx) => store.forgetRunQuestions(tx, PERSON), answer: 0 },
  deleteOldRunQuestions: { call: (tx) => store.deleteOldRunQuestions(tx, { day: '2100-01-01', costsFrom: '2100-01-01' }), answer: 0 },
  holdQuestionMoney: { call: (tx) => store.holdQuestionMoney(tx, ASKED_RUNS.day, '1', '1.5'), answer: true },
  settleQuestionMoney: { call: (tx) => store.settleQuestionMoney(tx, ASKED_RUNS.day, '1', '0'), answer: undefined },
  addCostBesideRuns: { call: (tx) => store.addCostBesideRuns(tx, { what: 'quality', callsWithoutPrice: 0, tokensIn: 10, tokensOut: 1, costUsd: '0.5', at, keepMonths: 24 }), answer: undefined },
  addCostsByAccount: {
    call: (tx) => store.addCostsByAccount(tx, [{ day: '2027-01-02', connection: 'made-up', kind: 'anthropic', model: 'made-up-main', calls: 1, callsWithoutPrice: 0, callsEstimated: 0, callsUnsure: 0, tokensIn: 10, tokensCached: 0, tokensKept: 0, tokensOut: 1, searches: 0, pictures: 0, costUsd: '0.5' }], 24),
    answer: undefined,
  },
  costsByAccount: { call: (tx) => store.costsByAccount(tx, { from: '2000-01-01', to: '2000-01-02' }).then(({ lines }) => lines), answer: [] },
  sumCostsBesideRuns: { call: (tx) => store.sumCostsBesideRuns(tx, { from: '2000-01-01', to: '2000-01-02' }).then(({ lines }) => lines), answer: [] },
  questionCostOf: { call: (tx) => store.questionCostOf(tx, ASKED_RUNS.day), answer: { usd: '0', calls: 0 } },
  translationCostOf: { call: (tx) => store.translationCostOf(tx, ASKED_RUNS.day), answer: { usd: '0', calls: 0 } },
  deleteOldTranslationCosts: { call: (tx) => store.deleteOldTranslationCosts(tx, '2100-01-01'), answer: 0 },
  holdTranslationMoney: { call: (tx) => store.holdTranslationMoney(tx, ASKED_RUNS.day, '1', '1.5'), answer: true },
  settleTranslationMoney: { call: (tx) => store.settleTranslationMoney(tx, ASKED_RUNS.day, '1', '0'), answer: undefined },
  takeEncryptedQuestions: { call: (tx) => store.takeEncryptedQuestions(tx, { ...OLD_KEY, after: null }), answer: [] },
  putQuestionKey: { call: (tx) => store.putQuestionKey(tx, { id: ASKED_RUNS.id, ...OTHER }), answer: undefined },
  oldestRunAt: { call: (tx) => store.oldestRunAt(tx, {}), answer: null },
  sumRunUses: { call: (tx) => store.sumRunUses(tx, {}), answer: [] },
  factsOfRuns: { call: async (tx, ids) => [...(await store.factsOfRuns(tx, [ids.runId])).keys()], answer: [] },
  listRunChoices: { call: async (tx) => Object.values(await store.listRunChoices(tx, {})).flat().filter(Boolean), answer: [] },
  countedSince: { call: (tx) => store.countedSince(tx), answer: null },
  listRunsToCount: { call: (tx) => store.listRunsToCount(tx, 10), answer: [] },
  // a run that this area does not have is held by nobody, and nothing waits for it
  countOldRuns: { call: (tx, ids) => store.countOldRuns(tx, [ids.runId]).then((held) => held.length), answer: 1 },
  summedSince: { call: (tx) => store.summedSince(tx), answer: null },
  listRunsToSum: { call: (tx) => store.listRunsToSum(tx, 10), answer: [] },
  // as countOldRuns
  sumOldRuns: { call: (tx, ids) => store.sumOldRuns(tx, [ids.runId]).then((held) => held.length), answer: 1 },
  listRunsToPay: { call: (tx) => store.listRunsToPay(tx, 10), answer: [] },
  payOldRuns: { call: (tx, ids) => store.payOldRuns(tx, [ids.runId]).then((held) => held.length), answer: 1 },
  notePaid: { call: async (tx, ids) => [await store.notePaid(tx, ids.runId), await store.notePaid(tx, null)], answer: [undefined, undefined] },
  noteSummed: { call: async (tx, ids) => [await store.noteSummed(tx, ids.runId), await store.noteSummed(tx, null)], answer: [undefined, undefined] },
  noteCounted: { call: async (tx, ids) => [await store.noteCounted(tx, ids.runId), await store.noteCounted(tx, null)], answer: [undefined, undefined] },
  listRunTags: { call: (tx, ids) => store.listRunTags(tx, ids.runId), answer: [] },
  changeRunTags: { call: (tx, ids) => store.changeRunTags(tx, ids.runId, { add: ['new'], remove: ['tag-of-sales'], by: PERSON, at }), answer: 'refused' },
  cardsOf: { call: (tx) => store.cardsOf(tx, PERSON), answer: null },
  runColumnsOf: { call: (tx) => store.runColumnsOf(tx, PERSON), answer: {} },
  chooseRunColumns: { call: (tx) => store.chooseRunColumns(tx, { personId: PERSON, columns: { run: [{ id: 'name', width: 100 }] }, at }), answer: undefined },
  chooseCards: { call: (tx) => store.chooseCards(tx, { personId: PERSON, cards: ['runs'], at }), answer: undefined },
  listRunViews: { call: (tx) => store.listRunViews(tx, PERSON), answer: [] },
  getRunView: { call: (tx) => store.getRunView(tx, 'view-of-sales', PERSON), answer: null },
  // the same name and the same id as one of the other area: it is another view
  addRunView: { call: (tx) => store.addRunView(tx, VIEW), answer: 'added' },
  changeRunView: { call: (tx) => store.changeRunView(tx, VIEW.id, { ...VIEW, version: 1, name: 'mine' }), answer: 'changed' },
  deleteRunView: { call: (tx) => store.deleteRunView(tx, VIEW.id, 1), answer: false },
  // case-keys.ts
  getCaseKey: { call: (tx, ids) => store.getCaseKey(tx, ids.caseId), answer: null },
  setCaseKey: { call: (tx, ids) => store.setCaseKey(tx, ids.caseId, new Uint8Array(32)), answer: false },
  destroyCaseKey: { call: (tx, ids) => store.destroyCaseKey(tx, ids.caseId, at), answer: false },
  holdRun: { call: (tx, ids) => store.holdRun(tx, ids.runId), answer: null },
  holdNamedRun: { call: (tx, ids) => store.holdNamedRun(tx, ids.runId), answer: undefined },
  holdRunsBefore: { call: (tx, ids) => store.holdRunsBefore(tx, ids.runId), answer: undefined },
  settleRunState: { call: (tx, ids) => store.settleRunState(tx, ids.runId), answer: undefined },
  listOpenSteps: { call: (tx, ids) => store.listOpenSteps(tx, ids.runId), answer: [] },
  listOpenInnerRuns: { call: (tx, ids) => store.listOpenInnerRuns(tx, ids.runId), answer: [] },
  releaseOfRun: { call: (tx, ids) => store.releaseOfRun(tx, ids.runId), answer: null },
  releasesOfCase: { call: (tx, ids) => store.releasesOfCase(tx, ids.caseId), answer: [] },
  // event-waits.ts
  putEventWait: { call: (tx, ids) => store.putEventWait(tx, { runId: ids.runId, step: 'wait', event: 'paid', key: 'R-1', until: at, takes: null, at }), answer: 'refused' },
  listEventWaits: { call: (tx) => store.listEventWaits(tx, 'paid', ['R-1']), answer: [] },
  listEventWaitsOf: { call: (tx, ids) => store.listEventWaitsOf(tx, [ids.runId]), answer: [] },
  addHeardEvents: { call: (tx, ids) => store.addHeardEvents(tx, 'heard', [{ runId: ids.runId, step: 'wait' }], at), answer: 'refused' },
  listHeardEvents: { call: (tx) => store.listHeardEvents(tx, ['heard-of-sales']), answer: [] },
  dropHeardEvent: { call: (tx, ids) => store.dropHeardEvent(tx, { id: 'heard-of-sales', runId: ids.runId, step: 'wait' }), answer: undefined },
  addHours: { call: (tx, ids) => store.addHours(tx, { ...HOURS, attemptId: ids.attemptId }), answer: 'refused' },
  hoursTaken: {
    call: (tx) => store.hoursTaken(tx, { ...HOURS, mayRepeat: [], before: [], since: new Date(0), lookedAt: new Date(0), unseen: new Date(0), own: { runId: 'run', requestKey: 'key' }, known: [] }),
    answer: [],
  },
  lockHours: { call: (tx) => store.lockHours(tx, HOURS.prints), answer: undefined },
  deleteOldHours: { call: (tx) => store.deleteOldHours(tx, new Date('2030-01-01')), answer: undefined },
  deleteOldHeardEvents: { call: (tx) => store.deleteOldHeardEvents(tx, new Date('2030-01-01')), answer: 0 },
  deleteEventWaits: { call: (tx, ids) => store.deleteEventWaits(tx, ids.runId), answer: undefined },
  // agent-memory.ts
  holdMemories: { call: (tx) => store.holdMemories(tx, ['memory-1']), answer: undefined },
  holdMemory: { call: (tx) => store.holdMemory(tx, { package: 'refunds', agent: 'reader', field: 'customer', subjects: ['C-1'], tryCase: null }, null), answer: null },
  listMemoryEntries: { call: (tx) => store.listMemoryEntries(tx, 'memory-of-sales', at), answer: [] },
  listMemoryVersions: { call: (tx) => store.listMemoryVersions(tx, 'memory-of-sales'), answer: [] },
  findMemoryEntryOfCall: { call: (tx, ids) => store.findMemoryEntryOfCall(tx, ids.runId, 'remember/1'), answer: null },
  addMemoryEntry: { call: (tx) => store.addMemoryEntry(tx, 'memory-of-sales', { text: 'x', by: { person: 'p', reason: 'r' }, at, until: new Date('2030-01-01') }, { number: 1, version: 1 }), answer: 'refused' },
  getMemory: { call: (tx) => store.getMemory(tx, 'memory-of-sales'), answer: null },
  listMemories: { call: (tx) => store.listMemories(tx, at), answer: [] },
  listMemoryFields: { call: (tx) => store.listMemoryFields(tx), answer: [] },
  listAgentsWithMemory: { call: (tx) => store.listAgentsWithMemory(tx), answer: [] },
  deleteMemoryEntry: { call: (tx) => store.deleteMemoryEntry(tx, 'memory-of-sales', 1), answer: false },
  deleteMemory: { call: (tx) => store.deleteMemory(tx, 'memory-of-sales'), answer: { entries: 0, held: 0 } },
  moveMemory: { call: (tx) => store.moveMemory(tx, 'memory-of-sales', 'memory-of-sales', new Date('2026-01-01')), answer: null },
  deleteOldMemory: { call: (tx) => store.deleteOldMemory(tx, new Date('2031-01-01')), answer: 0 },
  // memory-search.ts
  addMemoryWords: { call: (tx) => store.addMemoryWords(tx, [{ ...UNREAD, version: 1, words: ['x'] }]), answer: undefined },
  takeMemoryWithoutWords: { call: (tx) => store.takeMemoryWithoutWords(tx, 10), answer: [] },
  takeMemoryWithoutVector: { call: (tx) => store.takeMemoryWithoutVector(tx, 'm', { most: 10, now: at, until: at }), answer: [] },
  addMemoryVectors: { call: (tx) => store.addMemoryVectors(tx, 'm', [{ ...WITHOUT_VECTOR, version: 1, vector: VECTOR }]), answer: undefined },
  letGoMemory: { call: (tx) => store.letGoMemory(tx, [WITHOUT_VECTOR]), answer: undefined },
  vectorsOfMemory: { call: (tx) => store.vectorsOfMemory(tx, READ.memory, 'm'), answer: [] },
  countMemoryRead: { call: (tx) => store.countMemoryRead(tx, 'm', EVERY_AGENT, at), answer: { entries: 0, read: 0 } },
  nearestMemory: { call: (tx) => (HAS_VECTOR ? Promise.all([10, 100_000].map((entries) => store.nearestMemory(tx, { ...EVERY_AGENT, model: 'm', vector: VECTOR, most: 10, entries, now: at }))) : Promise.resolve([[], []])), answer: [[], []] },
  readMemoryVectors: { call: (tx) => store.readMemoryVectors(tx, { ...EVERY_AGENT, model: 'm', after: null, most: 10, now: at }), answer: [] },
  memoryWithWords: { call: (tx) => store.memoryWithWords(tx, { ...EVERY_AGENT, asked: ["'paper'"], most: 10, now: at }), answer: [] },
  readMemoryEntries: { call: (tx) => store.readMemoryEntries(tx, [READ], at), answer: [] },
  // memory-calls.ts
  noteMemoryCalls: { call: (tx, ids) => store.noteMemoryCalls(tx, [{ ...READ_ONCE, run: { id: ids.runId, requestKey: 'look' } }], at), answer: undefined },
  noteMemoryDeletion: { call: (tx) => store.noteMemoryDeletion(tx, { id: 'deletion-of-sales', what: 'subject', person: 'p', at }), answer: undefined },
  countMemoryCalls: { call: (tx) => store.countMemoryCalls(tx, [new Date(0)]), answer: [] },
  listMemoryCalls: { call: (tx) => store.listMemoryCalls(tx, {}, { since: new Date(0), after: null, limit: 10 }), answer: [] },
  readEntriesOfCalls: { call: (tx) => store.readEntriesOfCalls(tx, [[READ.memory, READ.number, 1]], at), answer: [] },
  deleteOldMemoryCalls: { call: (tx) => store.deleteOldMemoryCalls(tx, new Date('2031-01-01')), answer: undefined },
  forgetRunsOfCalls: { call: (tx, ids) => store.forgetRunsOfCalls(tx, [ids.runId]), answer: undefined },
  noteKindsGiven: { call: (tx) => store.noteKindsGiven(tx, { job: 1, package: 'refunds', agent: 'reader', entries: [{ ...READ, version: 1 }] }, at), answer: undefined },
  // memory-kinds.ts
  getKindJob: { call: (tx) => store.getKindJob(tx), answer: null },
  beginKindJob: { call: async (tx) => (await store.beginKindJob(tx, { entries: 1, mostUsd: 1, by: 'p', at }))?.number, answer: 1 },
  resumeKindJob: { call: (tx) => store.resumeKindJob(tx, 5), answer: null },
  stopKindJob: { call: (tx) => store.stopKindJob(tx, at), answer: null },
  takeKindJob: { call: (tx) => store.takeKindJob(tx, 'mine', { now: new Date('2031-01-01'), until: new Date('2031-01-02') }), answer: null },
  holdKindJob: { call: (tx) => store.holdKindJob(tx, SORTING, SORTER, new Date('2031-01-01')), answer: false },
  letGoKindJob: { call: (tx) => store.letGoKindJob(tx, SORTER), answer: undefined },
  noteKindJob: { call: (tx) => store.noteKindJob(tx, SORTING, SORTER, { step: 'ask' }), answer: false },
  restKindJob: { call: (tx) => store.restKindJob(tx, SORTING, SORTER, new Date('2031-01-01')), answer: false },
  pauseKindJob: { call: (tx) => store.pauseKindJob(tx, SORTING, SORTER, 'away'), answer: false },
  endKindJob: { call: (tx) => store.endKindJob(tx, SORTING, SORTER, at), answer: null },
  holdKindMoney: { call: (tx) => store.holdKindMoney(tx, SORTING, SORTER, '0.01'), answer: false },
  settleKindMoney: { call: (tx) => store.settleKindMoney(tx, SORTING, { held: '0', spent: '0.01', calls: 1, inputTokens: 1, outputTokens: 1 }), answer: undefined },
  countWithoutKind: { call: (tx) => store.countWithoutKind(tx, at), answer: 0 },
  lettersWithoutKind: { call: (tx) => store.lettersWithoutKind(tx, at), answer: 0 },
  listWithoutKind: { call: (tx) => store.listWithoutKind(tx, { most: 10, now: at }), answer: [] },
  giveKinds: { call: (tx) => store.giveKinds(tx, [{ ...READ, version: 1, kind: 'date', by: 'model' }]), answer: [] },
  // memory-health.ts
  getMemoryLook: { call: (tx) => store.getMemoryLook(tx), answer: null },
  planMemoryLook: { call: (tx) => store.planMemoryLook(tx, { nextAt: at, saidBy: '03:00 UTC' }), answer: undefined },
  askForMemoryLook: { call: (tx) => store.askForMemoryLook(tx, { now: at, saidBy: '02:00 UTC' }), answer: true },
  takeMemoryLook: { call: (tx) => store.takeMemoryLook(tx, 'mine', { now: new Date('2031-01-01'), until: new Date('2031-01-02'), nextAt: new Date('2031-01-03') }), answer: null },
  holdMemoryLook: { call: (tx) => store.holdMemoryLook(tx, NIGHT, LOOKING, new Date('2031-01-01')), answer: false },
  noteMemoryLook: { call: (tx) => store.noteMemoryLook(tx, NIGHT, LOOKING, { step: 'ask' }), answer: false },
  letGoMemoryLook: { call: (tx) => store.letGoMemoryLook(tx, LOOKING), answer: undefined },
  restMemoryLook: { call: (tx) => store.restMemoryLook(tx, NIGHT, LOOKING, new Date('2031-01-01')), answer: false },
  endMemoryLook: { call: (tx) => store.endMemoryLook(tx, NIGHT, LOOKING, null, at), answer: false },
  holdLookMoney: { call: (tx) => store.holdLookMoney(tx, NIGHT, LOOKING, '0.01', 1), answer: false },
  settleLookMoney: { call: (tx) => store.settleLookMoney(tx, NIGHT, { held: '0', spent: '0.01', calls: 1, inputTokens: 1, outputTokens: 1 }), answer: undefined },
  compareAllMemory: { call: (tx) => store.compareAllMemory(tx), answer: undefined },
  listMemoriesToCompare: { call: (tx) => store.listMemoriesToCompare(tx, { after: null, most: 10, now: at }), answer: [] },
  listMemoriesOfAll: { call: (tx) => store.listMemoriesOfAll(tx, ['customer', '@customer', '']), answer: [] },
  readEntriesToCompare: { call: (tx) => store.readEntriesToCompare(tx, [READ.memory], 'm', at), answer: [] },
  noteMemoryCompared: { call: (tx) => store.noteMemoryCompared(tx, [{ ...READ, version: 1 }], at), answer: undefined },
  putMemoryPairs: { call: (tx) => store.putMemoryPairs(tx, 2, [{ ...PAIR_TO_ASK, state: 'open' }], () => 'pair-of-finance', at), answer: undefined },
  listPairsToAsk: { call: (tx) => store.listPairsToAsk(tx, { look: 5, most: 10, now: at }), answer: [] },
  answerPairs: { call: (tx) => store.answerPairs(tx, 5, [{ id: FOUND_PAIR, what: 'against' }], at), answer: undefined },
  countPairsToAsk: { call: (tx) => store.countPairsToAsk(tx, at), answer: 0 },
  countNotRead: { call: (tx) => store.countNotRead(tx, 'another-model', at), answer: 0 },
  putMemorySingles: { call: (tx) => store.putMemorySingles(tx, 5, { what: 'left', memories: [READ.memory] }, at), answer: undefined },
  dropMemoryFindings: { call: (tx) => store.dropMemoryFindings(tx, 5, ['old', 'no_source', 'left'], at), answer: undefined },
  hasHiddenOwners: { call: (tx) => store.hasHiddenOwners(tx), answer: false },
  // people belong to the installation: it says which of them have left, and nothing about an area
  listPeopleWhoLeft: { call: (tx) => store.listPeopleWhoLeft(tx, { after: null, most: 10 }), answer: [{ id: 'outside', email: null, groups: [] }] },
  countMemoryFindings: { call: (tx) => store.countMemoryFindings(tx, { now: at }), answer: { same: 0, against: 0, old: 0, no_source: 0, left: 0 } },
  listMemoryFindings: { call: (tx) => store.listMemoryFindings(tx, { what: 'old', limit: 10, now: at }), answer: [] },
  getMemoryFinding: { call: (tx) => store.getMemoryFinding(tx, FOUND_OLD, { now: at }), answer: null },
  keepMemoryFinding: { call: (tx) => store.keepMemoryFinding(tx, FOUND_OLD, { person: 'p', at }), answer: undefined },
  joinMemoryEntry: { call: (tx) => store.joinMemoryEntry(tx, READ, WITHOUT_VECTOR), answer: undefined },
  // memory-proposals.ts
  readMemoryProposals: { call: (tx) => store.readMemoryProposals(tx, 'memory-of-sales', at), answer: { waiting: [], refused: new Set() } },
  memoryProposalsOf: { call: (tx, ids) => store.memoryProposalsOf(tx, ids.runId, ['propose/1']), answer: new Map() },
  addMemoryProposal: { call: (tx, ids) => store.addMemoryProposal(tx, 'memory-of-sales', { ...PROPOSAL, id: 'proposal-of-finance', runId: ids.runId }), answer: undefined },
  listMemoryProposals: { call: (tx) => store.listMemoryProposals(tx, { ...EVERY_AGENT, memories: null }, { now: at, limit: 10 }), answer: [] },
  countMemoryProposals: { call: (tx) => store.countMemoryProposals(tx, { ...EVERY_AGENT, memories: ['memory-of-sales'] }, at), answer: 0 },
  listProposingAgents: { call: (tx) => store.listProposingAgents(tx, at), answer: [] },
  getMemoryProposal: { call: (tx) => store.getMemoryProposal(tx, PROPOSAL.id), answer: null },
  decideMemoryProposal: { call: (tx) => store.decideMemoryProposal(tx, PROPOSAL.id, { decision: 'refused', person: 'p', at }), answer: undefined },
  deleteMemoryProposals: { call: (tx) => store.deleteMemoryProposals(tx, ['memory-of-sales']), answer: 0 },
  // program-memory.ts
  lockSources: { call: (tx) => store.lockSources(tx, ['CRM']), answer: undefined },
  readSent: { call: (tx) => store.readSent(tx, [SENT.digest]), answer: new Map() },
  readVersions: { call: (tx) => store.readVersions(tx, [{ memory: ASKED_BY_PROGRAM.memory, number: 1, version: 1 }]), answer: [] },
  holdProgramMemories: { call: (tx) => store.holdProgramMemories(tx, [CUSTOMER], () => 'program-memory-of-finance', at), answer: [{ id: 'program-memory-of-finance', field: '@customer', subject: 'C-1', entries: 0, waiting: 0 }] },
  addProgramEntries: { call: (tx) => store.addProgramEntries(tx, [{ ...FROM_PROGRAM, memory: ASKED_BY_PROGRAM.memory, after: { number: 1, version: 1 } }]), answer: 'refused' },
  noteSent: { call: (tx) => store.noteSent(tx, [{ ...SENT, memory: ASKED_BY_PROGRAM.memory, number: 1, until: at }]), answer: undefined },
  forgetSent: { call: (tx) => store.forgetSent(tx, [SENT.digest, 'gone-digest-of-sales']), answer: undefined },
  sentAs: { call: (tx) => store.sentAs(tx, { memory: ASKED_BY_PROGRAM.memory, number: 1 }), answer: null },
  sentKeys: { call: (tx) => store.sentKeys(tx, [{ memory: ASKED_BY_PROGRAM.memory, number: 1 }]), answer: new Map() },
  findProgramMemories: { call: (tx) => store.findProgramMemories(tx, [CUSTOMER]), answer: [] },
  sameHiddenOwner: { call: (tx) => store.sameHiddenOwner(tx, { id: ASKED_BY_PROGRAM.memory, field: '@customer', subject: 'C-1' }), answer: [] },
  readProgramProposals: { call: (tx) => store.readProgramProposals(tx, [ASKED_BY_PROGRAM.digest], at), answer: [] },
  addProgramProposals: { call: (tx) => store.addProgramProposals(tx, [{ ...ASKED_BY_PROGRAM, id: 'asked-by-program-of-finance' }]), answer: 'refused' },
  listMemoryEntriesFor: { call: (tx) => store.listMemoryEntriesFor(tx, { memories: [ASKED_BY_PROGRAM.memory], limit: 10 }, at), answer: [] },
  listMemorySources: { call: (tx) => store.listMemorySources(tx), answer: [] },
  countMemoryKinds: { call: (tx) => store.countMemoryKinds(tx, {}, at), answer: [] },
  setMemoryEntry: { call: (tx) => store.setMemoryEntry(tx, { memory: 'memory-of-sales', number: 1 }, { kind: 'date', importance: 'low', fades: 'month' }), answer: undefined },
  getObjection: { call: (tx) => store.getObjection(tx, PERSON), answer: null },
  putObjection: { call: (tx) => store.putObjection(tx, 'person-of-finance', [{ field: '@person', subject: 'x', anyCase: true }], at), answer: 1 },
  endObjection: { call: (tx) => store.endObjection(tx, PERSON), answer: false },
  objectedAmong: { call: (tx) => store.objectedAmong(tx, [CUSTOMER]), answer: new Set() },
  // talks-outside.ts
  beginTalksOutside: { call: (tx) => store.beginTalksOutside(tx, 'mem0', at), answer: undefined },
  leaveTalksOutside: { call: (tx) => store.leaveTalksOutside(tx, 'mem0'), answer: undefined },
  fillTalksOutside: { call: (tx) => store.fillTalksOutside(tx, SERVICE, 10), answer: 0 },
  takeTalkOutside: { call: (tx) => store.takeTalkOutside(tx, SERVICE, 'waits', { holder: 'mine', now: new Date('2031-01-01'), until: new Date('2031-01-02') }), answer: null },
  noteTalkOutside: { call: (tx) => store.noteTalkOutside(tx, SERVICE, { ...COPY, news: 1 }, 'p', { isThere: true }), answer: false },
  renewTalkOutside: { call: (tx) => store.renewTalkOutside(tx, SERVICE, { ...COPY, personId: PERSON }, 'p', { isGone: true }), answer: undefined },
  dropTalkOutside: { call: (tx) => store.dropTalkOutside(tx, SERVICE, COPY, 'p'), answer: false },
  endTalksOutside: { call: (tx) => store.endTalksOutside(tx, SERVICE), answer: false },
  hasTalksOutside: { call: (tx) => store.hasTalksOutside(tx, SERVICE), answer: false },
  clearTalksOutside: { call: (tx) => store.clearTalksOutside(tx, SERVICE), answer: 0 },
  lostTalksOutside: { call: (tx) => store.lostTalksOutside(tx, SERVICE, [{ conversation: TALK.id, part: 1 }]), answer: { lost: [0], isLater: false } },
  noteNoLostTalks: { call: (tx) => store.noteNoLostTalks(tx, SERVICE), answer: undefined },
  countTalksOutside: { call: (tx) => store.countTalksOutside(tx, SERVICE), answer: { there: 0, waits: 0, goes: 0 } },
  countKeptTalksOutside: { call: (tx) => store.countKeptTalksOutside(tx, SERVICE, 0), answer: 0 },
  noteTalksAway: { call: (tx) => store.noteTalksAway(tx, SERVICE, { since: at, why: 'It answers 503.' }), answer: false },
  getTalkToCarry: { call: (tx) => store.getTalkToCarry(tx, TALK.id, { said: [], answers: [] }), answer: null },
  findTalkOutside: { call: (tx) => store.findTalkOutside(tx, TALK.id), answer: null },
  noteTalkLookedAt: { call: (tx) => store.noteTalkLookedAt(tx, { ...COPY, service: SERVICE }, at), answer: undefined },
  listHeardNames: { call: (tx) => store.listHeardNames(tx, TALK.id), answer: new Set() },
  addHeard: { call: (tx) => store.addHeard(tx, TALK.id, [{ id: 'mine', at, body: new Uint8Array([1]) }]), answer: 0 },
  listHeard: { call: (tx) => store.listHeard(tx, TALK.id), answer: [] },
  takeHeard: { call: (tx) => store.takeHeard(tx, TALK.id, ['heard-of-sales'], 2), answer: false },
  // memory-service.ts
  getMemoryService: { call: (tx) => store.getMemoryService(tx), answer: null },
  getMemoryServices: { call: (tx) => store.getMemoryServices(tx), answer: [] },
  replacedMemoryService: { call: (tx) => store.replacedMemoryService(tx, 'mem0'), answer: null },
  // before the next one, which gives this area a service of this kind too
  noteMemoryServiceTried: { call: (tx) => store.noteMemoryServiceTried(tx, 'mem0', { at, problem: null, message: null, lines: null, slowestMs: 1, foundAfterMs: null }), answer: false },
  beginMemoryService: { call: (tx) => store.beginMemoryService(tx, { id: 'service-of-finance', kind: 'mem0', setting: 1, space: 'finance', at }), answer: undefined },
  setMemoryService: { call: (tx) => store.setMemoryService(tx, 'mem0', 2), answer: undefined },
  isAboutOutside: { call: (tx) => store.isAboutOutside(tx, SERVICE, 'customer:C-1'), answer: false },
  listLeftOutside: { call: (tx) => store.listLeftOutside(tx, SERVICE, { after: null, limit: 10 }), answer: [] },
  leaveMemoryService: { call: (tx) => store.leaveMemoryService(tx, 'mem0', at), answer: undefined },
  fillMemoryOutside: { call: (tx) => store.fillMemoryOutside(tx, SERVICE, { now: at, most: 10 }), answer: 0 },
  isMemoryMoved: { call: (tx) => store.isMemoryMoved(tx, SERVICE), answer: false },
  useMemoryService: { call: (tx) => store.useMemoryService(tx, SERVICE, at), answer: null },
  endMemoryService: { call: (tx) => store.endMemoryService(tx, SERVICE, { at, deleted: 1, givenUp: null }), answer: false },
  noteMemoryServiceAway: { call: (tx) => store.noteMemoryServiceAway(tx, SERVICE, { since: at, why: 'It answers 503.' }), answer: false },
  // null: also what comes from a case without a class
  takeMemoryBack: { call: (tx) => store.takeMemoryBack(tx, [null]), answer: 0 },
  takeMemoryToCarry: { call: (tx) => store.takeMemoryToCarry(tx, SERVICE, { holder: 'p', until: at, now: at, most: 10 }), answer: [] },
  takeMemoryToDelete: { call: (tx) => store.takeMemoryToDelete(tx, SERVICE, { holder: 'p', until: at, now: at }), answer: null },
  livingOutside: { call: (tx) => store.livingOutside(tx, SERVICE, [CARRIED]), answer: [] },
  noteCarried: { call: (tx) => store.noteCarried(tx, SERVICE, CARRIED, 'p', { state: 'there', of: 1 }), answer: false },
  isMemoryOnItsWay: { call: (tx) => store.isMemoryOnItsWay(tx, SERVICE, { now: at, lostSince: new Date(0) }), answer: false },
  dropMemoryOutside: { call: (tx) => store.dropMemoryOutside(tx, SERVICE, 'p', [CARRIED]), answer: 0 },
  clearMemoryOutside: { call: (tx) => store.clearMemoryOutside(tx, SERVICE, 10), answer: 0 },
  knownMemoryOutside: { call: (tx) => store.knownMemoryOutside(tx, SERVICE), answer: null },
  newestOutside: { call: (tx) => store.newestOutside(tx, SERVICE, new Date(0)), answer: [] },
  countMemoryOutside: { call: (tx) => store.countMemoryOutside(tx, SERVICE), answer: { waits: 0, there: 0, doubt: 0, stays: 0, differs: 0, missing: 0, goes: 0 } },
  countLeftOutside: { call: (tx) => store.countLeftOutside(tx, SERVICE), answer: 0 },
  outsideOfMemory: { call: (tx) => store.outsideOfMemory(tx, SERVICE, 'memory-of-sales'), answer: [] },
  memoryByOutside: { call: (tx) => store.memoryByOutside(tx, SERVICE, ['there-of-sales'], { now: at }), answer: [] },
  aboutOfMemory: { call: (tx) => store.aboutOfMemory(tx, 'memory-of-sales'), answer: null },
  doubtMemoryOutside: { call: (tx) => store.doubtMemoryOutside(tx, SERVICE, 'memory-of-sales', [1]), answer: undefined },
  doubtUnseenMemory: { call: (tx) => store.doubtUnseenMemory(tx, SERVICE, { before: new Date('2031-01-01'), most: 10 }), answer: 0 },
  endMemoryOutside: { call: (tx) => store.endMemoryOutside(tx, new Date('2031-01-01')), answer: undefined },
  listMemoryDifferences: { call: (tx) => store.listMemoryDifferences(tx, SERVICE, { limit: 10 }), answer: [] },
  sendMemoryAgain: { call: (tx) => store.sendMemoryAgain(tx, SERVICE, [CARRIED]), answer: [] },
  countKeptOutside: { call: (tx) => store.countKeptOutside(tx, SERVICE, 0), answer: 0 },
  countOpenMemory: { call: (tx) => store.countOpenMemory(tx, at), answer: 0 },
  // memory-seen.ts
  noteMemoryUse: { call: (tx) => store.noteMemoryUse(tx, 'memory-of-sales', [1], at), answer: undefined },
  countMemory: { call: (tx) => store.countMemory(tx, { times: [], idleSince: new Date('2031-01-01'), now: at }), answer: { months: [], idle: 0 } },
  listIdleMemory: { call: (tx) => store.listIdleMemory(tx, { before: new Date('2031-01-01'), now: at, limit: 10 }), answer: [] },
  listMemoriesAbout: { call: (tx) => store.listMemoriesAbout(tx, [{ field: 'customer', subject: 'C-1', anyCase: true }]), answer: [] },
  listEntriesOf: { call: (tx) => store.listEntriesOf(tx, ['memory-of-sales'], { now: at, limit: 10 }), answer: [] },
  countEntriesOf: { call: (tx) => store.countEntriesOf(tx, ['memory-of-sales'], at), answer: [] },
  listOlderVersions: { call: (tx) => store.listOlderVersions(tx, [{ memory: 'memory-of-sales', number: 1 }]), answer: [] },
  putLegalHold: { call: (tx) => store.putLegalHold(tx, { id: 'hold-of-finance', kind: 'memory', target: 'memory-of-sales', reason: 'x', person: 'p', at }), answer: true },
  getLegalHold: { call: (tx) => store.getLegalHold(tx, { kind: 'memory', target: 'memory-of-sales' }), answer: null },
  endLegalHold: { call: (tx) => store.endLegalHold(tx, 'hold-of-sales', { person: 'p', reason: 'r', at }), answer: false },
  listHeldMemory: { call: (tx) => store.listHeldMemory(tx, 'memory-of-sales'), answer: [] },
  beginMemoryDeletion: { call: (tx) => store.beginMemoryDeletion(tx, { memories: ['memory-of-sales'] }, { id: 'deletion-of-finance', what: 'subject', person: 'p', reason: 'r', at }, at), answer: 0 },
  listOpenMemoryDeletions: { call: (tx) => store.listOpenMemoryDeletions(tx), answer: [] },
  deleteSomeMemory: { call: (tx) => store.deleteSomeMemory(tx, 'deletion-of-sales', { most: 10, now: at }), answer: 0 },
  deleteOldMemoryDeletions: { call: (tx) => store.deleteOldMemoryDeletions(tx, new Date('2031-01-01')), answer: undefined },
  forgetMemoryOf: { call: (tx, ids) => store.forgetMemoryOf(tx, ids.caseId, [ids.runId]), answer: undefined },
  // kept-values.ts
  holdKept: { call: (tx) => store.holdKept(tx, KEPT, null), answer: null },
  findKept: { call: (tx) => store.findKept(tx, KEPT, [KEPT]), answer: [] },
  countKeptKeys: { call: (tx) => store.countKeptKeys(tx, KEPT, 10), answer: 0 },
  findKeptChangeOf: { call: (tx, ids) => store.findKeptChangeOf(tx, [ids.runId], 'keep/1'), answer: null },
  changeKept: { call: (tx) => store.changeKept(tx, { id: 'last-of-sales', version: 1 }, { ...KEPT_CHANGE, by: CORRECTED }), answer: 'refused' },
  findKeptEntry: { call: (tx) => store.findKeptEntry(tx, 'seen-of-sales', ['a']), answer: null },
  putKeptEntry: { call: (tx) => store.putKeptEntry(tx, 'seen-of-sales', 'b', { at, until: new Date('2030-01-01'), runId: null, requestKey: null }), answer: 'refused' },
  dropKeptEntry: { call: (tx) => store.dropKeptEntry(tx, { id: 'seen-of-sales', version: 1 }, 'a', CORRECTED, at), answer: 'refused' },
  dropOldKeptEntries: { call: (tx) => store.dropOldKeptEntries(tx, 'seen-of-sales', new Date('2031-01-01')), answer: 0 },
  listKept: { call: (tx) => store.listKept(tx, at), answer: [] },
  listKeptNames: { call: (tx) => store.listKeptNames(tx, at), answer: [] },
  getKept: { call: (tx) => store.getKept(tx, 'last-of-sales'), answer: null },
  listKeptChangesOfRun: { call: (tx, ids) => store.listKeptChangesOfRun(tx, ids.runId), answer: [] },
  listKeptChanges: { call: (tx) => store.listKeptChanges(tx, 'last-of-sales'), answer: [] },
  listKeptOfRuns: { call: (tx) => store.listKeptOfRuns(tx), answer: [] },
  listKeptOfTry: { call: (tx, ids) => store.listKeptOfTry(tx, ids.caseId), answer: [] },
  copyKeptEntries: { call: (tx, { runId }) => store.copyKeptEntries(tx, { from: 'seen-of-sales', to: 'seen-of-sales', without: [], by: { runId, requestKey: 'copy' } }), answer: undefined },
  deleteKept: { call: (tx) => store.deleteKept(tx, 'last-of-sales'), answer: undefined },
  deleteOldKept: { call: (tx) => store.deleteOldKept(tx, new Date('2031-01-01')), answer: 0 },
  restsOnPerson: { call: (tx, ids) => store.restsOnPerson(tx, ids, ['get-invoice'], ['seen']), answer: false },
  // events.ts
  holdRunRecord: { call: (tx, ids) => store.holdRunRecord(tx, ids.runId), answer: false },
  appendRunEvent: { call: (tx, ids) => store.appendRunEvent(tx, ids.runId, 'another', () => NEW_EVENT), answer: null },
  getRunEvent: { call: (tx, ids) => store.getRunEvent(tx, ids.runId, 'read'), answer: null },
  listRunEvents: { call: (tx, ids) => store.listRunEvents(tx, ids.runId), answer: [] },
  placesOfReceipts: { call: (tx, ids) => store.placesOfReceipts(tx, ids.runId, ['RECEIPT']), answer: [] },
  failedRequests: { call: (tx, ids) => store.failedRequests(tx, [ids.runId]), answer: new Map() },
  readRequests: { call: (tx, ids) => store.readRequests(tx, ids.runId), answer: new Set() },
  askedAfter: { call: (tx, ids) => store.askedAfter(tx, ids.runId, ['seen']), answer: { first: null, questions: new Set(), requests: new Set() } },
  restingOn: { call: (tx, ids) => store.restingOn(tx, ids.runId, { own: ['seen'], reads: ['seen'], person: 'mia' }), answer: { steps: new Set(), before: null, foreign: null, requests: new Set() } },
  placesOfQueries: { call: (tx, ids) => store.placesOfQueries(tx, { runId: ids.runId, requestKey: 'read/1' }), answer: [] },
  listDeedsOfWork: { call: (tx, ids) => store.listDeedsOfWork(tx, ids.runId), answer: [] },
  listDeedsOfTalk: { call: (tx) => store.listDeedsOfTalk(tx, 'talk-of-sales', 99), answer: [] },
  placesOfSentences: { call: (tx, ids) => store.placesOfSentences(tx, ids.runId), answer: [] },
  rulesWithout: { call: (tx, ids) => store.rulesWithout(tx, ids.runId, []), answer: new Set() },
  listAttemptsOfOtherRuns: { call: (tx) => store.listAttemptsOfOtherRuns(tx, 'another', ['attempt']), answer: [] },
  hasNewerColumns: { call: (tx, ids) => store.hasNewerColumns(tx, ids.runId, 1), answer: null },
  placesOfLooks: { call: (tx, ids) => store.placesOfLooks(tx, ids.runId, 'attempt'), answer: [] },
  listApprovalWords: { call: (tx, ids) => store.listApprovalWords(tx, ids.runId, ['approval']), answer: [] },
  isRunDeleted: { call: (tx, ids) => store.isRunDeleted(tx, ids.goneId), answer: false },
  isRunMarked: { call: (tx, ids) => store.isRunMarked(tx, ids.runId), answer: false },
  // the record of an area begins with its own number 1
  appendAreaEvent: { call: (tx) => store.appendAreaEvent(tx, () => ({ at, type: 'stop.set', v: 1, actor: { kind: 'system' }, details: {}, digest: 'b'.repeat(64) })).then((e) => [e?.number, e?.previousDigest]), answer: [1, null] },
  followAreaEvents: { call: (tx) => store.followAreaEvents(tx, { after: 0 }), answer: [] },
  listHelpLooks: { call: (tx) => store.listHelpLooks(tx, 'door_1'), answer: [] },
  listAreaEvents: { call: (tx) => store.listAreaEvents(tx), answer: [] },
  listConnectionEvents: { call: (tx) => store.listConnectionEvents(tx, LOOK.connection), answer: [] },
  listSecretEvents: { call: (tx) => store.listSecretEvents(tx, 'shop-key', { limit: 10 }), answer: [] },
  listUnsentEvents: { call: (tx) => store.listUnsentEvents(tx, 'record', 1000).then((all) => all.filter(({ about }) => about.kind === 'run')), answer: [] },
  // the notes of `sales` stay, which the test looks at afterwards
  deleteUnsentEvents: { call: (tx) => store.deleteUnsentEvents(tx, 'record', ['1', '2']), answer: 0 },
  listEventsOfFamily: { call: (tx, ids) => store.listEventsOfFamily(tx, ids.runId, ['run.started']), answer: { events: [], firstRunIds: [] } },
  listPlanTalk: { call: (tx, ids) => store.listPlanTalk(tx, ids.runId, { step: 'offer', after: 0 }), answer: { numbers: [], last: 0 } },
  getPlanPlace: { call: (tx, ids) => store.getPlanPlace(tx, ids.runId, 'offer'), answer: { isMade: false, isEnded: false } },
  getWorkerPlace: { call: (tx, ids) => store.getWorkerPlace(tx, ids.runId, 'offer/workers/1'), answer: { hasBegun: false, isOver: false, isStopped: false } },
  isOfStoppedWorker: { call: (tx, ids) => store.isOfStoppedWorker(tx, ids.runId, 'offer/workers/1/reserve'), answer: false },
  listRunEventsOf: { call: (tx, ids) => store.listRunEventsOf(tx, ids.runId, [1, 2, 3]), answer: [] },
  listRunEventsWithin: { call: async (tx, ids) => [await store.listRunEventsWithin(tx, ids.runId, { after: 0, limit: 10, bytes: 1_000_000 }), await store.listRunEventsWithin(tx, ids.runId, { before: 1000, limit: 10, bytes: 1_000_000 })], answer: [{ rows: [], isCut: false }, { rows: [], isCut: false }] },
  listRunEventsBefore: { call: (tx, ids) => store.listRunEventsBefore(tx, ids.runId, 1000), answer: [] },
  readSpanCounts: { call: (tx, ids) => store.readSpanCounts(tx, [ids.caseId]).then((counts) => counts.size), answer: 0 },
  addSpanCounts: { call: (tx, ids) => store.addSpanCounts(tx, new Map([[ids.caseId, 5]])), answer: undefined },
  // metrics.ts
  addEventCounts: { call: (tx) => store.addEventCounts(tx, [COUNT]), answer: undefined },
  listEventCounts: { call: (tx) => store.listEventCounts(tx), answer: [] },
  readAreaStanding: {
    call: (tx) => store.readAreaStanding(tx, new Date('2030-01-01')),
    answer: { runs: {}, approvals: { waiting: 0, oldest: null }, questions: { waiting: 0, oldest: null }, unknownActions: { open: 0, oldest: null }, troubles: {}, scheduleLate: null, sinceWatch: null },
  },
  // connections.ts
  putConnection: { call: (tx) => store.putConnection(tx, { name: 'service-desk', kind: 'mcp', settings: {}, by: 'p', at }), answer: undefined },
  getConnection: { call: (tx) => store.getConnection(tx, 'service-desk'), answer: null },
  listConnections: { call: (tx) => store.listConnections(tx), answer: [] },
  listConnectionRows: { call: (tx) => store.listConnectionRows(tx), answer: [] },
  pauseConnection: { call: (tx) => store.pauseConnection(tx, 'service-desk', at), answer: false },
  deleteConnection: { call: (tx) => store.deleteConnection(tx, 'service-desk'), answer: false },
  putSecret: { call: (tx) => store.putSecret(tx, { name: 'desk-key', source: 'environment', reference: 'DESK_KEY', by: 'p', at }), answer: 1 },
  getSecret: { call: (tx) => store.getSecret(tx, 'desk-key'), answer: null },
  getSecretRow: { call: (tx) => store.getSecretRow(tx, 'desk-key'), answer: null },
  listSecrets: { call: (tx) => store.listSecrets(tx), answer: [] },
  deleteStoredSecret: { call: (tx) => store.deleteStoredSecret(tx, 'free-key'), answer: false },
  deleteSecret: { call: (tx) => store.deleteSecret(tx, 'free-key'), answer: false },
  setSecretEnds: { call: (tx) => store.setSecretEnds(tx, 'desk-key', { endsAt: at, oldUntil: null }), answer: false },
  deleteOldSecrets: { call: (tx) => store.deleteOldSecrets(tx, { until: at }), answer: [] },
  hasOldSecrets: { call: (tx) => store.hasOldSecrets(tx, new Date('2030-01-01')), answer: false },
  // named-secrets.ts: `shop-key` is of `sales`, with a value, the one before and a new one
  noteSecretUse: { call: (tx) => store.noteSecretUse(tx, 'shop-key', new Date('2030-01-01')), answer: undefined },
  listNamedSecrets: { call: (tx) => store.listNamedSecrets(tx), answer: new Map() },
  listKeptKeys: { call: (tx) => store.listKeptKeys(tx, 'shop-key'), answer: [] },
  setHomeOfSecret: { call: (tx) => store.setHomeOfSecret(tx, 'shop-key', 'elsewhere'), answer: undefined },
  setNextOfSecret: { call: (tx) => store.setNextOfSecret(tx, 'shop-key', { keepHours: 1, looks: { of: 'other' } }), answer: undefined },
  putOldOfNamed: { call: (tx) => store.putOldOfNamed(tx, 'shop-key', { ciphertext: new Uint8Array([9]), keyId: 'other', until: new Date('2030-01-01') }), answer: undefined },
  deleteNamedSecret: { call: (tx) => store.deleteNamedSecret(tx, 'shop-key'), answer: undefined },
  // observations.ts
  addObservation: {
    call: (tx, ids) => store.addObservation(tx, { id: 'new', runId: ids.runId, tool: { kind: 'read', id: 'get-invoice' }, input: {}, forPerson: null, at, version: null, digest: 'd', kept: { digest: 'd', size: 1, keyId: null, until: at } }),
    answer: 'refused',
  },
  getObservations: { call: (tx, ids) => store.getObservations(tx, ids.runId, ['seen']), answer: [] },
  listKeptObservations: { call: (tx) => store.listKeptObservations(tx, ['seen']), answer: [] },
  runsThatRead: { call: (tx, ids) => store.runsThatRead(tx, ids.runId, ['seen']), answer: [] },
  ownChanges: { call: (tx, ids) => store.ownChanges(tx, ids.runId), answer: [] },
  readForOthers: { call: (tx, ids) => store.readForOthers(tx, [ids.runId], null), answer: new Map() },
  listObservations: { call: (tx, ids) => store.listObservations(tx, ids.runId), answer: [] },
  markDecided: { call: (tx, ids) => store.markDecided(tx, ids.runId, ['seen'], 'decide'), answer: undefined },
  passOn: { call: (tx, ids) => store.passOn(tx, ids.runId, ['seen'], '~write'), answer: [] },
  overdueObservations: { call: (tx) => store.overdueObservations(tx, new Date('2030-01-01')), answer: [] },
  forgetObservation: { call: (tx) => store.forgetObservation(tx, 'seen', at), answer: false },
  // hidden-values.ts: the same case is another one in another area, with letters and numbers of its own
  hideValues: { call: (tx) => store.hideValues(tx, { caseId: 'case-of-sales', tag: 'bbbbb', values: [{ kind: 'card', digests: ['digest'], ciphertext: new Uint8Array([9]), keyId: 'k1' }], at }), answer: { tag: 'bbbbb', values: [{ kind: 'card', number: 1 }] } },
  getHiddenValues: { call: (tx) => store.getHiddenValues(tx, 'case-of-sales', [{ kind: 'card', number: 1 }]), answer: [] },
  // by how much the days of a case are moved: neither read nor given to a case of another area (GRD-7)
  getCaseMove: { call: (tx) => store.getCaseMove(tx, 'case-of-sales', { digest: 'moved', ...OTHER, at }), answer: null },
  listDaysOfCase: { call: (tx) => store.listDaysOfCase(tx, 'case-of-sales', 10), answer: [] },
  dropHiddenValues: { call: (tx) => store.dropHiddenValues(tx, 'case-of-sales', [{ kind: 'card', number: 1 }]), answer: undefined },
  forgetHiddenValues: { call: (tx) => store.forgetHiddenValues(tx, 'case-of-sales'), answer: 0 },
  // entries.ts
  setEntryState: { call: (tx) => store.setEntryState(tx, { package: 'refunds', entry: 'invoice', digest: 'd2', state: 'outdated', at }), answer: true },
  touchEntries: { call: (tx) => store.touchEntries(tx, 'refunds', ['invoice'], new Date('2030-01-01')), answer: undefined },
  listEntryStates: { call: (tx) => store.listEntryStates(tx, 'refunds'), answer: [] },
  // tools.ts: the same tool is another one in another area
  putToolVersion: { call: (tx) => store.putToolVersion(tx, { connection: 'service-desk', tool: 'pay', digest: TOOL.new, definition: { name: 'pay' }, at: new Date('2030-01-01') }), answer: undefined },
  putToolChange: { call: (tx) => store.putToolChange(tx, toolChange('invoice', 'gone')), answer: true },
  endToolChange: { call: (tx) => store.endToolChange(tx, { package: 'refunds', entry: 'invoice' }), answer: false },
  confirmToolChange: { call: (tx) => store.confirmToolChange(tx, { package: 'refunds', entry: 'invoice', seenDigest: TOOL.new, by: 'p', at }), answer: null },
  listOpenToolChanges: { call: (tx) => store.listOpenToolChanges(tx), answer: [] },
  getOpenToolChange: { call: (tx) => store.getOpenToolChange(tx, { package: 'refunds', entry: 'invoice' }), answer: null },
  confirmedToolDigests: { call: (tx) => store.confirmedToolDigests(tx, { connection: 'service-desk', tool: 'pay', pinnedDigest: TOOL.pinned }), answer: [] },
  listConfirmedTools: { call: (tx) => store.listConfirmedTools(tx, 'service-desk'), answer: [] },
  endToolChangesBehind: { call: (tx) => store.endToolChangesBehind(tx, { but: [] }), answer: undefined },
  listChangedBehind: { call: (tx) => store.listChangedBehind(tx, 'refunds', ['invoice'], [{ connection: 'service-desk', account: 'desk-south' }]), answer: [] },
  claimToolLook: { call: (tx) => store.claimToolLook(tx, 'service-desk', new Date('2030-01-01'), at), answer: true },
  endToolChangesUnused: { call: (tx) => store.endToolChangesUnused(tx, { but: [] }).then((rows) => rows.length), answer: 0 },
  endToolTroubles: { call: (tx) => store.endToolTroubles(tx), answer: undefined },
  endToolLook: { call: (tx) => store.endToolLook(tx, 'service-desk', { ok: false, at }), answer: 1 },
  // identities.ts: the same agent is another one in another area
  putIdentity: { call: (tx) => store.putIdentity(tx, { ...AGENT, sponsor: PERSON, until: '2027-01-31', connections: { 'service-desk': 'other' }, by: 'p', at }), answer: true },
  hasIdentity: { call: (tx) => store.hasIdentity(tx, AGENT), answer: false },
  deleteIdentity: { call: (tx) => store.deleteIdentity(tx, AGENT), answer: false },
  listIdentities: { call: (tx) => store.listIdentities(tx), answer: [] },
  listAccounts: { call: (tx) => store.listAccounts(tx, 'refunds'), answer: [] },
  namesOfAccount: { call: (tx) => store.namesOfAccount(tx, 'desk-of-agent'), answer: [] },
  noteSponsorGone: { call: (tx) => store.noteSponsorGone(tx, AGENT, at), answer: false },
  claimEndNotice: { call: (tx) => store.claimEndNotice(tx, { ...AGENT, until: '2027-06-30' }), answer: false },
  // person-access.ts: the person is the same one, and what they gave holds for one area
  putAreaAccess: { call: (tx) => store.putAreaAccess(tx, { connection: ACCESS.connection, agreedBy: PERSON, sealed: SEALED, at }), answer: 'refused' },
  getAreaAccess: { call: (tx) => store.getAreaAccess(tx, ACCESS.connection, { hold: true }), answer: null },
  changeAreaAccess: { call: (tx) => store.changeAreaAccess(tx, ACCESS.connection, { end: 'over' }, at), answer: false },
  listAreaAccess: { call: (tx) => store.listAreaAccess(tx), answer: [] },
  putConnectionLook: { call: (tx) => store.putConnectionLook(tx, LOOK), answer: 'refused' },
  listConnectionLooks: { call: (tx) => store.listConnectionLooks(tx), answer: [] },
  forgetConnectionLook: { call: (tx) => store.forgetConnectionLook(tx, LOOK.connection), answer: undefined },
  putPersonAccess: { call: (tx) => store.putPersonAccess(tx, { ...ACCESS, sealed: SEALED, at }), answer: 'refused' },
  getPersonAccess: { call: (tx) => store.getPersonAccess(tx, ACCESS.connection, PERSON, { hold: true }), answer: null },
  changePersonAccess: { call: (tx) => store.changePersonAccess(tx, ACCESS.connection, PERSON, { end: 'over' }, at), answer: false },
  countPersonAccess: { call: (tx) => store.countPersonAccess(tx), answer: new Map() },
  deleteOldAnswersSeen: { call: (tx) => store.deleteOldAnswersSeen(tx, new Date('2099-01-01T00:00:00Z')), answer: 0 },
  endOtherShapes: { call: (tx) => store.endOtherShapes(tx, { ...SEEN, shape: 'another' }, new Date('2099-01-01T00:00:00Z')), answer: false },
  lockAnswersSeen: { call: (tx) => store.lockAnswersSeen(tx, SEEN, at), answer: { fields: {}, works: null, told: null } },
  putAnswersSeen: { call: (tx) => store.putAnswersSeen(tx, SEEN, { fields: {}, works: null, told: 'theirs' }, at), answer: undefined },
  noteConnectionUse: { call: (tx) => store.noteConnectionUse(tx, LOOK.connection, at), answer: undefined },
  listConnectionUses: { call: (tx) => store.listConnectionUses(tx), answer: new Map() },
  // connection-tests.ts
  putConnectionTest: { call: (tx) => store.putConnectionTest(tx, { ...TESTED, at: new Date('2029-01-01'), isRefused: false }), answer: null },
  getConnectionTest: { call: (tx) => store.getConnectionTest(tx, TESTED.connection), answer: null },
  listConnectionTests: { call: (tx) => store.listConnectionTests(tx), answer: [] },
  takeConnectionLook: { call: (tx) => store.takeConnectionLook(tx, TESTED, { until: at, of: 'mine', isOver: true }), answer: false },
  // connection-checks.ts
  getConnectionCheck: { call: (tx) => store.getConnectionCheck(tx, CHECK.connection), answer: null },
  holdConnectionCheck: { call: (tx) => store.holdConnectionCheck(tx, CHECK.connection), answer: null },
  // the area has no such connection
  beginConnectionCheck: { call: (tx) => store.beginConnectionCheck(tx, CHECK), answer: false },
  takeConnectionCheck: { call: (tx) => store.takeConnectionCheck(tx, CHECK.connection, 'program-here', { now: new Date('2030-01-01'), until: new Date('2031-01-01') }), answer: null },
  isConnectionCheckAtWork: { call: (tx) => store.isConnectionCheckAtWork(tx, CHECK.connection, at), answer: false },
  saveConnectionCheck: { call: (tx) => store.saveConnectionCheck(tx, CHECKER, { report: null, question: null, ...SEALED }, new Date('2031-01-01')), answer: null },
  letGoConnectionCheck: { call: (tx) => store.letGoConnectionCheck(tx, CHECKER, null), answer: undefined },
  endConnectionCheck: { call: (tx) => store.endConnectionCheck(tx, CHECKER, { state: 'done', why: null, report: null, ...SEALED, isTried: true }, at), answer: false },
  stopConnectionCheck: { call: (tx) => store.stopConnectionCheck(tx, CHECK.connection, CHECK.id), answer: false },
  cleanUpConnectionCheck: { call: (tx) => store.cleanUpConnectionCheck(tx, CHECK.connection, CHECK.id), answer: false },
  answerConnectionCheck: { call: (tx) => store.answerConnectionCheck(tx, CHECK.connection, CHECK.id, { question: 1, does: true }), answer: false },
  // connection-proofs.ts
  getConnectionProof: { call: (tx) => store.getConnectionProof(tx, PROOF), answer: null },
  listConnectionProofsTried: { call: (tx) => store.listConnectionProofsTried(tx), answer: [] },
  holdConnectionProof: { call: (tx) => store.holdConnectionProof(tx, PROOF), answer: null },
  takeConnectionProof: { call: (tx) => store.takeConnectionProof(tx, PROOF, 'program-here', { now: new Date('2030-01-01'), until: new Date('2031-01-01') }), answer: null },
  isConnectionProofAtWork: { call: (tx) => store.isConnectionProofAtWork(tx, PROOF.name, at), answer: false },
  saveConnectionProof: { call: (tx) => store.saveConnectionProof(tx, PROVER, { report: null, made: [] }, new Date('2031-01-01')), answer: null },
  letGoConnectionProof: { call: (tx) => store.letGoConnectionProof(tx, PROVER, null), answer: undefined },
  endConnectionProof: { call: (tx) => store.endConnectionProof(tx, PROVER, { state: 'done', why: null, report: null, made: [], isTried: true }, at), answer: false },
  stopConnectionProof: { call: (tx) => store.stopConnectionProof(tx, PROOF, PROOF.id), answer: false },
  cleanUpConnectionProof: { call: (tx) => store.cleanUpConnectionProof(tx, PROOF, PROOF.id), answer: false },
  deleteConnectionProofs: { call: (tx) => store.deleteConnectionProofs(tx, PROOF.name), answer: undefined },
  // a row of its own in this area. The routes ask first whether the area has such a connection
  beginConnectionProof: { call: (tx) => store.beginConnectionProof(tx, PROOF), answer: true },
  listConnectionsTried: { call: (tx) => store.listConnectionsTried(tx), answer: [] },
  takeEncryptedChecks: { call: (tx) => store.takeEncryptedChecks(tx, { ...OLD_KEY, after: null }), answer: [] },
  putCheckKey: { call: (tx) => store.putCheckKey(tx, { connection: CHECK.connection, ...SEALED }), answer: undefined },
  waitForConnection: { call: (tx, ids) => store.waitForConnection(tx, WANTED, { runId: ids.runId, requestKey: 'read/1' }, 'mine', at), answer: null },
  takeConnectionWaits: { call: (tx) => store.takeConnectionWaits(tx, WANTED, { at, tellAgain: new Date('2029-01-01'), limit: 10 }), answer: [] },
  endConnectionWaits: { call: (tx) => store.endConnectionWaits(tx, ['connection-there']), answer: undefined },
  countConnectionWaits: { call: (tx) => store.countConnectionWaits(tx), answer: new Map() },
  listConnectionWaits: { call: (tx) => store.listConnectionWaits(tx, WANTED.connection, 10), answer: [] },
  listPersonAccess: { call: (tx) => store.listPersonAccess(tx, PERSON), answer: [] },
  deleteAccessOfGone: { call: (tx) => store.deleteAccessOfGone(tx), answer: [] },
  // asked-back.ts
  addAskedRound: { call: (tx, ids) => store.addAskedRound(tx, { ...ASKS, runId: ids.runId }, { round: 2, asks: ROUND, at }), answer: 'refused' },
  listAskedRounds: { call: (tx, ids) => store.listAskedRounds(tx, { ...ASKS, runId: ids.runId }), answer: [] },
  noteAskedRead: { call: (tx, ids) => store.noteAskedRead(tx, { ...ASKS, runId: ids.runId }, 'another'), answer: undefined },
  getAskedWork: { call: (tx) => store.getAskedWork(tx, 'asked-read'), answer: null },
  // a2a-talks.ts
  getTalk: { call: (tx) => store.getTalk(tx, TASK.id), answer: null },
  getTalkOfWork: { call: (tx) => store.getTalkOfWork(tx, TASK.work), answer: null },
  beginTalk: { call: (tx, ids) => store.beginTalk(tx, { ...TASK, id: 'mine', runId: ids.runId }, at), answer: 'refused' },
  answerTalk: { call: (tx, ids) => store.answerTalk(tx, { id: 'talk-asks', turn: 1 }, { runId: ids.runId, work: 'mine', messageId: 'mine' }, at), answer: null },
  talkBecame: { call: (tx) => store.talkBecame(tx, { id: TASK.id, turn: 1 }, { state: 'over', taskId: 'mine', contextId: null }, at), answer: false },
  talkLooked: { call: (tx) => store.talkLooked(tx, { id: TASK.id, turn: 1, state: 'at_work' }, { lookAt: at, isSilent: true }), answer: undefined },
  lookAtTalkNow: { call: (tx) => store.lookAtTalkNow(tx, TASK.id, TASK.callBackDigest, at), answer: false },
  giveUpTalk: { call: (tx) => store.giveUpTalk(tx, { id: TASK.id, turn: 1 }, at), answer: false },
  forgetTalk: { call: (tx) => store.forgetTalk(tx, TASK.id), answer: undefined },
  holdWorkingTalk: { call: (tx) => store.holdWorkingTalk(tx, { id: TASK.id, turn: 1 }), answer: false },
  waitForTalk: { call: (tx, ids) => store.waitForTalk(tx, { id: TASK.id, turn: 1 }, { runId: ids.runId, requestKey: 'read/1' }, 'mine'), answer: null },
  takeTalkWaits: { call: (tx) => store.takeTalkWaits(tx, { id: TASK.id, turn: 2, state: 'over' }, at), answer: [] },
  endTalkWait: { call: (tx) => store.endTalkWait(tx, 'wait-there'), answer: undefined },
  talkIsTold: { call: (tx) => store.talkIsTold(tx, { id: 'talk-asks', turn: 1, state: 'asks' }, new Date('2029-01-01')), answer: undefined },
  // the three texts of the other area do not count here
  countText: { call: (tx) => store.countText(tx, TASK.connection, 1, at), answer: null },
  listOpenTalks: { call: (tx, ids) => store.listOpenTalks(tx, ids.runId), answer: [] },
  // a2a-offers.ts: the same address is another one in another area
  getServed: { call: (tx) => store.getServed(tx), answer: { isOn: false, version: 0, changedAt: null, changedBy: null } },
  setServed: { call: (tx) => store.setServed(tx, { isOn: false, seen: 1, by: PERSON, at }), answer: false },
  listOffers: { call: (tx) => store.listOffers(tx), answer: [] },
  getOffer: { call: (tx) => Promise.all([store.getOffer(tx, OFFER, { hold: true }), store.getOffer(tx, { kind: OFFER.kind, package: OFFER.package, name: OFFER.name })]), answer: [null, null] },
  getOpenOffer: { call: (tx) => store.getOpenOffer(tx, OFFER.address), answer: null },
  lockOffers: { call: (tx) => store.lockOffers(tx), answer: undefined },
  addOffer: { call: (tx) => store.addOffer(tx, { ...OFFER, address: 'mine', name: 'mine', isOn: true, by: PERSON, at }), answer: undefined },
  changeOffer: { call: (tx) => store.changeOffer(tx, OFFER.address, { isOn: false, by: PERSON, at }), answer: undefined },
  setOfferCallers: { call: (tx) => store.setOfferCallers(tx, OFFER.address, [OWNER.key]), answer: undefined },
  listOfferCallers: { call: (tx) => store.listOfferCallers(tx, at), answer: [] },
  mayAskOffer: { call: (tx) => store.mayAskOffer(tx, OFFER.address, OWNER.key), answer: false },
  listOffersFor: { call: (tx) => store.listOffersFor(tx, OWNER.key), answer: [] },
  listPossibleCallers: { call: (tx) => store.listPossibleCallers(tx, at), answer: [] },
  noteRefusal: { call: (tx) => store.noteRefusal(tx, { address: OFFER.address, key: null, code: 'NOT_ALLOWED', message: 'x', at }), answer: 'refused' },
  listRefusals: { call: (tx) => store.listRefusals(tx, { since: new Date('2020-01-01'), limit: 10 }), answer: [] },
  deleteOldRefusals: { call: (tx) => store.deleteOldRefusals(tx, new Date('2100-01-01')), answer: 0 },
  // a2a-tasks.ts
  addAskedTask: { call: (tx, ids) => store.addAskedTask(tx, { ...ASKED_TASK, runId: ids.goneId }), answer: 'refused' },
  getAskedTask: { call: (tx, ids) => store.getAskedTask(tx, ids.runId, OWNER), answer: null },
  getTaskForCall: { call: (tx, ids) => store.getTaskForCall(tx, ids.runId), answer: null },
  holdAskedTask: { call: (tx, ids) => store.holdAskedTask(tx, ids.runId), answer: [] },
  listStagesOfWork: { call: (tx, ids) => store.listStagesOfWork(tx, ids.runId), answer: [] },
  listMovedWork: { call: (tx, ids) => store.listMovedWork(tx, [ids.runId]), answer: [] },
  endWorkOf: { call: (tx, ids) => store.endWorkOf(tx, ids.runId, at), answer: false },
  // run-left.ts
  listDoneBefore: { call: (tx, ids) => store.listDoneBefore(tx, ids.runId, ['book-refund']), answer: [] },
  listWrittenSince: { call: (tx, ids) => store.listWrittenSince(tx, ids.runId, ['book-refund'], new Date(0)), answer: [] },
  listActionsOfRun: { call: (tx, ids) => store.listActionsOfRun(tx, ids.runId).then(({ actions }) => actions), answer: [] },
  runsWithSomethingLeft: { call: (tx, ids) => store.runsWithSomethingLeft(tx, [ids.runId]), answer: new Set() },
  settledRuns: { call: (tx, ids) => store.settledRuns(tx, [ids.runId]), answer: new Set() },
  isWorkTakenOn: { call: (tx, ids) => store.isWorkTakenOn(tx, ids.runId), answer: false },
  placesOfSteps: { call: (tx, ids) => store.placesOfSteps(tx, ids.runId, ['send']), answer: [] },
  countHalfDone: { call: (tx, ids) => store.countHalfDone(tx, { covers: 'run', target: ids.runId }), answer: { runs: 0, begun: 0 } },
  countEndedBy: { call: (tx, ids) => store.countEndedBy(tx, { id: 'stop-of-sales', setAt: new Date(0) }), answer: { runs: 0, left: 0 } },
  moveAskedTask: { call: (tx, ids) => store.moveAskedTask(tx, { from: ids.runId, to: ids.goneId }), answer: undefined },
  setTaskAnswers: { call: (tx, ids) => store.setTaskAnswers(tx, ids.runId, [{ message: 'mine', to: 'question' }]), answer: undefined },
  listAskedTasks: { call: (tx) => store.listAskedTasks(tx, OWNER, { limit: 10 }), answer: [] },
  countAskedTasks: { call: (tx) => store.countAskedTasks(tx, OWNER, {}), answer: 0 },
  listRunsOfTasks: { call: (tx, ids) => store.listRunsOfTasks(tx, [ids.runId], { isOpen: false }), answer: [] },
  isBelowTaskOf: { call: (tx, ids) => store.isBelowTaskOf(tx, ids.runId, OWNER), answer: false },
  listEndsOfRuns: { call: (tx, ids) => store.listEndsOfRuns(tx, [ids.runId]), answer: new Map() },
  findContext: { call: (tx) => store.findContext(tx, CONTEXT), answer: null },
  addContext: { call: (tx) => store.addContext(tx, CONTEXT, { conversationId: 'mine', at }), answer: 'refused' },
  putCallBack: { call: (tx, ids) => store.putCallBack(tx, { runId: ids.runId, id: 'mine', webhookId: HOST.id, url: 'https://erp.acme.test/z', secrets: null }, at), answer: 'refused' },
  listCallBacks: { call: (tx, ids) => store.listCallBacks(tx, [ids.runId]), answer: [] },
  takeCallBackSecrets: { call: (tx) => store.takeCallBackSecrets(tx, { ...OLD_KEY, after: null }), answer: [] },
  putCallBackKey: { call: (tx, ids) => store.putCallBackKey(tx, { runId: ids.runId, id: 'back', ...OTHER }), answer: undefined },
  hasOpenHost: { call: (tx) => store.hasOpenHost(tx), answer: false },
  deleteCallBack: { call: (tx, ids) => store.deleteCallBack(tx, { runId: ids.runId, id: 'back' }, at), answer: false },
  endCallBack: { call: (tx, ids) => store.endCallBack(tx, { runId: ids.runId, id: 'back' }, at), answer: undefined },
  listCallBacksOfNews: { call: (tx, ids) => store.listCallBacksOfNews(tx, [ids.runId]), answer: [] },
  countAsked: { call: (tx) => store.countAsked(tx, new Date('2020-01-01')), answer: [] },
  listAskers: { call: (tx) => store.listAskers(tx, new Date('2020-01-01')), answer: [] },
  addAccessQuestion: { call: (tx) => store.addAccessQuestion(tx, { ...ACCESS, questionId: 'question' }), answer: 'refused' },
  connectionAskedFor: { call: (tx) => store.connectionAskedFor(tx, 'question'), answer: null },
  listAccessQuestions: { call: (tx) => store.listAccessQuestions(tx, ACCESS), answer: [] },
  listAccessQuestionsOfGone: { call: (tx) => store.listAccessQuestionsOfGone(tx), answer: [] },
  // channel-cards.ts
  setAskingChannels: { call: (tx) => store.setAskingChannels(tx, [], at), answer: undefined },
  wantWaitingCards: { call: (tx) => Promise.all([store.wantWaitingCards(tx, { kind: 'teams' }, at), store.wantWaitingCards(tx, { channelPersonId: 'sam-there' }, at)]), answer: [undefined, undefined] },
  mailInstead: { call: (tx) => Promise.all([store.mailInstead(tx, { kind: 'teams' }, at), store.mailInstead(tx, { cardId: CARD.id }, at)]), answer: [undefined, undefined] },
  wantCards: { call: (tx) => store.wantCards(tx, [{ about: 'approval', id: 'approval', person: GONE }], at), answer: undefined },
  touchCards: { call: (tx) => store.touchCards(tx, ['approval']), answer: undefined },
  wakeCards: { call: (tx) => store.wakeCards(tx, 'approval'), answer: undefined },
  touchAllCards: { call: (tx) => store.touchAllCards(tx), answer: undefined },
  touchCard: { call: (tx) => store.touchCard(tx, CARD.id), answer: undefined },
  takeCard: { call: (tx) => store.takeCard(tx, new Date('2030-01-01'), new Date('2030-01-02')), answer: null },
  getCard: { call: (tx) => Promise.all([store.getCard(tx, CARD.id), store.getCard(tx, CARD.id, { hold: true })]), answer: [null, null] },
  putCard: { call: (tx) => store.putCard(tx, CARD, { round: 2, version: 2, mark: 'm', shown: 's', hasLooked: true, closed: 'given' }, at), answer: false },
  delayCard: { call: (tx) => store.delayCard(tx, CARD, new Date('2030-01-01')), answer: undefined },
  countCardsSince: { call: (tx) => store.countCardsSince(tx, 'sam-there', new Date(0)), answer: 0 },
  listInChat: { call: (tx) => store.listInChat(tx, GONE, ['approval']), answer: new Set() },
  // channels.ts: the same channel, the same number there and the same place are others in another area
  setChannels: { call: (tx) => store.setChannels(tx, [], at), answer: undefined },
  addChannels: { call: (tx) => store.addChannels(tx, [], at), answer: undefined },
  setChannel: { call: (tx) => store.setChannel(tx, 'teams', false, at), answer: undefined },
  listChannels: { call: (tx) => store.listChannels(tx), answer: [] },
  listChannelAgreements: { call: (tx) => store.listChannelAgreements(tx), answer: [] },
  agreeToChannel: { call: (tx) => store.agreeToChannel(tx, 'teams', null, at), answer: false },
  noteChannelState: { call: (tx) => store.noteChannelState(tx, 'teams', { state: 'login' }, at), answer: false },
  countRefusedEvents: { call: (tx) => store.countRefusedEvents(tx, 'teams', 5, at), answer: undefined },
  seeChannelPerson: { call: (tx) => store.seeChannelPerson(tx, { id: 'mine', kind: 'teams', outsideId: 'T1/sam', name: 'Another', privatePlace: null, at }), answer: 'refused' },
  getChannelPerson: { call: (tx) => store.getChannelPerson(tx, 'sam-there', { hold: true }), answer: null },
  keepChannelPerson: { call: (tx) => store.keepChannelPerson(tx, { person: 'sam-there' }), answer: undefined },
  personOfChannel: { call: (tx) => store.personOfChannel(tx, 'teams', 'T1/sam'), answer: null },
  keepPrivatePlace: { call: (tx) => store.keepPrivatePlace(tx, 'sam-there', 'mine'), answer: undefined },
  noteTold: { call: (tx) => store.noteTold(tx, 'sam-there', at), answer: undefined },
  linkChannelPerson: { call: (tx) => store.linkChannelPerson(tx, 'lee-there', PERSON, at), answer: false },
  unlinkChannelPerson: { call: (tx) => store.unlinkChannelPerson(tx, 'sam-there', at), answer: null },
  listLinksBeforeEnd: { call: (tx) => store.listLinksBeforeEnd(tx, new Date('2100-01-01')), answer: [] },
  listLinksOfGone: { call: (tx) => store.listLinksOfGone(tx), answer: [] },
  listWhoIsWho: { call: (tx) => Promise.all([store.listWhoIsWho(tx, { kinds: ['teams'] }), store.listWhoIsWho(tx, { kinds: ['teams'], personId: PERSON, search: 'sam' })]), answer: [[], []] },
  addChannelOffer: { call: (tx) => store.addChannelOffer(tx, { id: 'new', channelPersonId: 'lee-there', tokenHash: 'mine', at, endsAt: new Date('2030-01-01') }), answer: 'refused' },
  getChannelOffer: { call: (tx) => Promise.all([store.getChannelOffer(tx, { tokenHash: 'offer of sales' }, at), store.getChannelOffer(tx, { channelPersonId: 'lee-there' }, at)]), answer: [null, null] },
  claimChannelOffer: { call: (tx) => store.claimChannelOffer(tx, 'offer', { personId: PERSON, codeHash: 'mine' }), answer: undefined },
  countOfferTry: { call: (tx) => store.countOfferTry(tx, 'offer'), answer: undefined },
  endChannelOffer: { call: (tx) => store.endChannelOffer(tx, 'offer', at), answer: undefined },
  hasGuessed: { call: (tx) => store.hasGuessed(tx, 'sam-there', { tries: 0, since: new Date(0) }), answer: false },
  keepChannelEvent: { call: (tx) => store.keepChannelEvent(tx, { id: 'mine', kind: 'teams', key: 'event', place: 'dm', sealed: SEALED, at }), answer: 'refused' },
  holdNewEvent: { call: (tx) => store.holdNewEvent(tx, { kind: 'teams', key: 'event' }), answer: null },
  rewriteNewEvent: { call: (tx) => store.rewriteNewEvent(tx, 'waiting-event', OTHER, new Date('2030-01-01')), answer: undefined },
  takeChannelEvent: { call: (tx) => store.takeChannelEvent(tx, new Date('2030-01-01'), new Date('2030-01-02')), answer: null },
  askedChannelEvent: { call: (tx) => store.askedChannelEvent(tx, 'waiting-event', { channelPersonId: 'sam-there', conversation: 'c', turn: 't', nextAt: at }), answer: undefined },
  completeChannelEvent: { call: (tx) => store.completeChannelEvent(tx, 'waiting-event', { place: 'mine', sealed: OTHER }), answer: undefined },
  knownOfPlace: { call: (tx) => store.knownOfPlace(tx, { ...THERE, id: 'mine' }), answer: { since: null, sent: [] } },
  delayChannelEvent: { call: (tx) => store.delayChannelEvent(tx, 'waiting-event', new Date('2030-01-01')), answer: undefined },
  endChannelEvent: { call: (tx) => store.endChannelEvent(tx, 'waiting-event', { result: 'answered', at }), answer: false },
  holdChannelEvent: { call: (tx) => store.holdChannelEvent(tx, 'waiting-event', { channelPersonId: 'sam-there', until: at }), answer: undefined },
  findHeldEvent: { call: (tx) => store.findHeldEvent(tx, THERE), answer: null },
  holdQuestion: { call: (tx) => store.holdQuestion(tx, { channelPersonId: 'sam-there', kind: 'teams', about: 'asked-event' }, new Date('2030-01-01')), answer: null },
  listAskedOf: { call: (tx) => store.listAskedOf(tx, THERE), answer: [] },
  getAsked: { call: (tx) => store.getAsked(tx, 'asked-event'), answer: null },
  rewriteHeldEvent: { call: (tx) => store.rewriteHeldEvent(tx, 'held-event', OTHER), answer: undefined },
  endBeforeItComes: { call: (tx) => store.endBeforeItComes(tx, { id: 'not-here-yet', kind: 'chat', key: 'not-here-yet', place: 'p', result: 'deleted', at }), answer: 'refused' },
  changeIsSeenTo: { call: (tx) => store.changeIsSeenTo(tx, 'waiting-event'), answer: undefined },
  releaseHeldEvents: { call: (tx) => store.releaseHeldEvents(tx, 'sam-there', at), answer: [] },
  getChannelTalk: { call: (tx) => store.getChannelTalk(tx, THERE), answer: null },
  putChannelTalk: { call: (tx) => store.putChannelTalk(tx, { ...THERE, agent: 'mine', conversation: 'mine', at }), answer: 'refused' },
  dropChannelTalk: { call: (tx) => store.dropChannelTalk(tx, THERE), answer: undefined },
  addChannelMessage: { call: (tx) => store.addChannelMessage(tx, { id: 'mine', kind: 'teams', place: 'dm', key: 'answer', channelPersonId: 'sam-there', needsRole: true, sealed: SEALED, at }), answer: 'refused' },
  takeChannelMessage: { call: (tx) => store.takeChannelMessage(tx, new Date('2030-01-01'), new Date('2030-01-02')), answer: null },
  getChannelMessage: { call: (tx) => store.getChannelMessage(tx, 'answer'), answer: null },
  rewriteChannelMessage: { call: (tx) => store.rewriteChannelMessage(tx, 'message', OTHER, at), answer: undefined },
  moveChannelMessage: { call: (tx) => store.moveChannelMessage(tx, 'answer', 'mine'), answer: undefined },
  putChannelSecret: { call: (tx) => store.putChannelSecret(tx, { kind: 'teams', name: 'secret', sealed: OTHER, by: 'p', at }), answer: 'refused' },
  dropChannelSecret: { call: (tx) => store.dropChannelSecret(tx, 'teams', 'secret'), answer: false },
  getChannelSecret: { call: (tx) => store.getChannelSecret(tx, 'teams', 'secret'), answer: null },
  listChannelSecrets: { call: (tx) => store.listChannelSecrets(tx), answer: [] },
  takeChannelSecrets: { call: (tx) => store.takeChannelSecrets(tx, { ...OLD_KEY, after: null }), answer: [] },
  putChannelSecretKey: { call: (tx) => store.putChannelSecretKey(tx, { kind: 'teams', name: 'secret', ...OTHER }), answer: undefined },
  delayChannelMessage: { call: (tx) => store.delayChannelMessage(tx, 'message', at, { mayBeThere: true, counts: false }), answer: undefined },
  endChannelMessage: { call: (tx) => store.endChannelMessage(tx, { id: 'message', version: 1 }, { outsideId: 'mine' }, at), answer: undefined },
  hurryChannelMessages: { call: (tx) => store.hurryChannelMessages(tx, 'teams', new Date('2020-01-01')), answer: 0 },
  deleteOldChannelRows: { call: (tx) => store.deleteOldChannelRows(tx, new Date('2100-01-01')), answer: 0 },
  takeChannelTexts: { call: (tx) => store.takeChannelTexts(tx, { ...OLD_KEY, after: null }), answer: [] },
  putChannelText: { call: async (tx) => [await store.putChannelText(tx, { what: 'channel_event', id: 'waiting-event', ...OTHER }), await store.putChannelText(tx, { what: 'channel_message', id: 'message', ...OTHER })], answer: [undefined, undefined] },
  // run-news.ts
  numberNews: { call: (tx) => store.numberNews(tx, 10), answer: null },
  listRunsOfNews: { call: (tx, ids) => store.listRunsOfNews(tx, [ids.runId]), answer: [] },
  getNewsState: { call: (tx) => store.getNewsState(tx), answer: null },
  listRunNews: { call: (tx) => store.listRunNews(tx, { after: 0, limit: 10, filter: { withTries: true } }), answer: { news: [], end: 0 } },
  listRunsWithNews: { call: (tx) => store.listRunsWithNews(tx, 0, 10), answer: { runs: [], end: 0 } },
  noteRunNews: { call: (tx) => store.noteRunNews(tx, { series: 'series', at }), answer: undefined },
  deleteOldRunNews: { call: (tx) => store.deleteOldRunNews(tx, new Date('2100-01-01')), answer: 0 },
  // webhooks.ts: the same address is another one in another area
  lockWebhooks: { call: (tx) => store.lockWebhooks(tx), answer: undefined },
  listWebhooks: { call: (tx) => store.listWebhooks(tx, at), answer: [] },
  getWebhook: { call: (tx) => Promise.all([store.getWebhook(tx, { id: HOOK.id }, { hold: true }), store.getWebhook(tx, { kind: 'host', address: HOST.address })]), answer: [null, null] },
  listWebhooksThatHear: { call: (tx) => store.listWebhooksThatHear(tx), answer: [] },
  addWebhook: { call: (tx) => store.addWebhook(tx, { ...HOOK, id: 'mine' }), answer: true },
  changeWebhook: { call: (tx) => store.changeWebhook(tx, HOOK.id, { events: [], workflows: ['a.b'], withOutput: true }, at), answer: undefined },
  switchWebhook: { call: (tx) => store.switchWebhook(tx, HOOK.id, { at, why: 'person' }), answer: undefined },
  removeWebhook: { call: (tx) => store.removeWebhook(tx, HOOK.id, at), answer: undefined },
  nextSecretNumber: { call: (tx) => store.nextSecretNumber(tx, HOOK.id), answer: 1 },
  putWebhookSecret: { call: (tx) => store.putWebhookSecret(tx, HOOK.id, { number: 2, source: 'stored', ...OTHER }, { at, oldUntil: at }), answer: 'refused' },
  listWebhookSecrets: { call: (tx) => store.listWebhookSecrets(tx, HOOK.id, at), answer: [] },
  takeWebhookSecrets: { call: (tx) => store.takeWebhookSecrets(tx, { ...OLD_KEY, after: null }), answer: [] },
  putWebhookSecretKey: { call: (tx) => store.putWebhookSecretKey(tx, { webhookId: HOOK.id, number: 1, ...OTHER }), answer: undefined },
  addRunWebhook: { call: (tx, ids) => store.addRunWebhook(tx, { runId: ids.goneId, webhookId: HOST.id, address: 'https://erp.acme.test/y', events: [] }), answer: 'refused' },
  listRunWebhooks: { call: (tx, ids) => store.listRunWebhooks(tx, [ids.runId]), answer: [] },
  endRunWebhook: { call: (tx, ids) => store.endRunWebhook(tx, { runId: ids.runId, webhookId: HOST.id }, at), answer: undefined },
  addWebhookCalls: { call: (tx, ids) => store.addWebhookCalls(tx, [{ id: 'mine', webhookId: HOOK.id, runId: ids.runId, number: 2, event: 'run.done', at }]), answer: 'refused' },
  takeWebhookCalls: { call: (tx) => store.takeWebhookCalls(tx, { now: new Date('2030-01-01'), until: new Date('2030-01-02'), atOnce: 10, limit: 10 }), answer: [] },
  endWebhookCall: { call: (tx) => store.endWebhookCall(tx, WAITING_CALL, FAILED, at), answer: undefined },
  failWebhookCall: { call: (tx) => store.failWebhookCall(tx, WAITING_CALL, FAILED, { at, nextAt: null }), answer: null },
  restWebhook: { call: (tx) => store.restWebhook(tx, HOOK.id, new Date('2030-01-01')), answer: undefined },
  dropWebhookCall: { call: (tx) => store.dropWebhookCall(tx, WAITING_CALL.id, at), answer: undefined },
  noteTestCall: { call: (tx) => store.noteTestCall(tx, { id: 'mine', webhookId: HOOK.id, event: 'test', isTaken: true, at, ...FAILED }), answer: 'refused' },
  getWebhookCall: { call: (tx) => store.getWebhookCall(tx, WAITING_CALL.id), answer: null },
  sendCallAgain: { call: (tx) => store.sendCallAgain(tx, 'sent-call', at), answer: false },
  listWebhookCalls: { call: (tx, ids) => store.listWebhookCalls(tx, { webhookId: HOOK.id, runId: ids.runId, before: { at: new Date('2100-01-01'), id: '' } }), answer: [] },
  deleteOldWebhookCalls: { call: (tx) => store.deleteOldWebhookCalls(tx, { before: new Date('2100-01-01'), now: new Date('2100-01-01') }), answer: 0 },
  // changes-since.ts
  holdChangeNotes: { call: (tx) => store.holdChangeNotes(tx), answer: { life: 'life', events: 0, notes: 0 } },
  putChangeNotes: { call: (tx) => store.holdChangeNotes(tx).then(() => store.putChangeNotes(tx, { events: 9, notes: 9 })), answer: undefined },
  eventOfSaidNo: { call: (tx) => store.eventOfSaidNo(tx, 1), answer: null },
  listChangesToRead: { call: (tx) => store.listChangesToRead(tx, { hold: true }), answer: [] },
  noteChangesRead: { call: (tx) => store.noteChangesRead(tx, { askedAt: at, at, unreadable: 9 }), answer: undefined },
  eventsInRecord: { call: (tx) => store.eventsInRecord(tx, [{ number: 1, digest: '1'.repeat(64) }]), answer: new Set() },
  addChangesSince: { call: (tx) => store.addChangesSince(tx, 'recovery', [{ ...CHANGE_SINCE, state: 'to_do' }]), answer: undefined },
  hasUntriedChanges: { call: (tx) => store.hasUntriedChanges(tx), answer: false },
  takeChangesToDo: { call: (tx) => store.takeChangesToDo(tx, { types: ['key.revoked'], now: at, before: at }), answer: [] },
  putChangeSince: { call: (tx) => store.putChangeSince(tx, CHANGE_SINCE, { state: 'done', why: 'seen' }), answer: undefined },
  countChangesSince: { call: (tx) => store.countChangesSince(tx, { id: 'recovery', beganAt: at }), answer: { counts: { to_do: 0, done: 0, nothing: 0, look: 0 }, unreadable: 0, isRead: true } },
  listChangesSince: { call: (tx) => store.listChangesSince(tx, 'recovery', { states: ['to_do', 'done', 'nothing', 'look'], limit: 10 }), answer: [] },
  // recovery.ts
  getRecovery: { call: (tx) => store.getRecovery(tx), answer: null },
  getRecoveryOfRun: { call: (tx, ids) => store.getRecoveryOfRun(tx, ids.runId), answer: null },
  keepsAllAfterRestore: { call: (tx) => store.keepsAllAfterRestore(tx), answer: false },
  listRecoveries: { call: (tx) => store.listRecoveries(tx), answer: [] },
  markRecoveryTold: { call: (tx) => store.markRecoveryTold(tx, { at, lists: null }), answer: null },
  listLostLists: { call: (tx) => store.listLostLists(tx), answer: { isKnown: true, lost: [] } },
  openAfterRestore: { call: (tx) => store.openAfterRestore(tx, 'recovery', { by: 'p', reason: 'r', at, lookUntil: at }), answer: false },
  addRecoveryQuestion: { call: (tx) => store.addRecoveryQuestion(tx, WAITS_AFTER_RESTORE), answer: 'refused' },
  listWaitingActions: { call: (tx) => store.listWaitingActions(tx), answer: [] },
  countWaitingActions: { call: (tx) => store.countWaitingActions(tx), answer: { not_there: 0, unclear: 0 } },
  countOpenWork: { call: (tx) => store.countOpenWork(tx), answer: { runs: 0, waiting: 0, onTheirWay: 0, unknown: 0 } },
  listRunsOfEngine: { call: (tx) => store.listRunsOfEngine(tx, { after: '', limit: 10 }), answer: [] },
  // the release of finance itself
  listNamedObjects: { call: (tx) => store.listNamedObjects(tx, { of: 'runs', after: '' }, 10).then(({ named }) => named.filter(({ object }) => !object.startsWith('finance/'))), answer: [] },
  // encrypted.ts
  countKeyUses: { call: (tx) => store.countKeyUses(tx), answer: [] },
  countListsBySigner: { call: (tx) => store.countListsBySigner(tx), answer: [] },
  findCaseWithKey: { call: (tx) => store.findCaseWithKey(tx, 'k1'), answer: null },
  takeCaseKeys: { call: (tx) => store.takeCaseKeys(tx, { ...OLD_KEY, after: '' }), answer: [] },
  putCaseKeys: { call: (tx, ids) => store.putCaseKeys(tx, [{ caseId: ids.caseId, key: new Uint8Array([9]) }]), answer: undefined },
  takeHiddenValues: { call: (tx) => store.takeHiddenValues(tx, { ...OLD_KEY, after: null }), answer: [] },
  putHiddenValues: { call: (tx) => store.putHiddenValues(tx, [{ caseId: 'case-of-sales', kind: 'card', number: 1, digest: 'mine', ...OTHER }]), answer: undefined },
  takeStoredSecrets: { call: (tx) => store.takeStoredSecrets(tx, { ...OLD_KEY, after: null }), answer: [] },
  putStoredSecret: { call: (tx) => store.putStoredSecret(tx, { name: 'desk-key', isOld: false, ...OTHER }), answer: undefined },
  takeAreaAccounts: { call: (tx) => store.takeAreaAccounts(tx, { ...OLD_KEY, after: '' }), answer: [] },
  putAreaAccount: { call: (tx) => store.putAreaAccount(tx, { connection: ACCESS.connection, ciphertext: new Uint8Array([9]), keyId: 'k2' }), answer: undefined },
  takeAccounts: { call: (tx) => store.takeAccounts(tx, { ...OLD_KEY, after: null }), answer: [] },
  putAccount: { call: (tx) => store.putAccount(tx, { ...ACCESS, ...OTHER }), answer: undefined },
  takeEncryptedCalls: { call: (tx) => store.takeEncryptedCalls(tx, { ...OLD_KEY, after: '' }), answer: [] },
  putEncryptedCall: { call: (tx) => store.putEncryptedCall(tx, { id: 'open-call', parts: { input: OTHER } }), answer: undefined },
  // sources.ts: the same source is another one in another area, and so is the same entry
  holdEntryStates: { call: (tx) => store.holdEntryStates(tx), answer: undefined },
  claimSourceLook: { call: (tx) => store.claimSourceLook(tx, { ...ERP, entries: 'one', at, leaseUntil: at }), answer: true },
  endMapTroubles: { call: (tx) => store.endMapTroubles(tx), answer: undefined },
  endSourceLook: { call: (tx) => store.endSourceLook(tx, ERP, { at: new Date('2030-01-01'), nextAt: at }), answer: undefined },
  hurrySourceLook: { call: (tx) => store.hurrySourceLook(tx, ERP, new Date('2000-01-01')), answer: undefined },
  setLookMessage: { call: (tx) => store.setLookMessage(tx, ERP, 'mine'), answer: undefined },
  listSourceLooks: { call: (tx) => store.listSourceLooks(tx), answer: [] },
  deleteSourceLook: { call: (tx) => store.deleteSourceLook(tx, ERP), answer: undefined },
  listEntryFacts: { call: (tx) => store.listEntryFacts(tx, ERP, [INVOICE]), answer: [] },
  putEntryFacts: { call: (tx) => store.putEntryFacts(tx, ERP, [{ ...INVOICE, digest: 'mine', facts: {}, accepted: [] }], at), answer: undefined },
  listFindings: { call: (tx) => store.listFindings(tx), answer: [] },
  getEvidence: { call: (tx) => store.getEvidence(tx, { ...INVOICE, ...ERP }), answer: null },
  putFinding: { call: (tx) => store.putFinding(tx, { ...FINDING, title: 'mine' }), answer: undefined },
  stopFinding: { call: (tx) => store.stopFinding(tx, FINDING), answer: undefined },
  tellFindings: { call: (tx) => store.tellFindings(tx, [FINDING], 'mine', at), answer: undefined },
  listFindingsTold: { call: (tx) => store.listFindingsTold(tx), answer: [] },
  untellFindings: { call: (tx) => store.untellFindings(tx, [{ owner: FINDING.owner, messageId: 'there' }]), answer: undefined },
  deleteFinding: { call: (tx) => store.deleteFinding(tx, FINDING), answer: false },
  // held-runs.ts
  listHoldingStops: { call: (tx) => store.listHoldingStops(tx), answer: [] },
  listPassedStops: { call: (tx, ids) => store.listPassedStops(tx, ['over'], [ids.runId]), answer: [] },
  keepForOldReleases: { call: (tx) => store.keepForOldReleases(tx, 'over'), answer: [] },
  endOldStops: { call: (tx) => store.endOldStops(tx), answer: undefined },
  listHeldCases: { call: (tx) => store.listHeldCases(tx, 'over'), answer: [] },
  listLateCases: { call: (tx) => store.listLateCases(tx, { id: 'over', setAt: new Date(0), endedAt: null }), answer: [] },
  countHeldCases: { call: (tx) => store.countHeldCases(tx, { id: 'over', covers: 'agent', target: 'writer', setAt: new Date(0), endedAt: null }), answer: { waiting: 0, old: 0, line: 0, talks: 0, oldTalks: 0, talkPackages: [], firstEndsAt: null, late: 0 } },
  putHeldRuns: { call: (tx, ids) => store.putHeldRuns(tx, 'over', [ids.runId], { release: 'today', passes: true, by: PERSON, reason: 'r', at }), answer: [] },
  getHeldRuns: { call: (tx, ids) => store.getHeldRuns(tx, 'over', [ids.runId]), answer: [] },
  listHeldRunsDue: { call: (tx) => store.listHeldRunsDue(tx, new Date('2099-01-01'), 10), answer: [] },
  endHeldRun: { call: (tx, ids) => store.endHeldRun(tx, { stopId: 'over', runId: ids.runId, askedAt: at }, { at, asRunId: null }), answer: false },
  letPass: { call: (tx, ids) => store.letPass(tx, { stopId: 'new', by: PERSON, reason: 'r' }, ids.runId, at), answer: 'refused' },
  failHeldRun: { call: (tx, ids) => store.failHeldRun(tx, { stopId: 'over', runId: ids.runId, askedAt: at }, { problem: 'steps_differ', step: 'book', nextAt: null }), answer: undefined },
  listPlacesOfCase: { call: (tx, ids) => store.listPlacesOfCase(tx, 'over', ids.runId), answer: [] },
  hasDoneNothing: { call: (tx, ids) => store.hasDoneNothing(tx, ids.runId), answer: false },
  // moving-talks.ts
  countOldTalks: { call: (tx) => store.countOldTalks(tx, { id: 'over', covers: 'area', target: '' }), answer: { oldTalks: 0, talkPackages: [] } },
  letTalksMoveOn: { call: (tx) => store.letTalksMoveOn(tx, { id: 'over', covers: 'area', target: '' }), answer: 0 },
  hasChangedSomething: { call: (tx, ids) => store.hasChangedSomething(tx, ids.runId), answer: false },
  giveTurnTo: { call: (tx, ids) => store.giveTurnTo(tx, { from: ids.runId, to: ids.goneId, said: new Uint8Array(1), release: { id: 'none', keepMs: 1 }, at }), answer: false },
  lastStepOf: { call: (tx, ids) => store.lastStepOf(tx, ids.runId), answer: null },
  noteWarnedOfEnds: { call: (tx) => store.noteWarnedOfEnds(tx, 'over', at, new Date('2099-01-01')), answer: false },

  // stops.ts
  addStop: { call: (tx, ids) => store.addStop(tx, { id: 'mine', covers: 'run', target: ids.runId, form: 'end', reason: 'r', by: 'p', at }), answer: true },
  lockStops: { call: (tx) => store.lockStops(tx), answer: undefined },
  lockReleases: { call: (tx) => store.lockReleases(tx), answer: undefined },
  listOpenStops: { call: (tx) => store.listOpenStops(tx), answer: [] },
  listEndedStopsOfRelease: { call: (tx, ids) => store.listEndedStopsOfRelease(tx, ids.releaseId, new Date(0)), answer: [] },
  endStop: { call: (tx) => store.endStop(tx, 'stop-of-sales', { by: 'p', reason: 'r', at }), answer: false },
  remindStop: { call: (tx) => store.remindStop(tx, 'stop-of-sales', at), answer: false },
  putStopUntil: { call: (tx) => store.putStopUntil(tx, 'stop-of-sales', at), answer: false },
  countCall: { call: (tx) => store.countCall(tx, { connection: 'crm', day: '2027-01-02', most: 7 }), answer: 1 },
  noteCalls: { call: (tx) => store.noteCalls(tx, [{ connection: 'crm', day: '2027-01-02', runId: null, calls: 1, isCounted: false }], [{ connection: 'crm', day: '2027-01-02', used: 1, all: 2, at }]), answer: undefined },
  lastSaidUse: { call: (tx) => store.lastSaidUse(tx, 'crm'), answer: null },
  listConnectionDays: { call: (tx) => store.listConnectionDays(tx, 'crm', '2020-01-01'), answer: [] },
  listConnectionUsesOfDay: { call: (tx) => store.listConnectionUsesOfDay(tx, { connection: 'crm', day: '2027-01-02', limit: 9 }), answer: [] },
  deleteOldConnectionDays: { call: (tx) => store.deleteOldConnectionDays(tx, '2099-01-01'), answer: 0 },
  listPlannedPauses: { call: (tx) => store.listPlannedPauses(tx), answer: [] },
  addPlannedPause: { call: (tx) => store.addPlannedPause(tx, { ...PLAN, id: 'mine' }), answer: undefined },
  movePlannedPause: { call: (tx) => store.movePlannedPause(tx, PLAN.id, { timeZone: 'Asia/Tokyo', nextAt: at }), answer: undefined },
  deletePlannedPause: { call: (tx) => store.deletePlannedPause(tx, PLAN.id), answer: null },
  getStop: { call: (tx) => store.getStop(tx, 'stop-of-sales'), answer: null },
  listRunsAround: { call: (tx, ids) => store.listRunsAround(tx, ids.runId), answer: [] },
  listCoveredRuns: { call: (tx, ids) => store.listCoveredRuns(tx, { id: 'over', covers: 'run', target: ids.runId }), answer: [] },
  countStoppedRuns: { call: (tx) => store.countStoppedRuns(tx, { id: 'over', covers: 'area', target: '' }), answer: { open: 0, waiting: 0 } },
  putStoppedRun: { call: (tx, ids) => store.putStoppedRun(tx, { runId: ids.runId, step: 'new', stopId: 'over', at }), answer: 'refused' },
  getStoppedRun: { call: (tx, ids) => store.getStoppedRun(tx, ids.runId, 'book'), answer: null },
  deleteStoppedRuns: { call: (tx, ids) => store.deleteStoppedRuns(tx, ids.runId), answer: undefined },
  listUntoldRuns: { call: (tx) => store.listUntoldRuns(tx), answer: [] },
  markToldRun: { call: (tx, ids) => store.markToldRun(tx, { runId: ids.runId, step: 'book', stopId: 'over' }, at), answer: undefined },
  listIdleStops: { call: (tx) => store.listIdleStops(tx), answer: [] },
  // search.ts: the same owner has another shelf in another area
  takeShelf: { call: (tx) => store.takeShelf(tx, 'release', 'digest'), answer: null },
  listShelves: { call: (tx) => store.listShelves(tx, 'release'), answer: [] },
  deleteShelf: { call: (tx) => store.deleteShelf(tx, SHELF), answer: false },
  listReleasesToSearch: { call: (tx) => store.listReleasesToSearch(tx), answer: [] },
  deleteShelfOf: { call: (tx) => store.deleteShelfOf(tx, 'release', 'digest'), answer: false },
  addSearchDocument: { call: (tx) => store.addSearchDocument(tx, SHELF, { id: Bun.randomUUIDv7(), name: 'mine', title: 't', digest: 'd', about: {}, parts: [] }, at), answer: 'refused' },
  addShelfModel: { call: (tx) => store.addShelfModel(tx, SHELF, { model: 'another', uses: {} }, at), answer: 'refused' },
  setModelUses: { call: (tx) => store.setModelUses(tx, 'm', { connection: 'mine' }), answer: 0 },
  listShelfModels: { call: (tx) => store.listShelfModels(tx, SHELF), answer: [] },
  deleteOldVectors: { call: (tx) => store.deleteOldVectors(tx, 'm', 10), answer: 0 },
  takeSearchWork: { call: (tx) => store.takeSearchWork(tx, 'm', 'mine', new Date('2030-01-01'), new Date('2030-01-02')), answer: null },
  holdSearchWork: { call: (tx) => store.holdSearchWork(tx, WORK, 'their program', new Date('2030-01-01')), answer: false },
  copyVectors: { call: (tx) => store.copyVectors(tx, WORK), answer: 0 },
  partsWithoutVector: { call: (tx) => store.partsWithoutVector(tx, WORK, 0, 10), answer: [] },
  addVectors: { call: (tx) => store.addVectors(tx, WORK, [{ number: 1, vector: VECTOR }]), answer: 'refused' },
  endSearchWork: { call: (tx) => store.endSearchWork(tx, WORK, 'their program', at), answer: undefined },
  giveUpSearchWork: { call: (tx) => store.giveUpSearchWork(tx, WORK, 'their program', at), answer: undefined },
  letGoSearchWork: { call: (tx) => store.letGoSearchWork(tx, 'their program'), answer: 0 },
  missingIndexOf: { call: (tx) => store.missingIndexOf(tx, SHELF), answer: null },
  listShelfStates: { call: (tx) => store.listShelfStates(tx), answer: [] },
  hasDayIn: { call: (tx) => store.hasDayIn(tx, SHELF, 'valid from', { edition: 1 }), answer: false },
  countDays: { call: (tx) => store.countDays(tx, SHELF, { edition: 1 }), answer: { documents: 0, changed: 0, made: 0, fields: [] } },
  sizeOfEdition: { call: (tx) => store.sizeOfEdition(tx, SHELF, 1), answer: { documents: 0, parts: 0, words: 0 } },
  // the function of PostgreSQL behind it works with the rights of the owner of the tables, and holds itself to the area
  bestPartsWithWords: {
    call: (tx) => {
      const asked = { few: ["'refund'"], often: [{ asked: "'refund'", says: 1 }], together: "'refund'", some: ["'refund'"], whole: ["'refund'"] }
      return Promise.all([null, ['role:builder']].flatMap((reader) => [false, true].map((oneByOne) => store.bestPartsWithWords(tx, { shelf: SHELF, edition: 1, asked: { ...asked, oneByOne }, size: 1, cap: 10, look: 10, enough: 10, take: 10, reader }))))
    },
    answer: [NO_WORDS, NO_WORDS, NO_WORDS, NO_WORDS],
  },
  // PostgreSQL's own guess about the table, which it has read nothing for
  countPartsThatFit: { call: (tx) => store.countPartsThatFit(tx, { shelf: SHELF, edition: 1 }), answer: 0 },
  guessPartsWithWords: { call: async (tx) => (await store.guessPartsWithWords(tx, SHELF, ["'refund'"])).length, answer: 1 },
  readParts: { call: (tx) => store.readParts(tx, [{ document: HANDBOOK, number: 1 }]), answer: [] },
  documentsWithNames: { call: (tx) => store.documentsWithNames(tx, SHELF, 1, ['handbook']), answer: [] },
  readDocumentParts: { call: (tx) => store.readDocumentParts(tx, HANDBOOK), answer: [] },
  readSearchDocuments: { call: (tx) => store.readSearchDocuments(tx, [HANDBOOK]), answer: [] },
  // both ways: comparing all of them, and by the index
  nearestParts: { call: (tx) => (HAS_VECTOR ? Promise.all([10, 100_000].map((parts) => store.nearestParts(tx, { shelf: SHELF, edition: 1, model: 'm', vector: VECTOR, most: 10, parts, reader: null }))) : Promise.resolve([[], []])), answer: [[], []] },
  readVectors: { call: (tx) => store.readVectors(tx, [HANDBOOK], 'm', null, 10), answer: [] },
  documentsWithVectors: { call: (tx) => store.documentsWithVectors(tx, { shelf: SHELF, edition: 1, model: 'm', reader: null }), answer: [] },
  documentsWithDigest: { call: (tx) => store.documentsWithDigest(tx, { shelf: SHELF, edition: 1, digests: ['same parts'], reader: null }), answer: [] },
  deleteDocuments: { call: (tx) => store.deleteDocuments(tx, [HANDBOOK]), answer: undefined },
  hasDocument: { call: (tx) => store.hasDocument(tx, HANDBOOK), answer: false },
  partsAreOfNow: { call: (tx) => store.partsAreOfNow(tx, [HANDBOOK]), answer: undefined },
  vectorsOfParts: { call: (tx) => store.vectorsOfParts(tx, [{ document: HANDBOOK, number: 1 }], 'm'), answer: [] },
  documentsThatFit: { call: async (tx) => [...(await store.documentsThatFit(tx, { shelf: SHELF, edition: 1, among: [HANDBOOK] }, 10)), ...(await store.documentsThatFit(tx, { shelf: SHELF, edition: 1, where: [{ field: '', is: 'about', values: [MARK], orEmpty: false }] }, 10))], answer: [] },
  // outside-indexes.ts
  listOwnIndexes: { call: async (tx) => [await store.listOwnIndexes(tx), await store.listOwnIndexes(tx, 'rules')], answer: [[], []] },
  readyOwnIndex: { call: (tx) => store.readyOwnIndex(tx, OWN_INDEX), answer: null },
  addOwnIndex: { call: (tx) => store.addOwnIndex(tx, { ...OWN_INDEX, id: '01950000-0000-7000-8000-00000000000c', name: 'mine' }, { holder: 'mine', at, until: at }), answer: undefined },
  lockOwnIndexesOf: { call: (tx) => store.lockOwnIndexesOf(tx, 'rules'), answer: undefined },
  takeOwnIndex: { call: (tx) => store.takeOwnIndex(tx, OWN_INDEX.id, { holder: 'mine', at: new Date('2031-01-01'), until: new Date('2032-01-01') }), answer: null },
  holdOwnIndex: { call: (tx) => store.holdOwnIndex(tx, OWN_INDEX.id, WRITES, new Date('2031-01-01')), answer: false },
  letGoOwnIndexes: { call: async (tx) => [await store.letGoOwnIndexes(tx, WRITES), await store.letGoOwnIndexes(tx, WRITES, OWN_INDEX.id)], answer: [undefined, undefined] },
  setOwnIndexState: { call: (tx) => store.setOwnIndexState(tx, OWN_INDEX.id, 'goes', at), answer: undefined },
  ownIndexIsMade: { call: (tx) => store.ownIndexIsMade(tx, OWN_INDEX.id, 'mine', at), answer: undefined },
  stateOfOwnIndex: { call: (tx) => store.stateOfOwnIndex(tx, OWN_INDEX.id), answer: null },
  startOwnIndexAnew: { call: (tx) => store.startOwnIndexAnew(tx, OWN_INDEX.id, at), answer: undefined },
  ownIndexesAreBehind: { call: (tx) => store.ownIndexesAreBehind(tx, SHELF), answer: undefined },
  sayCallAtWork: { call: (tx, { runId }) => store.sayCallAtWork(tx, runId, CALL_AT_WORK.key, []), answer: false },
  sayHowOwnIndexIs: { call: (tx) => store.sayHowOwnIndexIs(tx, OWN_INDEX.id, { problem: 'Mine.', nextAt: at }), answer: undefined },
  hurryOwnIndexes: { call: (tx) => store.hurryOwnIndexes(tx, 'rules'), answer: undefined },
  ownIndexIsGone: { call: (tx) => store.ownIndexIsGone(tx, OWN_INDEX.id, at), answer: undefined },
  deleteOwnIndex: { call: (tx) => store.deleteOwnIndex(tx, OWN_INDEX.id), answer: undefined },
  documentsToWrite: { call: (tx) => store.documentsToWrite(tx, OWN_INDEX, 10), answer: [] },
  documentsAreWritten: { call: (tx) => store.documentsAreWritten(tx, OWN_INDEX.id, [WRITTEN]), answer: 'refused' },
  documentsToRemove: { call: (tx) => store.documentsToRemove(tx, OWN_INDEX, 10), answer: [] },
  documentsAreRemoved: { call: (tx) => store.documentsAreRemoved(tx, OWN_INDEX.id, [HANDBOOK, GONE_DOCUMENT]), answer: undefined },
  ownIndexIsWhole: { call: (tx) => store.ownIndexIsWhole(tx, OWN_INDEX), answer: null },
  documentsNotThere: { call: (tx) => store.documentsNotThere(tx, OWN_INDEX, 1, 10), answer: [] },
  sizeOfVectors: { call: (tx) => store.sizeOfVectors(tx, OWN_INDEX), answer: null },
  oneWritten: { call: (tx) => store.oneWritten(tx, OWN_INDEX), answer: null },
  countOwnFiles: { call: (tx) => store.countOwnFiles(tx, OWN_INDEX.id), answer: 0 },
  listOwnFiles: { call: (tx) => store.listOwnFiles(tx, OWN_INDEX.id), answer: [] },
  countOwnIndex: { call: (tx) => store.countOwnIndex(tx, OWN_INDEX), answer: { documents: 0, parts: 0, waiting: 0 } },
  // knowledge-bases.ts
  addBase: { call: (tx) => store.addBase(tx, BASE, at), answer: true },
  getBase: { call: (tx) => store.getBase(tx, 'rules', { holds: true }), answer: null },
  keepBase: { call: (tx) => store.keepBase(tx, 'rules'), answer: false },
  listBases: { call: async (tx) => [await store.listBases(tx), await store.listBases(tx, ['rules'])], answer: [[], []] },
  hasBaseFor: { call: (tx) => store.hasBaseFor(tx, [BASE.owner, 'support', 'builder']), answer: false },
  setBase: { call: (tx) => store.setBase(tx, 'rules', { ...BASE, title: 'Mine' }, at), answer: undefined },
  deleteBase: { call: (tx) => store.deleteBase(tx, BASE, at), answer: undefined },
  getVersion: { call: (tx) => store.getVersion(tx, 'rules', 1), answer: null },
  listVersions: { call: (tx) => store.listVersions(tx, 'rules'), answer: [] },
  versionTimes: { call: async (tx) => [...(await store.versionTimes(tx, 'rules', [1, 2]))], answer: [] },
  noteBaseTold: { call: (tx) => store.noteBaseTold(tx, 'rules', 'waits', BASE_MESSAGE), answer: undefined },
  getBaseOfMessage: { call: (tx) => store.getBaseOfMessage(tx, BASE_MESSAGE), answer: null },
  withdrawApproval: { call: (tx) => store.withdrawApproval(tx, 'rules', 1, { by: 'p', at, note: 'No.' }), answer: undefined },
  startOfWork: { call: (tx, ids) => store.startOfWork(tx, ids.runId), answer: null },
  basesOfGroup: { call: async (tx) => [await store.basesOfGroup(tx, { bases: ['rules'] }), await store.basesOfGroup(tx, { label: 'service' })], answer: [[], []] },
  versionsAt: { call: (tx) => store.versionsAt(tx, ['rules'], new Date('2030-01-01')), answer: new Map() },
  versionAt: { call: (tx) => store.versionAt(tx, 'rules', at), answer: null },
  letAnswer: { call: (tx) => store.letAnswer(tx, 'rules', 1, at, { by: 'p', at, note: null, until: '2030-01-01' }), answer: undefined },
  refuseWaiting: { call: (tx) => store.refuseWaiting(tx, { id: 'rules', inUse: 0 }, { by: 'p', at, note: 'n' }), answer: 0 },
  openFirstVersion: { call: (tx) => store.openFirstVersion(tx, { ...BASE, latest: 0 }, { madeBy: BY_PERSON, at }), answer: 'refused' },
  makeVersionLike: { call: (tx) => store.makeVersionLike(tx, BASE, 0, { what: 'back', madeBy: BY_PERSON, at }), answer: null },
  // the file is theirs
  // knowledge-from-runs.ts
  getStepInBase: { call: (tx, ids) => store.getStepInBase(tx, ids.runId, 'keep'), answer: null },
  listStepsInBases: { call: (tx, ids) => store.listStepsInBases(tx, [ids.runId]), answer: [] },
  addStepInBase: { call: (tx, ids) => store.addStepInBase(tx, stepOfSales(ids, 2), at), answer: undefined },
  nowInBase: { call: async (tx) => [...(await store.nowInBase(tx, { ...BASE, shelf: BASE_SHELF, latest: 1, inUse: 1 }, ['rule', 'next'])).values()], answer: [{ name: 'rule', answers: false, newest: null }, { name: 'next', answers: false, newest: null }] },
  stepIsRead: { call: (tx) => store.stepIsRead(tx, BASE.id, 2, { version: 1, unreadable: [{ name: 'next', why: 'scan' }] }), answer: undefined },
  settleSteps: { call: (tx) => store.settleSteps(tx, BASE.id, at), answer: undefined },
  stepsAreGone: { call: (tx) => store.stepsAreGone(tx, BASE.id, at), answer: undefined },
  listStepsToTell: { call: (tx) => store.listStepsToTell(tx), answer: [] },
  doWaitForBases: { call: (tx, ids) => store.doWaitForBases(tx, [ids.runId]), answer: false },
  stepIsTold: { call: (tx, ids) => store.stepIsTold(tx, ids.runId, 'keep'), answer: undefined },
  ownVersionOf: { call: (tx, ids) => store.ownVersionOf(tx, BASE.id, ids.runId), answer: null },
  ownVersionsOf: { call: (tx, ids) => store.ownVersionsOf(tx, [BASE.id], ids.runId), answer: new Map() },
  listDocumentsOfCase: { call: (tx, ids) => store.listDocumentsOfCase(tx, ids.caseId), answer: [] },
  forgetStepsInBases: { call: (tx, ids) => store.forgetStepsInBases(tx, [ids.runId]), answer: undefined },
  addChange: { call: async (tx) => [await store.addChange(tx, 'rules', BY_PERSON, [comes('next')], at), await store.addChange(tx, 'rules', BY_PERSON, [{ what: 'remove', name: 'rule' }], at)], answer: [null, null] },
  getChange: { call: (tx) => store.getChange(tx, 'rules', 1), answer: null },
  listChanges: { call: (tx) => store.listChanges(tx, 'rules'), answer: [] },
  lastOf: { call: (tx) => store.lastOf(tx, { id: 'rules', shelf: BASE_SHELF }, ['rule', 'next']), answer: new Map() },
  takeItem: { call: (tx) => store.takeItem(tx, 'mine', new Date('2030-01-01'), new Date('2030-01-02')), answer: null },
  holdItem: { call: (tx, ids) => store.holdItem(tx, ids.itemId, 'their program', new Date('2030-01-01')), answer: false },
  letGoItems: { call: (tx) => store.letGoItems(tx, 'their program'), answer: undefined },
  itemRead: { call: (tx, ids) => store.itemRead(tx, ids.itemId, RULE), answer: undefined },
  itemHasPictures: { call: (tx, ids) => store.itemHasPictures(tx, ids.itemId, 'their program'), answer: undefined },
  itemWaitsBehind: { call: (tx, ids) => store.itemWaitsBehind(tx, { id: ids.itemId, base: BASE.id, change: 1, name: 'next', source: null, kept: null }, 'their program', new Date('2030-01-01'), new Date()), answer: undefined },
  itemWentOn: { call: (tx, ids) => store.itemWentOn(tx, ids.itemId, 'their program'), answer: false },
  itemUnreadable: { call: (tx, ids) => store.itemUnreadable(tx, BASE, { id: ids.itemId, name: 'next', file: FILE.next }, 'scan'), answer: undefined },
  listBasesToFinish: { call: (tx) => store.listBasesToFinish(tx), answer: [] },
  finishChange: { call: (tx) => store.finishChange(tx, BASE, at), answer: null },
  listUnreadable: { call: (tx) => store.listUnreadable(tx, { ...BASE, latest: 1 }), answer: [] },
  forgetUnreadable: { call: (tx) => store.forgetUnreadable(tx, 'rules', null), answer: undefined },
  getBaseDocument: { call: (tx) => store.getBaseDocument(tx, BASE_SHELF, { name: 'rule', edition: 1 }), answer: null },
  documentOfFile: { call: (tx) => store.documentOfFile(tx, BASE, FILE.given, { mayChange: true }), answer: null },
  beginCallAtWork: { call: (tx, { runId }) => store.beginCallAtWork(tx, { ...CALL_AT_WORK, runId, at }), answer: false },
  beginChange: { call: (tx) => store.beginChange(tx, 'rules', BY_PERSON, at), answer: null },
  // knowledge-lists.ts
  listBaseDocuments: { call: (tx) => store.listBaseDocuments(tx, BASE_SHELF, { edition: 1 }), answer: [] },
  countBaseDocuments: { call: (tx) => store.countBaseDocuments(tx, BASE_SHELF, { edition: 1 }), answer: 0 },
  sizeOfReadable: { call: (tx) => store.sizeOfReadable(tx, BASE_SHELF, { edition: 1 }), answer: { documents: 0, parts: 0 } },
  // knowledge-whole.ts
  countWhole: { call: (tx) => store.countWhole(tx, BASE_SHELF, { edition: 1, reader: ['role:builder'] }), answer: { documents: 0, bytes: 0, hidden: 0, fromSources: 0, fromCases: 0, lost: 0 } },
  sizesOfWhole: { call: (tx) => store.sizesOfWhole(tx, BASE_SHELF, { edition: 1, reader: ['role:builder'] }, { after: null, to: null }), answer: [] },
  listWhole: { call: (tx) => store.listWhole(tx, BASE_SHELF, { edition: 1, reader: ['role:builder'] }, { after: null, to: null }, { limit: 10 }), answer: { documents: [], next: null } },
  addRemovalOf: { call: (tx) => store.addRemovalOf(tx, BASE, BY_PERSON, { edition: 1 }, at), answer: null },
  compareEditions: { call: (tx) => store.compareEditions(tx, BASE_SHELF, { from: 0, to: 1 }), answer: { added: 0, changed: 0, removed: 0, documents: [] } },
  addVersion: { call: (tx) => store.addVersion(tx, BASE, { what: 'change', backTo: null, madeBy: BY_PERSON, at }, { closed: [], opened: [] }), answer: 'refused' },
  // knowledge-settings.ts
  setFirstSettings: { call: (tx) => store.setFirstSettings(tx, 'rules', SHORT, at), answer: undefined },
  makeSettingsVersion: { call: (tx) => store.makeSettingsVersion(tx, BASE, SHORT, { madeBy: BY_PERSON, at }), answer: 'refused' },
  needsRebuild: { call: (tx) => store.needsRebuild(tx, BASE, SHORT), answer: false },
  getRebuild: { call: (tx) => store.getRebuild(tx, 'rules'), answer: null },
  listRebuilds: { call: (tx) => store.listRebuilds(tx), answer: [] },
  setRebuild: { call: (tx) => store.setRebuild(tx, BASE, REBUILD, at), answer: 'refused' },
  dropRebuild: { call: (tx) => store.dropRebuild(tx, 'rules'), answer: false },
  planRereads: { call: (tx) => store.planRereads(tx, { ...BASE, latest: 2 }, REBUILD, at, 10), answer: 0 },
  baseOfFile: { call: (tx) => store.baseOfFile(tx, FILE.given), answer: null },
  holdBaseOfFile: { call: (tx) => store.holdBaseOfFile(tx, FILE.given), answer: null },
  wantPagesAgain: { call: (tx) => store.wantPagesAgain(tx, BASE, null), answer: 0 },
  countScans: { call: (tx) => store.countScans(tx, BASE), answer: { documents: 0, pages: 0, next: 0 } },
  hasMorePages: { call: (tx) => store.hasMorePages(tx, RULE), answer: undefined },
  basesToReadAgain: { call: (tx) => store.basesToReadAgain(tx, new Date('2030-01-01')), answer: [] },
  takeReread: { call: (tx) => store.takeReread(tx, 'mine', new Date('2030-01-01'), new Date('2030-01-02')), answer: null },
  holdReread: { call: (tx) => store.holdReread(tx, RULE, 'their program', new Date('2030-01-01')), answer: false },
  letGoRereads: { call: (tx) => store.letGoRereads(tx, 'their program'), answer: undefined },
  rereadDone: { call: (tx) => store.rereadDone(tx, RULE, RULE), answer: undefined },
  rereadIsSame: { call: (tx) => store.rereadIsSame(tx, RULE), answer: undefined },
  countReadBefore: { call: (tx) => store.countReadBefore(tx, [BASE]), answer: new Map() },
  rebuildProgress: { call: (tx) => store.rebuildProgress(tx, BASE, REBUILD, null), answer: { documents: 0, read: 0, waiting: 0 } },
  openRebuilt: { call: (tx) => store.openRebuilt(tx, BASE, REBUILD, at), answer: 'refused' },
  holdDraftMoney: { call: (tx) => store.holdDraftMoney(tx, 'rules', '2026-12-05', '0.1', '1'), answer: false },
  settleDraftMoney: { call: (tx) => store.settleDraftMoney(tx, 'rules', '2026-12-05', '0.5', '0'), answer: undefined },
  draftCostOf: { call: (tx) => store.draftCostOf(tx, 'rules', '2026-12-05'), answer: { usd: '0', drafts: 0 } },
  // known-questions.ts
  addKnownQuestion: { call: (tx) => store.addKnownQuestion(tx, 'rules', KNOWN_ONE, at), answer: 'refused' },
  getKnownQuestion: { call: (tx, ids) => store.getKnownQuestion(tx, 'rules', ids.questionId, { holds: true }), answer: null },
  getKnownQuestions: { call: (tx, ids) => store.getKnownQuestions(tx, 'rules', [ids.questionId]), answer: [] },
  findKnownQuestion: { call: (tx) => store.findKnownQuestion(tx, 'rules', KNOWN_ONE.question), answer: null },
  setMarks: { call: (tx, ids) => store.setMarks(tx, 'rules', ids.questionId, [MARKED], at), answer: 'refused' },
  setKnownQuestion: { call: (tx, ids) => store.setKnownQuestion(tx, 'rules', ids.questionId, { question: 'Mine?', state: 'known' }, at), answer: true },
  removeKnownQuestions: { call: async (tx, ids) => [await store.removeKnownQuestions(tx, 'rules', [ids.questionId]), await store.removeKnownQuestions(tx, 'rules', null)], answer: [0, 0] },
  keepDraftOfQuestion: { call: (tx, ids) => store.keepDraftOfQuestion(tx, ids.questionId, { text: 'Mine.', ms: 1 }), answer: undefined },
  documentsMarked: { call: (tx) => store.documentsMarked(tx, 'rules', 'rule'), answer: [] },
  listKnownQuestions: { call: (tx) => store.listKnownQuestions(tx, 'rules', { state: 'known' }), answer: [] },
  countKnownQuestions: { call: (tx) => store.countKnownQuestions(tx, 'rules', { state: 'known', words: 'rule' }), answer: 0 },
  questionsChangedSince: { call: (tx) => store.questionsChangedSince(tx, 'rules', new Date(0)), answer: new Set() },
  questionCounts: { call: (tx) => store.questionCounts(tx, 'rules'), answer: { known: 0, marked: 0, drafts: 0 } },
  forgetMarksOf: { call: (tx) => store.forgetMarksOf(tx, 'rules', 'rule', at), answer: undefined },
  getDrafting: { call: (tx) => store.getDrafting(tx, 'rules'), answer: null },
  beginDrafting: { call: (tx) => store.beginDrafting(tx, 'rules', { wanted: 5, madeBy: BY_PERSON }, at), answer: 'refused' },
  takeDrafting: { call: (tx) => store.takeDrafting(tx, 'mine', new Date('2030-01-01'), new Date('2030-01-02')), answer: null },
  notePartLooked: { call: (tx, ids) => store.notePartLooked(tx, 'rules', ids.draftingId, 'their program', { isWritten: true, until: new Date('2030-01-01') }), answer: false },
  endDrafting: { call: async (tx, ids) => [await store.endDrafting(tx, 'rules', ids.draftingId, null, at), await store.endDrafting(tx, 'rules', null, 'stopped', at)], answer: [false, false] },
  letGoDrafting: { call: (tx) => store.letGoDrafting(tx, 'their program'), answer: undefined },
  partToAsk: { call: (tx) => store.partToAsk(tx, BASE, 'seed', 0, 1), answer: { end: true, part: null } },
  documentCalled: { call: (tx) => store.documentCalled(tx, BASE_SHELF, 'Rule', 1), answer: null },
  readersOf: { call: (tx) => store.readersOf(tx, BASE_SHELF, ['rule']), answer: new Map() },
  // knowledge-sources.ts
  addSource: { call: (tx) => store.addSource(tx, { ...SITE, id: BASE_MESSAGE }, at), answer: 'refused' },
  getSource: { call: (tx) => store.getSource(tx, WEBSITE, { holds: true }), answer: null },
  listSources: { call: (tx) => store.listSources(tx, 'rules'), answer: [] },
  whereDocumentsComeFrom: { call: (tx) => store.whereDocumentsComeFrom(tx, [{ name: HOME_PAGE, source: WEBSITE }]), answer: new Map() },
  titlesOfSources: { call: (tx) => store.titlesOfSources(tx, [WEBSITE]), answer: new Map() },
  setSource: { call: (tx) => store.setSource(tx, WEBSITE, { ...SITE, title: 'Mine', atOnce: true }, { isOtherContent: true }, at), answer: undefined },
  pauseSource: { call: (tx) => store.pauseSource(tx, WEBSITE, PERSON, null, at), answer: undefined },
  deleteSource: { call: (tx) => store.deleteSource(tx, WEBSITE), answer: undefined },
  setNextReading: { call: (tx) => store.setNextReading(tx, WEBSITE, { nextAt: null, timeZone: 'UTC' }), answer: undefined },
  takeDueSources: { call: (tx) => store.takeDueSources(tx, new Date('2030-01-01')), answer: [] },
  listOtherTimeZones: { call: (tx) => store.listOtherTimeZones(tx, 'UTC'), answer: [] },
  noteSourceTold: { call: (tx) => store.noteSourceTold(tx, WEBSITE, BASE_MESSAGE), answer: undefined },
  getSourceOfMessage: { call: (tx) => store.getSourceOfMessage(tx, SITE_MESSAGE), answer: null },
  basesOfConnection: { call: (tx) => Promise.all([store.basesOfConnection(tx, 'members'), store.basesOfConnection(tx, null)]), answer: [[], []] },
  openReading: { call: (tx) => store.openReading(tx, { id: WEBSITE, kind: 'website', fromNew: false }, { askedBy: BY_PERSON, hosts: [] }, at), answer: null },
  getOpenReading: { call: (tx) => store.getOpenReading(tx, WEBSITE), answer: null },
  listReadings: { call: (tx) => store.listReadings(tx, WEBSITE), answer: [] },
  sourcesNow: { call: (tx) => store.sourcesNow(tx, BASE), answer: [] },
  takeReading: { call: (tx) => store.takeReading(tx, 'mine', new Date('2030-01-01'), new Date('2030-01-02')), answer: null },
  holdReading: { call: (tx) => store.holdReading(tx, READS, new Date('2030-01-01')), answer: false },
  letGoReadings: { call: async (tx) => [await store.letGoReadings(tx, READS.holder), await store.letGoReadings(tx, READS.holder, READS)], answer: [undefined, undefined] },
  restReading: { call: (tx) => store.restReading(tx, READS, new Date('2030-01-01'), [HOME_PAGE]), answer: undefined },
  endReading: { call: (tx) => store.endReading(tx, WEBSITE, 2, { state: 'done' }, at), answer: false },
  restsOf: { call: (tx) => store.restsOf(tx, READS), answer: null },
  holdOpenReadings: { call: (tx) => store.holdOpenReadings(tx, 'rules'), answer: undefined },
  keepReadFiles: { call: (tx) => store.keepReadFiles(tx, WEBSITE, new Date('2031-01-01')), answer: undefined },
  pagesBesideBase: { call: (tx) => store.pagesBesideBase(tx, BASE, { id: WEBSITE, changedAt: at }), answer: [] },
  beginPages: { call: (tx) => store.beginPages(tx, WEBSITE, 3, { starts: [], again: [{ address: HOME_PAGE, isKnown: true }] }), answer: undefined },
  nextPages: { call: (tx) => store.nextPages(tx, WEBSITE, 2, 10), answer: [] },
  savePage: { call: (tx) => store.savePage(tx, READS, NEXT_PAGE, { said: 'gone' }, { links: [{ address: 'https://help.example.com/mine', depth: 1 }], most: 10, deepest: 4, until: at }), answer: false },
  reportPages: { call: (tx) => store.reportPages(tx, WEBSITE, [{ address: HOME_PAGE, group: 'gone', why: null, sameAs: null, missed: 1, change: null, isBrought: true }], [NEXT_PAGE]), answer: undefined },
  listPages: { call: (tx) => store.listPages(tx, WEBSITE), answer: [] },
  countPages: { call: (tx) => store.countPages(tx, WEBSITE), answer: { groups: {}, marked: 0 } },
  leaveRemovedOut: { call: (tx) => store.leaveRemovedOut(tx, 'rules', 3, PERSON, at), answer: undefined },
  erasePage: { call: (tx) => store.erasePage(tx, 'rules', HOME_PAGE, PERSON, at), answer: undefined },
  takePagesAgain: { call: (tx) => store.takePagesAgain(tx, WEBSITE, ['https://help.example.com/out']), answer: [] },
  sourcesOfDocuments: { call: (tx) => store.sourcesOfDocuments(tx, BASE, ['rule']), answer: new Map() },
  namesOfSource: { call: (tx) => store.namesOfSource(tx, BASE, WEBSITE), answer: [] },
  // source-listings.ts
  markerOfSource: { call: (tx) => store.markerOfSource(tx, PLACE), answer: null },
  getListing: { call: (tx) => store.getListing(tx, PLACE, 1), answer: null },
  takeMarkers: { call: (tx) => store.takeMarkers(tx, { ...OLD_KEY, after: null }), answer: [] },
  putMarker: { call: async (tx) => [await store.putMarker(tx, { source: PLACE, number: 0, ciphertext: new Uint8Array([9]), keyId: 'mine' }), await store.putMarker(tx, { source: PLACE, number: 1, ciphertext: new Uint8Array([9]), keyId: 'mine' })], answer: [undefined, undefined] },
  beginListing: { call: (tx) => store.beginListing(tx, READS_PLACE, { listing: NEXT_LISTING, marker: null, isFull: true }, at), answer: false },
  saveListed: { call: (tx) => store.saveListed(tx, READS_PLACE, { listing: NEXT_LISTING, files: [], gone: [NAMED_THERE], marker: null, isLast: true }, at), answer: false },
  filesThere: { call: (tx) => store.filesThere(tx, PLACE), answer: [] },
  wantFiles: { call: (tx) => store.wantFiles(tx, READS_PLACE, [{ address: NAMED_THERE, title: 'Mine', url: null, folder: null, said: 'same', why: null, mark: 'mine', isSharedAnew: true }], { isCut: true }, at), answer: false },
  filesToRead: { call: (tx) => store.filesToRead(tx, PLACE, 1, 10), answer: [] },
  saveFileRead: { call: (tx) => store.saveFileRead(tx, READS_PLACE, NAMED_THERE, { said: 'gone', why: 'not_found' }, at), answer: false },
  rightsFrom: { call: (tx) => store.rightsFrom(tx, PLACE, new Date('2030-01-01')), answer: undefined },
  setAddresses: { call: (tx) => store.setAddresses(tx, BASE, PLACE), answer: 0 },
  begunBefore: { call: (tx) => store.begunBefore(tx, WEBSITE, 2), answer: null },
  // source-news.ts
  newsIsDue: { call: (tx) => store.newsIsDue(tx, LONG_AFTER), answer: { tend: false, watch: false, look: false } },
  addMissingNews: { call: (tx) => store.addMissingNews(tx, at), answer: undefined },
  tendNews: { call: (tx) => store.tendNews(tx, PLACE, at), answer: 'refused' },
  takeDueLooks: { call: (tx) => store.takeDueLooks(tx, LONG_AFTER, LONG_AFTER, 10), answer: [] },
  endNewsLook: { call: (tx) => store.endNewsLook(tx, PLACE, { claimed: 10, isDone: true, next: null }, at), answer: undefined },
  setMark: { call: (tx) => store.setMark(tx, PLACE, { bytes: new Uint8Array([9]), keyId: 'mine' }), answer: undefined },
  newsAfterReading: { call: (tx) => store.newsAfterReading(tx, PLACE, 1, 'failed', at), answer: undefined },
  noteRightsChanged: { call: (tx) => store.noteRightsChanged(tx, PLACE, { rights: 3, groups: 1, reading: 1 }, at), answer: undefined },
  takeSourcesToTend: { call: (tx) => store.takeSourcesToTend(tx, LONG_AFTER, LONG_AFTER, 10), answer: [] },
  setWatchOfSource: { call: (tx) => store.setWatchOfSource(tx, PLACE, { watch: null, why: 'off', again: null }, at), answer: undefined },
  // the same place of the same connection is another one in another area
  watchOf: { call: async (tx, ids) => (await store.watchOf(tx, WATCHED, at)) === ids.watchId, answer: false },
  takeDueWatches: { call: (tx) => store.takeDueWatches(tx, LONG_AFTER, LONG_AFTER, 10), answer: [] },
  setNextWatch: { call: (tx, ids) => store.setNextWatch(tx, ids.watchId, { claimed: at, next: LONG_AFTER }), answer: undefined },
  setWatchState: { call: (tx, ids) => store.setWatchState(tx, ids.watchId, { state: 'none', why: 'mine' }, LONG_AFTER), answer: undefined },
  addChannel: { call: (tx, ids) => store.addChannel(tx, ids.watchId, { ...CHANNEL, id: '01950000-0000-7000-8000-0000000000fe' }, at), answer: 'refused' },
  noteChannel: { call: (tx) => store.noteChannel(tx, CHANNEL.id, { there: 'mine', aboutThere: null, endsAt: LONG_AFTER }), answer: false },
  leaveChannels: { call: (tx, ids) => store.leaveChannels(tx, ids.watchId, null, at), answer: undefined },
  dropChannel: { call: (tx) => store.dropChannel(tx, CHANNEL.id), answer: undefined },
  dropWatch: { call: (tx, ids) => store.dropWatch(tx, ids.watchId), answer: false },
  getChannel: { call: (tx) => store.getChannel(tx, CHANNEL.id), answer: null },
  hearNotices: { call: (tx, ids) => store.hearNotices(tx, { id: CHANNEL.id, watch: ids.watchId }, { there: 'mine', aboutThere: null, notices: [{ what: 'change', number: 1, id: null }] }, at), answer: false },
  refuseNotice: { call: (tx, ids) => store.refuseNotice(tx, ids.watchId), answer: undefined },
  doubtWatchOf: { call: (tx) => store.doubtWatchOf(tx, PLACE, at), answer: undefined },
  askWatchAgain: { call: (tx) => store.askWatchAgain(tx, PLACE, at), answer: 'refused' },
  newsNow: { call: (tx) => store.newsNow(tx, BASE.id), answer: [] },
  broughtByReadings: { call: (tx) => store.broughtByReadings(tx, BASE, PLACE, [1], null), answer: new Map() },
  // source-nodes.ts
  storeNodes: { call: (tx) => store.storeNodes(tx, PLACE, NEXT_LISTING, [{ id: 'page', kind: 'page', parentId: null, name: 'Mine' }]), answer: undefined },
  knownNodes: { call: (tx) => store.knownNodes(tx, PLACE, LISTING, ['page']), answer: new Set() },
  nodesToAsk: { call: (tx) => store.nodesToAsk(tx, PLACE, LISTING, 10), answer: [] },
  lastDayTold: { call: (tx) => store.lastDayTold(tx, 'findings', '2100-01-01'), answer: null },
  lastKnownNodes: { call: (tx) => store.lastKnownNodes(tx, PLACE, ['page']), answer: new Map() },
  nodesBelow: { call: (tx) => store.nodesBelow(tx, PLACE, LISTING, 'page'), answer: [] },
  keepNodesBelow: { call: (tx) => store.keepNodesBelow(tx, PLACE, NEXT_LISTING, 'page', 'other'), answer: undefined },
  dropNodes: { call: async (tx) => [await store.dropNodes(tx, PLACE, { ids: ['page'] }), await store.dropNodes(tx, PLACE, { below: 'page' })], answer: [undefined, undefined] },
  chooseNodes: { call: (tx) => store.chooseNodes(tx, PLACE, NEXT_LISTING, { of: 'all' }), answer: 0 },
  dropOldAttachments: { call: (tx) => store.dropOldAttachments(tx, PLACE, NEXT_LISTING), answer: undefined },
  chosenPages: { call: (tx) => store.chosenPages(tx, PLACE, '', 10), answer: [] },
  chosenAmong: { call: (tx) => store.chosenAmong(tx, PLACE, ['page']), answer: new Set() },
  chosenNodes: { call: (tx) => store.chosenNodes(tx, PLACE, '', 10), answer: [] },
  nodeOf: { call: (tx) => store.nodeOf(tx, PLACE, 'page'), answer: null },
  addressesOfPages: { call: (tx) => store.addressesOfPages(tx, PLACE, ['Page']), answer: new Map() },
  foldersOfSource: { call: (tx) => store.foldersOfSource(tx, PLACE), answer: [] },
  foldersAmong: { call: (tx) => store.foldersAmong(tx, PLACE, ['folder']), answer: new Set() },
  dropOldFolders: { call: (tx) => store.dropOldFolders(tx, PLACE, NEXT_LISTING), answer: undefined },
  // source-readers.ts
  saveReadersThere: { call: (tx) => store.saveReadersThere(tx, PLACE, [{ ...PERSON_THERE, address: 'mine' }], at).then(() => 'saved'), answer: 'refused' },
  saveGroupsThere: { call: (tx, ids) => store.saveGroupsThere(tx, PLACE, [{ group: ids.groupThere, members: [], askedAt: at, why: 'unread' }]), answer: 0 },
  peopleKnownSince: { call: (tx) => store.peopleKnownSince(tx, PLACE, ['person'], new Date(0)), answer: new Set() },
  groupsNow: { call: (tx) => store.groupsNow(tx, PLACE, ['group']), answer: new Map() },
  saveReaderSets: { call: (tx, ids) => store.saveReaderSets(tx, PLACE, new Map([['smine', [[ids.groupThere]]]])), answer: 'refused' },
  saveRights: { call: (tx) => store.saveRights(tx, BASE, PLACE, [{ address: NAMED_THERE, readers: null, why: null, at }]), answer: 0 },
  filesWithoutRights: { call: (tx) => store.filesWithoutRights(tx, PLACE, ['sharepoint:mine']), answer: [] },
  closedFiles: { call: (tx) => store.closedFiles(tx, PLACE, 1, at, 10), answer: [] },
  filesOfOldGroups: { call: (tx) => store.filesOfOldGroups(tx, PLACE, 1, at, 10), answer: [] },
  markShared: { call: (tx) => store.markShared(tx, PLACE, LISTING, ['folder']), answer: undefined },
  filesToAskRights: { call: (tx) => store.filesToAskRights(tx, PLACE, 1, { from: at, isAll: true, after: 0, limit: 10 }), answer: [] },
  filesWithOldRights: { call: (tx) => store.filesWithOldRights(tx, PLACE, new Date('2030-01-01'), 10), answer: [] },
  takeOldRights: { call: (tx) => store.takeOldRights(tx, new Date('2030-01-01'), new Date('2030-01-02')), answer: null },
  setOldRights: { call: (tx) => store.setOldRights(tx, PLACE, new Date('2030-01-01')), answer: undefined },
  setReadersOfSource: { call: (tx) => store.setReadersOfSource(tx, BASE, PLACE, ['person:mine']), answer: undefined },
  openToAll: { call: (tx) => store.openToAll(tx, BASE, PLACE), answer: undefined },
  dropUnusedReaders: { call: (tx) => store.dropUnusedReaders(tx, PLACE), answer: undefined },
  sourcesWithRights: { call: (tx) => store.sourcesWithRights(tx, 'rules'), answer: [] },
  readersThere: { call: (tx) => store.readersThere(tx, [{ source: PLACE, digest: 'address' }], new Date(0)), answer: [] },
  rightsToLookAt: { call: (tx) => store.rightsToLookAt(tx, 'rules', [NAMED_THERE], new Date('2030-01-01')), answer: [] },
  hiddenThere: { call: (tx) => store.hiddenThere(tx, BASE, [NAMED_THERE], ['there:1']), answer: new Set([NAMED_THERE]) },
  // knowledge-facts.ts
  getFactMap: { call: (tx) => store.getFactMap(tx, 'rules', { holds: true }), answer: null },
  // an area without this base cannot have its kinds either
  setFactMap: { call: (tx) => store.setFactMap(tx, BASE, { kinds: [], links: [], trusted: [], version: 1, by: PERSON }, at), answer: false },
  countByLink: { call: (tx) => store.countByLink(tx, 'rules'), answer: new Map() },
  countCallsAtWork: { call: (tx, { runId }) => store.countCallsAtWork(tx, runId), answer: { calls: 0, unsaid: 0 } },
  putThings: { call: async (tx) => (await store.putThings(tx, 'rules', [NAMES[0]], at))(NAMES[0]), answer: 'refused' },
  proposePairs: { call: (tx, ids) => store.proposePairs(tx, 'rules', [[ids.thing, ids.otherThing]]), answer: 'refused' },
  addFacts: { call: (tx, ids) => store.addFacts(tx, 'rules', RULE, [{ ...SAID, from: ids.thing, to: ids.otherThing }], { reading: null, rule: null }, at), answer: 'refused' },
  readFacts: { call: (tx, ids) => store.readFacts(tx, READER, [ids.fact]), answer: [] },
  countFacts: { call: (tx) => store.countFacts(tx, READER), answer: { approved: 0, draft: 0, gone: 0 } },
  loadWhole: { call: async (tx) => [await store.loadWhole(tx, READER, { confirmed: 'all' }, { most: 10 }), await store.loadWhole(tx, READER, { confirmed: 'all' }, { most: 10, inOrder: true })], answer: [{ facts: [], things: [], isPart: false }, { facts: [], things: [], isPart: true }] },
  listFacts: { call: (tx) => store.listFacts(tx, READER, { confirmed: 'all' }, { after: null, limit: 10 }), answer: [] },
  countListed: { call: (tx) => store.countListed(tx, READER, { confirmed: 'all' }), answer: 0 },
  namesById: { call: (tx, ids) => store.namesById(tx, 'rules', [ids.thing, ids.otherThing]), answer: new Map() },
  documentsOfFacts: { call: (tx, ids) => store.documentsOfFacts(tx, 'rules', [ids.fact]), answer: new Map() },
  orderedByName: { call: async (tx) => [await store.orderedByName(tx, 'rules'), await store.orderedByName(tx, 'rules', { find: 'n' })], answer: [[], []] },
  listWaitingDocuments: { call: (tx) => store.listWaitingDocuments(tx, READER, { after: null, limit: 10 }), answer: [] },
  listFactsOfDocument: { call: (tx) => store.listFactsOfDocument(tx, READER, RULE, { states: ['approved', 'draft'], after: null, limit: 10 }), answer: [] },
  decideFacts: { call: (tx, ids) => store.decideFacts(tx, READER, [ids.fact], { was: 'approved', is: 'refused', by: PERSON }, at), answer: [] },
  getThing: { call: (tx, ids) => store.getThing(tx, READER, ids.thing), answer: null },
  listThings: { call: (tx) => store.listThings(tx, READER, { find: null, kind: null, after: null, limit: 10 }), answer: [] },
  thingsWithKeys: { call: (tx) => store.thingsWithKeys(tx, READER, NAMES, 10), answer: [] },
  factsAround: { call: (tx, ids) => store.factsAround(tx, READER, ids.thing, { each: 5 }), answer: { facts: [], counts: [] } },
  otherFacts: { call: (tx, ids) => store.otherFacts(tx, READER, { link: 'near', side: 'from', things: [ids.thing], limit: 5 }), answer: [] },
  listPairs: { call: (tx) => store.listPairs(tx, READER, 'open', { after: null, limit: 10 }), answer: [] },
  countPairs: { call: (tx) => store.countPairs(tx, READER, 'open'), answer: 0 },
  undecidedOf: { call: (tx, ids) => store.undecidedOf(tx, READER, [ids.thing]), answer: new Set() },
  decidePair: { call: (tx, ids) => store.decidePair(tx, 'rules', [ids.thing, ids.otherThing], { was: 'open', is: 'same', by: PERSON }, at), answer: false },
  renameThing: { call: (tx, ids) => store.renameThing(tx, 'rules', ids.thing, { name: 'Mine', key: 'mine', loose: 'mine' }, PERSON, at), answer: 'gone' },
  dropThings: { call: (tx) => store.dropThings(tx, 'rules', null), answer: 0 },
  // fact-graphs.ts
  listFactGraphs: { call: async (tx) => [await store.listFactGraphs(tx), await store.listFactGraphs(tx, 'rules')], answer: [[], []] },
  getFactGraph: { call: (tx) => store.getFactGraph(tx, FACT_GRAPH.id), answer: null },
  lockBases: { call: (tx) => store.lockBases(tx), answer: undefined },
  lockFactGraphsOf: { call: (tx) => store.lockFactGraphsOf(tx, 'rules'), answer: undefined },
  addFactGraph: { call: (tx) => store.addFactGraph(tx, { ...FACT_GRAPH, id: '01950000-0000-7000-8000-00000000000f' }, at), answer: undefined },
  deleteFactGraph: { call: (tx) => store.deleteFactGraph(tx, FACT_GRAPH.id), answer: undefined },
  takeFactGraph: { call: (tx) => store.takeFactGraph(tx, FACT_GRAPH.id, { holder: 'mine', at: new Date('2031-01-01'), until: new Date('2032-01-01') }), answer: null },
  holdFactGraph: { call: (tx) => store.holdFactGraph(tx, FACT_GRAPH.id, WRITES, new Date('2031-01-01')), answer: null },
  letGoFactGraphs: { call: async (tx) => [await store.letGoFactGraphs(tx, WRITES), await store.letGoFactGraphs(tx, WRITES, FACT_GRAPH.id)], answer: [undefined, undefined] },
  setFactGraphState: { call: (tx) => store.setFactGraphState(tx, FACT_GRAPH.id, 'goes', at, { by: PERSON, reason: 'Mine.', replaces: null }), answer: undefined },
  factGraphIsGone: { call: (tx) => store.factGraphIsGone(tx, FACT_GRAPH.id, at), answer: undefined },
  sayHowFactGraphIs: { call: (tx) => store.sayHowFactGraphIs(tx, FACT_GRAPH.id, { problem: 'Mine.', nextAt: at }), answer: undefined },
  hurryFactGraphs: { call: (tx) => store.hurryFactGraphs(tx, 'rules'), answer: undefined },
  factGraphIsCounted: { call: (tx) => store.factGraphIsCounted(tx, FACT_GRAPH.id, { nodes: 1, relations: 1 }, at), answer: undefined },
  writeAllFacts: { call: (tx) => store.writeAllFacts(tx, FACT_GRAPH, ['near']), answer: undefined },
  nameFactGraph: { call: (tx) => store.nameFactGraph(tx, FACT_GRAPH, { ...CALLED, all: 'Mine' }, at), answer: undefined },
  findForgotten: { call: (tx) => store.findForgotten(tx, FACT_GRAPH, ['near']), answer: 0 },
  nextGraphChanges: { call: (tx) => store.nextGraphChanges(tx, FACT_GRAPH.id, 10), answer: [] },
  addGraphChanges: { call: (tx, ids) => store.addGraphChanges(tx, FACT_GRAPH.id, [{ what: 'thing', id: ids.thing, isForced: true }]), answer: 'refused' },
  countGraphChanges: { call: (tx) => store.countGraphChanges(tx, FACT_GRAPH.id), answer: 0 },
  factsToWrite: { call: (tx, ids) => store.factsToWrite(tx, 'rules', [ids.fact], ['near']), answer: new Map() },
  thingsToWrite: { call: (tx, ids) => store.thingsToWrite(tx, 'rules', [ids.thing], ['near']), answer: { rootOf: new Map(), things: new Map() } },
  readGraphItems: { call: (tx, ids) => store.readGraphItems(tx, FACT_GRAPH.id, 'thing', [ids.thing]), answer: new Map() },
  graphItemsAfter: { call: (tx) => store.graphItemsAfter(tx, FACT_GRAPH.id, 'thing', '0', 10), answer: [] },
  countGraphItems: { call: (tx) => store.countGraphItems(tx, FACT_GRAPH.id), answer: { things: 0, facts: 0 } },
  countFactsToLie: { call: (tx) => store.countFactsToLie(tx, 'rules', ['near']), answer: 0 },
  noteGraphPlans: { call: (tx, ids) => store.noteGraphPlans(tx, FACT_GRAPH.id, [{ what: 'thing', id: ids.thing, called: 'Mine', from: null, to: null }]), answer: 'refused' },
  itemsBeside: { call: (tx, ids) => store.itemsBeside(tx, FACT_GRAPH.id, [ids.thing]), answer: [] },
  typesOfGraph: { call: (tx) => store.typesOfGraph(tx, FACT_GRAPH.id), answer: [] },
  noteGraphDone: { call: (tx, ids) => store.noteGraphDone(tx, FACT_GRAPH.id, { written: [], removed: [{ what: 'thing', id: ids.thing }, { what: 'fact', id: ids.fact }], changes: ['1', '2', '3', '4', '5'], differences: [], next: [] }, at), answer: undefined },
  noteDifferences: { call: (tx, ids) => store.noteDifferences(tx, FACT_GRAPH.id, [{ what: 'thing', id: ids.thing, kind: 'gone', theirs: null }], at), answer: 'refused' },
  dropDifferences: { call: (tx, ids) => store.dropDifferences(tx, FACT_GRAPH.id, 'fact', [ids.fact]), answer: undefined },
  forgetGraphItem: { call: (tx, ids) => store.forgetGraphItem(tx, FACT_GRAPH.id, 'fact', [ids.fact]), answer: undefined },
  differencesOf: { call: (tx, ids) => store.differencesOf(tx, FACT_GRAPH.id, 'fact', [ids.fact]), answer: new Map() },
  listDifferences: { call: (tx) => store.listDifferences(tx, FACT_GRAPH.id, { after: null, limit: 10 }), answer: [] },
  countDifferences: { call: (tx) => store.countDifferences(tx, FACT_GRAPH.id), answer: 0 },
  readyFactGraph: { call: (tx) => store.readyFactGraph(tx, { base: 'rules', place: FACT_GRAPH.place, edition: 1, names: CALLED }), answer: null },
  countGone: { call: (tx, ids) => store.countGone(tx, READER, { link: 'near', isBack: false }, [ids.thing]), answer: 0 },
  namesTold: { call: (tx, ids) => store.namesTold(tx, READER, [ids.thing]), answer: [] },
  namesToTry: { call: (tx) => store.namesToTry(tx, 'rules', 'part', 10), answer: [] },
  thingsNamed: { call: (tx) => store.thingsNamed(tx, READER, 'part', ['p-20']), answer: new Map() },
  // knowledge-records.ts. An area without this base cannot have its kinds either
  addRecordKind: { call: (tx) => store.addRecordKind(tx, { ...RECORD_KIND, id: '01950000-0000-7000-8000-00000000001f', at }), answer: 'refused' },
  getRecordKind: { call: (tx) => store.getRecordKind(tx, 'rules', RECORD_KIND.id), answer: null },
  listRecordKinds: { call: (tx) => store.listRecordKinds(tx, 'rules'), answer: [] },
  removeRecordKind: { call: (tx) => store.removeRecordKind(tx, 'rules', RECORD_KIND.id), answer: false },
  lookAgain: { call: (tx) => store.lookAgain(tx, 'rules', RECORD_KIND.id, { at, madeBy: 'me' }), answer: false },
  takeRecordKind: { call: (tx) => store.takeRecordKind(tx, RULE, new Date('2031-01-01'), new Date('2031-01-02')), answer: null },
  holdRecordKind: { call: (tx) => store.holdRecordKind(tx, RECORD_KIND.id, COMPARES, new Date('2031-01-01')), answer: false },
  letGoRecordKinds: { call: (tx) => store.letGoRecordKinds(tx, COMPARES), answer: undefined },
  noteRecordKind: { call: (tx) => store.noteRecordKind(tx, RECORD_KIND.id, COMPARES, { space: '2'.repeat(64), listMark: 'f'.repeat(64), version: 1, records: 1, at, nextAt: at }), answer: false },
  noteRecordProblem: { call: (tx) => store.noteRecordProblem(tx, RECORD_KIND.id, COMPARES, { problem: 'away', at, nextAt: at, forgets: true }), answer: undefined },
  forgetRecords: { call: (tx) => store.forgetRecords(tx, RECORD_KIND.id), answer: undefined },
  documentsToMatch: { call: (tx) => store.documentsToMatch(tx, { shelf: SHELF, version: 1, since: null, after: '00000000-0000-0000-0000-000000000000', limit: 10, mostLetters: 1000 }), answer: [] },
  putDocumentRecords: { call: (tx) => store.putDocumentRecords(tx, RECORD_KIND.id, [RULE], [NAMED]), answer: undefined },
  recordsInDocuments: { call: (tx) => store.recordsInDocuments(tx, [RULE], [SPACE]), answer: [] },
  spacesOfBase: { call: (tx) => store.spacesOfBase(tx, 'rules'), answer: [] },
  askedNames: { call: (tx) => store.askedNames(tx, 'rules', { readers: null, after: '0', limit: 10 }), answer: [] },
  getNamed: { call: (tx, ids) => store.getNamed(tx, 'rules', ids.askedRecord), answer: null },
  decideNamed: { call: (tx, ids) => store.decideNamed(tx, ids.askedRecord, { mark: MARK, sealed: new Uint8Array([8]), keyId: 'k1', by: 'me', at }), answer: false },
  askNamedAgain: { call: (tx, ids) => store.askNamedAgain(tx, ids.askedRecord), answer: false },
  sureRecords: { call: (tx) => store.sureRecords(tx, RECORD_KIND.id, { after: '0', limit: 10, onlyDecided: false }), answer: [] },
  dropNamed: { call: (tx, ids) => store.dropNamed(tx, [ids.sureRecord, ids.askedRecord]), answer: undefined },
  takeNamed: { call: (tx) => store.takeNamed(tx, { ...OLD_KEY, after: '0' }), answer: [] },
  putNamed: { call: (tx, ids) => store.putNamed(tx, { id: ids.sureRecord, kind: RECORD_KIND.id, space: SPACE, isSure: true, mark: 'e'.repeat(64), saidMark: 'e'.repeat(64), ciphertext: new Uint8Array([9]), keyId: 'k2' }), answer: undefined },
  // knowledge-fact-paths.ts
  endAfter: { call: (tx) => store.endAfter(tx, 5_000), answer: undefined },
  stepForward: { call: (tx, ids) => store.stepForward(tx, READER, { link: 'near', isBack: false }, [ids.thing], 10), answer: { reached: [], gone: 0 } },
  stepBack: { call: (tx, ids) => store.stepBack(tx, READER, { link: 'near', isBack: false }, [ids.otherThing], [ids.thing]), answer: [] },
  namesOfThings: { call: (tx, ids) => store.namesOfThings(tx, [ids.thing], 10), answer: [] },
  // knowledge-fact-readings.ts
  countToRead: { call: (tx) => store.countToRead(tx, BASE, ALL_DOCUMENTS, ['all']), answer: [] },
  beginFactReading: { call: (tx) => store.beginFactReading(tx, BASE, ALL_DOCUMENTS, { reader: ['all'], mostUsd: 1, madeBy: BY_PERSON }, at), answer: 'refused' },
  getFactReading: { call: (tx) => store.getFactReading(tx, 'rules', 1, { holds: true }), answer: null },
  listFactReadings: { call: (tx) => store.listFactReadings(tx, 'rules', 5), answer: [] },
  takeFactReading: { call: (tx) => store.takeFactReading(tx, 'mine', new Date('2030-01-01'), new Date('2030-01-02')), answer: null },
  holdFactReading: { call: (tx) => store.holdFactReading(tx, FACTS_READ, 'their program', new Date('2030-01-01')), answer: false },
  letGoFactReadings: { call: (tx) => store.letGoFactReadings(tx, 'their program'), answer: undefined },
  restFactReading: { call: (tx) => store.restFactReading(tx, FACTS_READ, 'their program', new Date('2030-01-01')), answer: null },
  pauseFactReading: { call: (tx) => store.pauseFactReading(tx, FACTS_READ, 'person'), answer: false },
  resumeFactReading: { call: (tx) => store.resumeFactReading(tx, FACTS_READ, 5), answer: false },
  endFactReading: { call: (tx) => store.endFactReading(tx, FACTS_READ, 'stopped', at), answer: false },
  holdReadingMoney: { call: (tx) => store.holdReadingMoney(tx, FACTS_READ, 'their program', '0.1'), answer: false },
  settleReadingMoney: { call: (tx) => store.settleReadingMoney(tx, FACTS_READ, { held: '0.1', spent: '0.1', calls: 1, inputTokens: 1, outputTokens: 1 }), answer: undefined },
  nextDocuments: { call: (tx) => store.nextDocuments(tx, FACTS_READ, [], 10), answer: [] },
  partsAfter: { call: (tx) => store.partsAfter(tx, HANDBOOK, 0, 10), answer: [] },
  tryDocument: { call: (tx) => store.tryDocument(tx, FACTS_READ, RULE), answer: undefined },
  notePartRead: { call: (tx) => store.notePartRead(tx, FACTS_READ, 'their program', { document: RULE, from: 0, to: 1, isLast: true, found: 1, approved: 0, known: 0, dropped: 0, isKeptBack: false, isUnread: false }, new Date('2030-01-01')), answer: false },
  countAllFacts: { call: (tx) => store.countAllFacts(tx, 'rules'), answer: 0 },
  takeToCompare: { call: (tx) => store.takeToCompare(tx, 'mine', new Date('2030-01-01'), new Date('2030-01-02')), answer: null },
  letGoComparing: { call: (tx) => store.letGoComparing(tx, 'their program'), answer: undefined },
  noteCompared: { call: (tx) => store.noteCompared(tx, 'rules', 'their program', 1), answer: false },
  listToCompare: { call: (tx) => store.listToCompare(tx, { base: 'rules', shelf: BASE_SHELF, version: 1, compared: 0 }, 10), answer: [] },
  // nothing has facts here, so nothing has to be compared
  isCompared: { call: (tx) => store.isCompared(tx, 'rules', 1), answer: true },
  factsToCompare: { call: (tx) => store.factsToCompare(tx, RULE, '0', 10), answer: [] },
  carryFacts: { call: (tx, ids) => store.carryFacts(tx, RULE, [{ id: ids.fact, part: 1, place: '' }], [ids.fact], at), answer: undefined },
  noteDocumentCompared: { call: (tx) => store.noteDocumentCompared(tx, 'rules', { document: RULE, before: RULE }, { still: 1, gone: 0 }, at), answer: 'refused' },
  // knowledge-groups.ts
  basesByLabel: { call: (tx) => store.basesByLabel(tx), answer: new Map() },
  getChoosing: { call: (tx) => store.getChoosing(tx, { holds: true }), answer: store.USUAL_CHOOSING },
  setChoosing: { call: (tx) => store.setChoosing(tx, { by: 'model', mostUsd: '3' }, 'p', at), answer: undefined },
  choosingCostOf: { call: (tx) => store.choosingCostOf(tx, '2026-12-05'), answer: { usd: '0', choices: 0 } },
  holdChoosingMoney: { call: (tx) => store.holdChoosingMoney(tx, '2026-12-05', '1', '1'), answer: true },
  settleChoosingMoney: { call: (tx) => store.settleChoosingMoney(tx, '2026-12-05', '1', '0'), answer: undefined },
  questionsOfBases: { call: (tx) => store.questionsOfBases(tx, ['rules'], 10), answer: [] },
  // the question is theirs
  addGroupMeasurement: { call: (tx, ids) => store.addGroupMeasurement(tx, GROUP_MEASURED, [{ question: ids.questionId, base: 'rules' }], at), answer: 'refused' },
  getGroupMeasurement: { call: (tx, ids) => store.getGroupMeasurement(tx, ids.groupMeasurementId), answer: null },
  listGroupMeasurements: { call: (tx) => store.listGroupMeasurements(tx, '#service', 10), answer: [] },
  takeGroupMeasurement: { call: (tx) => store.takeGroupMeasurement(tx, 'mine', new Date('2030-01-01'), new Date('2030-01-02')), answer: null },
  holdGroupMeasurement: { call: (tx, ids) => store.holdGroupMeasurement(tx, ids.groupMeasurementId, 'their program', new Date('2030-01-01')), answer: false },
  letGoGroupMeasurements: { call: (tx) => store.letGoGroupMeasurements(tx, 'their program', at), answer: undefined },
  endGroupMeasurement: { call: (tx, ids) => store.endGroupMeasurement(tx, ids.groupMeasurementId, 'stopped', at), answer: false },
  forgetGroupMeasurements: { call: (tx) => store.forgetGroupMeasurements(tx, '#service', 0), answer: undefined },
  listGroupUnmeasured: { call: (tx, ids) => store.listGroupUnmeasured(tx, ids.groupMeasurementId, 10), answer: [] },
  setGroupMeasured: { call: (tx, ids) => store.setGroupMeasured(tx, ids.groupMeasurementId, { ...GROUP_FOUND, question: ids.questionId }), answer: undefined },
  dropGroupMeasured: { call: (tx, ids) => store.dropGroupMeasured(tx, ids.groupMeasurementId, ids.questionId), answer: undefined },
  listGroupMeasured: { call: (tx, ids) => store.listGroupMeasured(tx, [ids.groupMeasurementId]), answer: [] },
  // knowledge-measurements.ts
  addMeasurement: { call: (tx) => store.addMeasurement(tx, 'rules', MEASURES, at), answer: 'refused' },
  getMeasurement: { call: (tx) => store.getMeasurement(tx, 'rules', 1), answer: null },
  listMeasurements: { call: (tx) => store.listMeasurements(tx, 'rules'), answer: [] },
  modelThatAnswers: { call: (tx) => store.modelThatAnswers(tx, BASE_SHELF, 'made-up'), answer: null },
  getMeasurementOfMessage: { call: (tx, ids) => store.getMeasurementOfMessage(tx, ids.measurementId), answer: null },
  listWorse: { call: (tx) => store.listWorse(tx, ['rules']), answer: new Map() },
  isVersionMeasured: { call: (tx) => store.isVersionMeasured(tx, 'rules', { version: 1, model: null }), answer: false },
  countWithoutVectors: { call: (tx) => store.countWithoutVectors(tx, { shelf: SHELF, edition: 1, model: 'm' }, 10), answer: 0 },
  listToMeasure: { call: (tx) => store.listToMeasure(tx, { quietSince: new Date('2030-01-01'), model: 'm' }), answer: [] },
  takeMeasurement: { call: (tx) => store.takeMeasurement(tx, 'mine', new Date('2030-01-01'), new Date('2030-01-02')), answer: null },
  holdMeasurement: { call: (tx) => store.holdMeasurement(tx, 'rules', 2, 'their program', new Date('2030-01-01')), answer: false },
  letGoMeasurements: { call: (tx) => store.letGoMeasurements(tx, 'their program', at), answer: undefined },
  hurryMeasurement: { call: (tx) => store.hurryMeasurement(tx, 'rules', 2), answer: undefined },
  endMeasurement: { call: (tx) => store.endMeasurement(tx, 'rules', 2, { state: 'stopped' }, at), answer: false },
  forgetMeasurements: { call: (tx) => store.forgetMeasurements(tx, 'rules', 0), answer: 0 },
  listUnmeasured: { call: (tx) => store.listUnmeasured(tx, 'rules', 2, { ways: 1, madeAt: new Date('2030-01-01') }, 10), answer: [] },
  // the question is theirs, so nothing is written
  addMeasured: { call: (tx, ids) => store.addMeasured(tx, 'rules', 2, [{ ...FOUND, question: ids.questionId }]), answer: undefined },
  measureAgain: { call: (tx) => store.measureAgain(tx, 'rules', 2, at), answer: undefined },
  listMeasuredShort: { call: (tx) => store.listMeasuredShort(tx, 'rules', [1, 2]), answer: [] },
  listMeasuredOf: { call: (tx, ids) => store.listMeasuredOf(tx, 'rules', 1, [ids.questionId]), answer: [] },
  namesOfDocuments: { call: (tx) => store.namesOfDocuments(tx, [RULE]), answer: new Map() },
  getCompared: { call: (tx) => store.getCompared(tx, 'rules'), answer: null },
  setCompared: { call: (tx) => store.setCompared(tx, 'rules', [{ by: 'words' }]), answer: undefined },
  setReaders: { call: (tx) => store.setReaders(tx, BASE_SHELF, 'rule', ['role:builder']), answer: false },
  eraseDocument: { call: (tx) => store.eraseDocument(tx, BASE, 'rule'), answer: 0 },
  eraseDocumentsOfCase: { call: (tx, ids) => store.eraseDocumentsOfCase(tx, ids.caseId, at), answer: [] },
  forgetOldVersions: { call: (tx) => store.forgetOldVersions(tx, { ...BASE, inUse: 9 }, at, null), answer: 0 },
  startOfOldestRun: { call: (tx) => store.startOfOldestRun(tx), answer: null },
  vectorSupport: { call: (tx) => store.vectorSupport(tx).then(({ state }) => (state === 'ready') === HAS_VECTOR), answer: true },
  // promises.ts
  addPromise: { call: (tx, ids) => store.addPromise(tx, { ...PROMISE, id: crypto.randomUUID(), caseId: ids.caseId, runId: ids.runId }), answer: false },
  holdWanted: { call: (tx, ids) => store.holdWanted(tx, ids.runId), answer: undefined },
  addWanted: { call: (tx, ids) => store.addWanted(tx, { ...SET_DAY, id: crypto.randomUUID(), caseId: ids.caseId, runId: ids.runId }), answer: false },
  answerWanted: { call: (tx, ids) => store.answerWanted(tx, { caseId: ids.caseId, runId: ids.runId, putOffUntil: '2026-12-01', at }), answer: undefined },
  listWantedOfRuns: { call: (tx, ids) => store.listWantedOfRuns(tx, [ids.runId], PERSON), answer: [] },
  listBarePromises: { call: (tx, ids) => store.listBarePromises(tx, ids.caseId), answer: [] },
  planPromises: { call: (tx) => store.planPromises(tx, [PROMISE.id], 'attempt-of-finance'), answer: undefined },
  listDoneOfCase: { call: (tx, ids) => store.listDoneOfCase(tx, { caseId: ids.caseId, runId: ids.runId, since: new Date(0) }), answer: [] },
  listPromises: { call: async (tx) => (await Promise.all(store.PROMISE_LISTS.map((list) => store.listPromises(tx, { list, today: '2026-12-01' })))).flat(), answer: [] },
  countPromises: { call: (tx) => store.countPromises(tx, '2026-12-01'), answer: { nobody: 0, late: 0 } },
  listPromisesDue: { call: (tx) => store.listPromisesDue(tx, { from: '2026-01-01', until: '2100-01-01', today: '2026-01-01' }), answer: [] },
  getPromise: { call: (tx) => store.getPromise(tx, PROMISE.id, { hold: true }), answer: null },
  decidePromise: { call: (tx) => store.decidePromise(tx, PROMISE.id, { state: 'none', by: PERSON }, at), answer: undefined },
  forgetPromise: { call: (tx) => store.forgetPromise(tx, PROMISE.id), answer: undefined },
  listPromisedBefore: { call: (tx, ids) => store.listPromisedBefore(tx, { caseId: ids.caseId, runId: 'another', prints: ['print-of-sales'], isTalk: false, today: '2026-12-10' }), answer: [] },
  deleteOldPromises: { call: (tx) => store.deleteOldPromises(tx, { decided: new Date('2100-01-01'), done: '2100-01-01', due: '2100-01-01' }), answer: 0 },
  // letters-out.ts
  addLetterOut: { call: (tx, ids) => store.addLetterOut(tx, { ...LETTER, attemptId: ids.attemptId, runId: ids.runId, lookAt: at }), answer: undefined },
  takeLettersDue: { call: (tx) => store.takeLettersDue(tx, { now: new Date('2100-01-01'), until: new Date('2100-01-02'), limit: 50 }), answer: [] },
  askLettersLater: { call: (tx, ids) => store.askLettersLater(tx, [{ id: ids.attemptId, at }], 'no_right'), answer: undefined },
  forgetLetters: { call: (tx, ids) => store.forgetLetters(tx, [{ id: ids.attemptId, sentAt: at, prints: [...LETTER.prints] }], { hasArrived: true, at }), answer: undefined },
  letterCameBack: { call: (tx, ids) => store.letterCameBack(tx, ids.attemptId, { isLate: false, why: 'full', at, prints: [], said: new Uint8Array([1]), lookAt: null }), answer: false },
  noSuchAddressSince: { call: (tx) => store.noSuchAddressSince(tx, LETTER.prints), answer: null },
  listLettersBack: { call: async (tx) => (await Promise.all(store.LETTER_LISTS.map((list) => store.listLettersBack(tx, { list, limit: 50 })))).flat(), answer: [] },
  countLettersBack: { call: (tx) => store.countLettersBack(tx), answer: 0 },
  countLettersBackOfRuns: { call: (tx, ids) => store.countLettersBackOfRuns(tx, [ids.runId]), answer: new Map() },
  listLettersBackOfDays: { call: (tx) => store.listLettersBackOfDays(tx, { since: new Date(0), timeZone: 'Europe/Berlin' }), answer: [] },
  listNotAskedLetters: { call: (tx) => store.listNotAskedLetters(tx), answer: [] },
  getLetterBack: { call: (tx, ids) => store.getLetterBack(tx, ids.attemptId, { hold: true }), answer: null },
  decideLetter: { call: (tx, ids) => store.decideLetter(tx, ids.attemptId, 'done', PERSON, at), answer: undefined },
  deleteOldLetters: { call: (tx) => store.deleteOldLetters(tx, { before: new Date('2100-01-01') }), answer: 0 },
  // danger-reports.ts
  addDangerReport: { call: (tx, ids) => store.addDangerReport(tx, { ...DANGER, kinds: [...DANGER.kinds], id: crypto.randomUUID(), place: { caseId: ids.caseId, runId: ids.runId } }), answer: 'refused' },
  giveDangerReportsTo: { call: (tx, ids) => store.giveDangerReportsTo(tx, { from: ids.runId, to: 'run-of-finance' }), answer: undefined },
  listDangerNear: { call: (tx, ids) => store.listDangerNear(tx, { runId: ids.runId, caseId: ids.caseId, names: [] }), answer: [] },
  listDangerReports: { call: async (tx) => (await Promise.all(store.DANGER_STATES.map((state) => store.listDangerReports(tx, { state })))).flat(), answer: [] },
  listDangerReportsOf: { call: (tx) => store.listDangerReportsOf(tx, [DANGER.id]), answer: [] },
  countOpenDangers: { call: (tx) => store.countOpenDangers(tx), answer: 0 },
  getDangerReport: { call: (tx) => store.getDangerReport(tx, DANGER.id, { hold: true }), answer: null },
  decideDangerReport: { call: (tx) => store.decideDangerReport(tx, DANGER.id, { state: 'none', note: null, by: PERSON }, at), answer: undefined },
  deleteOldDangerReports: { call: (tx) => store.deleteOldDangerReports(tx, { decided: new Date('2100-01-01'), gone: new Date('2100-01-01') }), answer: 0 },
  listDangerNotRead: { call: (tx) => store.listDangerNotRead(tx), answer: [] },
  isDangerRead: { call: (tx) => store.isDangerRead(tx, 'pkg-of-sales'), answer: true },
  leaveOutOfDanger: { call: (tx) => store.leaveOutOfDanger(tx, { package: 'other-of-finance', reason: 'x', by: PERSON, at }), answer: true },
  readForDangerAgain: { call: (tx) => store.readForDangerAgain(tx, 'pkg-of-sales'), answer: false },
  // person-asks.ts
  addPersonAsk: { call: (tx, ids) => store.addPersonAsk(tx, { ...PERSON_ASK, id: crypto.randomUUID(), caseId: ids.caseId, runId: ids.runId }), answer: 'refused' },
  givePersonAsksTo: { call: (tx, ids) => store.givePersonAsksTo(tx, { from: ids.runId, to: 'run-of-finance' }), answer: undefined },
  listAskedInRun: { call: (tx, ids) => store.listAskedInRun(tx, ids.runId), answer: [] },
  listDeathsNear: { call: (tx, ids) => store.listDeathsNear(tx, { runId: ids.runId, caseId: ids.caseId }), answer: [] },
  listWantsPersonNear: { call: (tx, ids) => store.listWantsPersonNear(tx, { runId: ids.runId, caseId: ids.caseId }), answer: [] },
  listPersonAsksOf: { call: (tx) => store.listPersonAsksOf(tx, [PERSON_ASK.id]), answer: [] },
  listPersonAsks: { call: async (tx) => (await Promise.all(store.ASK_STATES.map((state) => store.listPersonAsks(tx, { state })))).flat(), answer: [] },
  countOpenAsks: { call: (tx) => store.countOpenAsks(tx), answer: { open: 0, oldest: null, oldestOn: null, since: null } },
  getPersonAsk: { call: (tx) => store.getPersonAsk(tx, PERSON_ASK.id, { hold: true }), answer: null },
  decidePersonAsk: { call: (tx) => store.decidePersonAsk(tx, PERSON_ASK.id, { state: 'none', by: PERSON }, at), answer: undefined },
  deleteOldPersonAsks: { call: (tx) => store.deleteOldPersonAsks(tx, { decided: new Date('2100-01-01'), gone: new Date('2100-01-01') }), answer: 0 },
  // person-requests.ts
  addPersonRequest: { call: (tx) => store.addPersonRequest(tx, { ...PERSON_REQUEST, laws: [...PERSON_REQUEST.laws] }), answer: { number: 1, isNew: true } },
  getPersonRequest: { call: (tx) => store.getPersonRequest(tx, 1, { hold: true }), answer: null },
  listPersonRequests: { call: async (tx) => [...await store.listPersonRequests(tx, { limit: 10 }), ...await store.listPersonRequests(tx, { state: 'over', limit: 10 })], answer: [] },
  listRequestsOfTime: { call: (tx) => store.listRequestsOfTime(tx, { from: '2020-01-01', to: '2100-01-01' }, { after: 0, limit: 10 }), answer: [] },
  listRequestsDue: { call: (tx) => store.listRequestsDue(tx, '2100-01-01'), answer: [] },
  countPersonRequests: { call: (tx) => store.countPersonRequests(tx, '2100-01-01'), answer: { open: 0, late: 0, over: 0 } },
  lawsOfNewestRequest: { call: (tx) => store.lawsOfNewestRequest(tx), answer: [] },
  changePersonRequest: { call: (tx) => store.changePersonRequest(tx, 1, { answer: 'refused' }, at), answer: undefined },
  endPersonRequest: { call: (tx) => store.endPersonRequest(tx, 1, '2026-12-04', at), answer: undefined },
  deleteOldPersonRequests: { call: (tx) => store.deleteOldPersonRequests(tx, new Date('2100-01-01')), answer: 0 },
  takePersonRequest: { call: (tx) => store.takePersonRequest(tx, 'mine', { now: new Date('2100-01-02'), until: new Date('2100-01-03') }), answer: null },
  holdPersonRequest: { call: (tx) => store.holdPersonRequest(tx, 1, 'program-of-sales', at), answer: false },
  letGoPersonRequests: { call: (tx) => store.letGoPersonRequests(tx, 'program-of-sales'), answer: undefined },
  noteRequestPlaces: { call: (tx) => store.noteRequestPlaces(tx, 1, 'program-of-sales', { mine: true }, at), answer: false },
  endRequestWork: { call: (tx) => store.endRequestWork(tx, 1, 'program-of-sales', { work: null }, at), answer: false },
  putFinds: { call: (tx) => store.putFinds(tx, 1, [FIND_OF_PERSON], at).then(() => 'put', (err: { errno?: string }) => err.errno), answer: '23503' },
  dropUnseenFinds: { call: (tx) => store.dropUnseenFinds(tx, 1, 'memory', new Date('2100-01-01')), answer: 0 },
  listFinds: { call: (tx) => store.listFinds(tx, 1, { limit: 10 }), answer: [] },
  countFinds: { call: (tx) => store.countFinds(tx, 1), answer: [] },
  decideFinds: { call: (tx) => store.decideFinds(tx, 1, { place: 'memory', ids: null, as: 'stays', by: PERSON }, at), answer: 0 },
  nextFindToDelete: { call: (tx) => store.nextFindToDelete(tx, 1, new Date('2100-01-01')), answer: null },
  noteFind: { call: (tx) => store.noteFind(tx, 1, FIND_OF_PERSON, { state: 'gone', why: null, after: null }, at), answer: false },
  nextTryOfFinds: { call: (tx) => store.nextTryOfFinds(tx, 1), answer: null },
  pageMemoryTexts: { call: (tx) => store.pageMemoryTexts(tx, null, 10), answer: [] },
  pageProposalTexts: { call: (tx) => store.pageProposalTexts(tx, null, 10), answer: [] },
  deleteMemoryProposal: { call: (tx) => store.deleteMemoryProposal(tx, 'proposal-of-sales'), answer: false },
  isMemoryHeld: { call: (tx) => store.isMemoryHeld(tx, 'memory-of-sales', 1), answer: false },
  dropEmptyMemory: { call: (tx) => store.dropEmptyMemory(tx, 'memory-of-sales'), answer: undefined },
  isMemoryOutside: { call: (tx) => store.isMemoryOutside(tx, 'memory-of-sales', 1), answer: false },
  pageKeptTexts: { call: (tx) => store.pageKeptTexts(tx, null, 10), answer: [] },
  pageBaseTexts: { call: (tx) => store.pageBaseTexts(tx, null, 10), answer: [] },
  pageQuestionTexts: { call: (tx) => store.pageQuestionTexts(tx, null, 10), answer: [] },
  documentIds: { call: (tx) => store.documentIds(tx, BASE_SHELF, 'rule'), answer: [] },
  areDocumentsOutside: { call: (tx) => store.areDocumentsOutside(tx, [RULE]), answer: false },
  pageChannelPeople: { call: (tx) => store.pageChannelPeople(tx, null, 10), answer: [] },
  deleteChannelPerson: { call: (tx) => store.deleteChannelPerson(tx, 'sam-there'), answer: null },
  pageUnreadTexts: { call: (tx) => store.pageUnreadTexts(tx, null, 10), answer: [] },
  pageEventMessages: { call: (tx) => store.pageEventMessages(tx, null, 10), answer: [] },
  isEventMessageHeld: { call: (tx) => store.isEventMessageHeld(tx, 'message-of-sales'), answer: false },
  deleteEventMessage: { call: (tx) => store.deleteEventMessage(tx, 'message-of-sales'), answer: null },
  conversationOfCase: { call: (tx, ids) => store.conversationOfCase(tx, ids.caseId), answer: null },
  isTalkOutside: { call: (tx) => store.isTalkOutside(tx, TALK.id), answer: false },
  pagePeopleHere: { call: (tx) => store.pagePeopleHere(tx, null, 10), answer: [] },
  readMemoryTexts: { call: (tx) => store.readMemoryTexts(tx, 'memory-of-sales', 1), answer: [] },
  readProposalText: { call: (tx) => store.readProposalText(tx, 'proposal-of-sales'), answer: null },
  readKeptText: { call: (tx) => store.readKeptText(tx, 'last-of-sales'), answer: null },
  readDocumentTexts: { call: (tx) => store.readDocumentTexts(tx, 'rules', 'rule'), answer: [] },
  readChannelPerson: { call: (tx) => store.readChannelPerson(tx, 'sam-there'), answer: null },
  requestsOfDay: { call: (tx) => store.requestsOfDay(tx, { from: new Date(0), to: new Date('2100-01-01') }), answer: null },
  takeRequestSeals: { call: (tx) => store.takeRequestSeals(tx, { keys: ['k1'], after: null, limit: 10 }), answer: [] },
  putRequestSeal: { call: (tx) => store.putRequestSeal(tx, { number: 1, ciphertext: new Uint8Array([9]), keyId: 'k9' }), answer: undefined },
  takeFindSeals: { call: (tx) => store.takeFindSeals(tx, { keys: ['k1'], after: null, limit: 10 }), answer: [] },
  putFindSeal: { call: (tx) => store.putFindSeal(tx, { number: 1, ...FIND_OF_PERSON, ciphertext: new Uint8Array([9]), keyId: 'k9' }), answer: undefined },
  // said-no.ts
  addSaidNo: { call: (tx) => store.addSaidNo(tx, SAID_NO), answer: 1 },
  getSaidNo: { call: (tx) => store.getSaidNo(tx, 1), answer: null },
  listSaidNo: { call: (tx) => store.listSaidNo(tx, { state: 'open', prints: ['print'] }), answer: [] },
  countSaidNo: { call: (tx) => store.countSaidNo(tx), answer: { open: 0, over: 0 } },
  hasSaidNo: { call: (tx) => store.hasSaidNo(tx), answer: false },
  saidNoOf: { call: (tx) => store.saidNoOf(tx, ['print']), answer: [] },
  endSaidNo: { call: (tx) => store.endSaidNo(tx, 1, PERSON, at), answer: undefined },
  deleteOldSaidNo: { call: (tx) => store.deleteOldSaidNo(tx, new Date('2100-01-01')), answer: 0 },
  lockMessagesTo: { call: (tx) => store.lockMessagesTo(tx, ['print']), answer: undefined },
  addMessagesTo: { call: (tx, ids) => store.addMessagesTo(tx, { attemptId: ids.attemptId, prints: ['print'], answers: null, at }).then(() => 'put', (err: { errno?: string }) => err.errno), answer: '23503' },
  messagesTo: { call: (tx) => store.messagesTo(tx, { prints: ['print'], since: new Date(0), own: null }), answer: [] },
  hasAnswered: { call: (tx, ids) => store.hasAnswered(tx, { prints: ['print'], answers: ids.runId, own: null }), answer: false },
  lockLetters: { call: (tx) => store.lockLetters(tx, ['print']), answer: undefined },
  addLetterIn: { call: (tx, ids) => store.addLetterIn(tx, { runId: ids.runId, number: 9, caseId: ids.caseId, print: 'print', beside: [], way: 'way', writtenAt: at, at }).then(() => 'put', (err: { errno?: string }) => err.errno), answer: '23503' },
  listLettersLike: { call: (tx) => store.listLettersLike(tx, ['print'], { since: new Date('2000-01-01'), at }), answer: [] },
  forgetLettersIn: { call: (tx, ids) => store.forgetLettersIn(tx, [ids.runId]), answer: undefined },
  deleteOldLettersIn: { call: (tx) => store.deleteOldLettersIn(tx, new Date('2100-01-01')), answer: undefined },
  addLetterWaiting: { call: (tx, ids) => store.addLetterWaiting(tx, { runId: ids.runId, number: 9, marks: [{ mark: 'mark', isWriter: true }], writtenAt: at, at }).then(() => 'put', (err: unknown) => (err instanceof Error && err.message.includes('foreign key') ? 'not there' : Promise.reject(err))), answer: 'not there' },
  listLettersWaiting: { call: (tx, ids) => store.listLettersWaiting(tx, ['mark of a letter'], { of: ids.runId, since: new Date('2000-01-01') }), answer: [] },
  listSentSince: { call: (tx, ids) => store.listSentSince(tx, [{ runId: ids.runId, number: 0, at: new Date('2000-01-01') }]), answer: [] },
  forgetLettersWaiting: { call: (tx, ids) => store.forgetLettersWaiting(tx, [ids.runId]), answer: undefined },
  deleteOldLettersWaiting: { call: (tx) => store.deleteOldLettersWaiting(tx, new Date('2100-01-01')), answer: undefined },
  deleteOldMessagesToOne: { call: (tx) => store.deleteOldMessagesToOne(tx, new Date('2100-01-01')), answer: undefined },
  takeMarkSeals: { call: (tx) => store.takeMarkSeals(tx, { keys: ['k1'], after: null, limit: 10 }), answer: [] },
  putMarkSeal: { call: (tx) => store.putMarkSeal(tx, { number: 1, mark: 1, kind: 'email', ciphertext: new Uint8Array([9]), keyId: 'k9' }, ['print']), answer: undefined },
  listMarksOf: { call: (tx) => store.listMarksOf(tx, 1), answer: [] },
  // came-again.ts
  countCameAgain: { call: (tx, ids) => store.countCameAgain(tx, ids.caseId), answer: null },
  cameAgainOf: { call: (tx, ids) => store.cameAgainOf(tx, ids.runId), answer: null },
  readCameAgain: { call: (tx, ids) => store.readCameAgain(tx, ids.caseId, 1), answer: false },
  listCameAgain: { call: (tx, ids) => store.listCameAgain(tx, ids.caseId, 9), answer: [] },
  lookAtYesOfCase: { call: (tx, ids) => store.lookAtYesOfCase(tx, ids.caseId, at), answer: undefined },
  tellAskedOfCase: { call: (tx, ids) => store.tellAskedOfCase(tx, ids.caseId), answer: undefined },
  saidBeforeNews: { call: (tx) => store.saidBeforeNews(tx, 'given'), answer: false },
  endTimeOfCase: { call: (tx, ids) => store.endTimeOfCase(tx, ids, at), answer: false },
  // only-thanks.ts
  countThanks: { call: (tx) => store.countThanks(tx, 'daily', at), answer: undefined },
  listThanks: { call: (tx) => store.listThanks(tx), answer: [] },
  // rule-finds.ts
  addRuleFinds: { call: (tx, ids) => store.addRuleFinds(tx, { run: ids.runId }, [FOUND_BY_RULE], at).then(() => store.addRuleFinds(tx, { agent: 'clerk', package: 'refunds' }, [FOUND_BY_RULE], at)), answer: undefined },
  listFoundByRules: { call: (tx) => store.listFoundByRules(tx, { from: new Date(0), to: new Date('2100-01-01') }), answer: [] },
  addStartRounds: { call: (tx, ids) => store.addStartRounds(tx, { ...ROUNDS, runId: ids.runId, about: 'about of sales', at }), answer: 'refused' },
  addDoneThings: { call: (tx, ids) => store.addDoneThings(tx, { runId: ids.runId, things: [{ thing: 'thing of sales', isMade: true }], sentAt: at, doneAt: at }), answer: 'refused' },
  findDoneThings: { call: (tx) => store.findDoneThings(tx, ['thing of sales'], { from: new Date(0), until: new Date('2100-01-01') }), answer: [] },
  findDoneAbout: { call: (tx) => store.findDoneAbout(tx, 'about of sales', { from: new Date(0), until: new Date('2100-01-01') }), answer: [] },
  endCircles: { call: (tx) => store.endCircles(tx), answer: undefined },
  // senders.ts
  holdSender: { call: (tx) => store.holdSender(tx, 'camera of sales', { since: new Date(0), most: 10 }), answer: { lately: 0, lastPlace: null } },
  listHeldSenders: { call: (tx) => store.listHeldSenders(tx), answer: [] },
  listHeldOfSender: { call: (tx, ids) => store.listHeldOfSender(tx, { triggerId: HELD_START, runId: ids.runId }, 10), answer: [] },
  letSenderGoOn: { call: (tx, ids) => store.letSenderGoOn(tx, { triggerId: HELD_START, runId: ids.runId }), answer: 0 },
  heldStartOf: { call: (tx, ids) => store.heldStartOf(tx, ids.runId), answer: null },
  endManyFromOne: { call: (tx) => store.endManyFromOne(tx), answer: undefined },
  deleteOldRounds: { call: (tx) => store.deleteOldRounds(tx, new Date('2100-01-01')), answer: 0 },
  deleteOldRuleFinds: { call: (tx) => store.deleteOldRuleFinds(tx, new Date('2100-01-01')), answer: 0 },
  // rule-measures.ts
  addRuleMeasures: { call: (tx) => store.addRuleMeasures(tx, MEASURED, [MEASURED_TEXT], at), answer: undefined },
  listRuleMeasures: { call: (tx) => store.listRuleMeasures(tx, MEASURED.model, [MEASURED]), answer: [] },
  deleteRuleMeasure: { call: (tx) => store.deleteRuleMeasure(tx, MEASURED), answer: undefined },
  sumsOfRuleMeasures: { call: (tx) => store.sumsOfRuleMeasures(tx, [MEASURED.model], 10), answer: [] },
  deleteOldRuleMeasures: { call: (tx) => store.deleteOldRuleMeasures(tx, new Date('2100-01-01')), answer: 0 },
  // troubles.ts: the same trouble is another one in another area
  addTrouble: { call: (tx) => store.addTrouble(tx, TROUBLE).then((x) => x.times), answer: 1 },
  troublesSince: { call: (tx) => store.troublesSince(tx, ['model.not_allowed']), answer: [] },
  hasTrouble: { call: (tx) => store.hasTrouble(tx, { ...TROUBLE, code: 'model.not_allowed' }), answer: false },
  // alerts.ts: `sales` has an alert of the same name, about a connection of the same name
  holdAlertRound: { call: (tx) => store.holdAlertRound(tx, new Date('2020-01-01')), answer: true },
  hasAlertWork: { call: (tx) => store.hasAlertWork(tx), answer: false },
  listAlertTimesNow: { call: (tx) => store.listAlertTimesNow(tx), answer: [] },
  listTakenByNobody: { call: (tx) => store.listTakenByNobody(tx), answer: new Set() },
  putAlertTime: { call: (tx) => store.putAlertTime(tx, { ...ALERT, overAt: at, overWhy: 'fine' }), answer: undefined },
  wasAlertOver: { call: (tx) => store.wasAlertOver(tx, { ...ALERT, alert: 'over-there' }, new Date('2020-01-01')), answer: false },
  dropAlertTimes: { call: (tx) => store.dropAlertTimes(tx, ['near-there']), answer: undefined },
  takeAlert: { call: (tx) => store.takeAlert(tx, ALERT.id, { by: GONE, at }), answer: null },
  giveAlertBack: { call: (tx) => store.giveAlertBack(tx, ALERT.id, at), answer: null },
  addAlertMessages: { call: (tx) => store.addAlertMessages(tx, [{ ...ALERT_MESSAGE, id: 'mine', telling: 2 }]), answer: 'refused' },
  listAlertMessages: { call: (tx) => store.listAlertMessages(tx, [ALERT.id]), answer: [] },
  takeAlertMessages: { call: (tx) => store.takeAlertMessages(tx, { now: new Date('2030-01-01'), until: new Date('2030-01-02'), mailUntil: new Date('2030-01-02'), limit: 10 }), answer: [] },
  endAlertMessage: { call: (tx) => store.endAlertMessage(tx, ALERT_MESSAGE.id, 'sent', { status: 200, code: null }, at), answer: false },
  delayAlertMessage: { call: (tx) => store.delayAlertMessage(tx, ALERT_MESSAGE.id, { status: 500, code: 'answer' }, at), answer: undefined },
  endAlertMessages: { call: (tx) => store.endAlertMessages(tx, ALERT.id, at), answer: 0 },
  listToldAlerts: { call: (tx) => store.listToldAlerts(tx, { id: ALERT.id }), answer: [] },
  listLastAlerts: { call: (tx) => store.listLastAlerts(tx), answer: new Map() },
  deleteOldAlerts: { call: (tx) => store.deleteOldAlerts(tx, { before: new Date('2100-01-01'), now: new Date('2100-01-01') }), answer: 0 },
  // use-sends.ts: `sales` has a report of the same name, which waits to go out
  listUseReportTimes: { call: (tx) => store.listUseReportTimes(tx), answer: [] },
  planUseReport: { call: (tx) => store.planUseReport(tx, { ...REPORT_TIME, nextAt: new Date('2031-01-01') }, REPORT_TIME), answer: false },
  dropUseReportTimes: { call: (tx) => store.dropUseReportTimes(tx, [REPORT_TIME.report]), answer: undefined },
  addUseSends: { call: (tx) => store.addUseSends(tx, [{ ...REPORT_SEND, id: 'mine' }]), answer: 1 },
  takeUseSends: { call: (tx) => store.takeUseSends(tx, { now: new Date('2031-01-01'), until: new Date('2031-01-02'), limit: 10 }).then((all) => all.map(({ id }) => id)), answer: ['mine'] },
  endUseSend: { call: (tx) => store.endUseSend(tx, REPORT_SEND.id, 'sent', { status: 200, code: null }, at), answer: false },
  delayUseSend: { call: (tx) => store.delayUseSend(tx, REPORT_SEND.id, { status: 500, code: 'answer' }, at), answer: undefined },
  isUseSendLeft: { call: (tx) => store.isUseSendLeft(tx, { ...REPORT_SEND, dueAt: new Date('2031-01-06') }), answer: false },
  listLastUseSends: { call: (tx) => store.listLastUseSends(tx).then((all) => all.map(({ id }) => id)), answer: ['mine'] },
  deleteOldUseSends: { call: (tx) => store.deleteOldUseSends(tx, new Date('2100-01-01')), answer: 0 },
  nextAlertSecret: { call: (tx) => store.nextAlertSecret(tx, ALERT_SECRET.alert, ALERT_SECRET.way), answer: 1 },
  putAlertSecret: { call: (tx) => store.putAlertSecret(tx, { ...ALERT_SECRET, number: 1, sealed: OTHER, by: PERSON, at, oldUntil: null }), answer: undefined },
  getAlertSecrets: { call: (tx) => store.getAlertSecrets(tx, ALERT_SECRET.alert, ALERT_SECRET.way, at), answer: [] },
  listAlertSecrets: { call: (tx) => store.listAlertSecrets(tx, at), answer: [] },
  dropAlertSecrets: { call: (tx) => store.dropAlertSecrets(tx, ALERT_SECRET.alert, []), answer: 0 },
  takeAlertSecrets: { call: (tx) => store.takeAlertSecrets(tx, { ...OLD_KEY, after: null }), answer: [] },
  putAlertSecretKey: { call: (tx) => store.putAlertSecretKey(tx, { ...ALERT_SECRET, number: 1, ...OTHER }), answer: undefined },
  countFailedRuns: { call: (tx) => store.countFailedRuns(tx, {}, { from: new Date('2026-03-01T00:00:00Z'), to: new Date('2026-03-01T01:00:00Z') }), answer: { ended: 0, failed: 0, most: null } },
  listSlowRuns: { call: (tx) => store.listSlowRuns(tx, {}, { from: new Date('2100-01-01'), now: new Date('2100-01-01'), limitMs: -1 }), answer: [] },
  sumCostSince: { call: (tx) => store.sumCostSince(tx, {}, '2000-01-01'), answer: '0' },
  listWaitingApprovals: { call: (tx) => store.listWaitingApprovals(tx), answer: [] },
  listLateSchedules: { call: (tx) => store.listLateSchedules(tx, new Date('2100-01-01')), answer: [] },
  countQueuedRuns: { call: (tx) => store.countQueuedRuns(tx), answer: 0 },
  getUnknownActions: { call: (tx) => store.getUnknownActions(tx), answer: null },
  listEndingThings: { call: (tx) => store.listEndingThings(tx, new Date('2100-01-01')), answer: [] },
  takeAlertLook: { call: (tx) => store.takeAlertLook(tx, TESTED.connection, { now: at, next: at }), answer: false },
  listTroubles: { call: (tx) => store.listTroubles(tx, { withNoted: true }), answer: [] },
  listOtherwise: { call: (tx) => store.listOtherwise(tx, 100), answer: { rows: [], total: 0 } },
  otherwiseIsOver: { call: (tx) => store.otherwiseIsOver(tx, OTHERWISE, [{ field: 'subject', letters: 99 }], at), answer: undefined },
  knownOtherwise: { call: (tx) => store.knownOtherwise(tx, OTHERWISE, new Date(0)), answer: [] },
  endOtherwise: { call: (tx, ids) => store.endOtherwise(tx, ids.otherwiseId, 'p', at), answer: false },
  noteOtherwise: { call: (tx) => store.noteOtherwise(tx, OTHERWISE, [{ field: 'subject', how: 'cut', by: 40, isForPerson: false }], { runId: 'run', attemptId: 'attempt', at }), answer: undefined },
  noteTrouble: { call: (tx, ids) => store.noteTrouble(tx, ids.troubleId, { by: 'p', at, times: 1 }), answer: false },
  deleteTroubles: { call: (tx) => store.deleteTroubles(tx, [TROUBLE]), answer: undefined },
  endTroubles: { call: (tx) => store.endTroubles(tx, TROUBLE.code, [TROUBLE.about]), answer: undefined },
  settleTroubles: { call: (tx) => store.settleTroubles(tx, TROUBLE.code, [], at), answer: undefined },
  deleteTrouble: { call: (tx) => store.deleteTrouble(tx, { code: TROUBLE.code, about: TROUBLE.about }), answer: undefined },
  deleteOldTroubles: { call: (tx) => store.deleteOldTroubles(tx, new Date('2030-01-01')), answer: 0 },
  // organization-rules.ts: the other area has written change 3 into its record, and this one nothing
  takeRulesForRecord: { call: (tx) => store.takeRulesForRecord(tx, 1), answer: 0 },
  takeTrustForRecord: { call: (tx) => store.takeTrustForRecord(tx, 1), answer: 0 },
  // app-starts.ts: the start "tasks" of the other area is not there
  putAppStart: { call: (tx) => store.putAppStart(tx, { triggerId: 'daily', since: at }), answer: 'refused' },
  goOnWithAppStart: { call: (tx) => store.goOnWithAppStart(tx, { triggerId: 'tasks', isNewVersion: true, at }), answer: 'refused' },
  endAppStarts: { call: (tx) => store.endAppStarts(tx, 'refunds', []), answer: 0 },
  listAppStarts: { call: (tx) => store.listAppStarts(tx), answer: [] },
  takeAppStart: { call: (tx) => store.takeAppStart(tx, 'tasks', { now: new Date('2030-01-01'), until: new Date('2031-01-01') }), answer: null },
  holdAppStart: { call: (tx) => store.holdAppStart(tx, { triggerId: 'tasks', since: at, nextAt: at }, new Date('2031-01-01')), answer: false },
  endAppAsk: { call: (tx) => store.endAppAsk(tx, { triggerId: 'tasks', since: at, nextAt: at }, { nextAt: new Date('2031-01-01'), failed: 1, problem: null }), answer: false },
  hurryAppStarts: { call: (tx) => store.hurryAppStarts(tx, ['tasks'], new Date('2001-01-01')), answer: undefined },
  noteAppEvent: { call: (tx) => store.noteAppEvent(tx, ['tasks'], at), answer: undefined },
  // triggers.ts
  holdSchedules: { call: (tx) => Promise.all([store.holdSchedules(tx, 'all'), store.holdSchedules(tx, { id: 'daily' })]), answer: [[], []] },
  listAreaScheduleIds: { call: (tx) => store.listAreaScheduleIds(tx), answer: [] },
  listSchedules: { call: (tx) => store.listSchedules(tx), answer: [] },
  isWorkflowThere: { call: (tx) => store.isWorkflowThere(tx, { package: 'refunds', workflow: 'refund' }), answer: false },
  putAreaSchedule: { call: (tx) => store.putAreaSchedule(tx, { id: 'daily', package: 'refunds', workflow: 'refund', byArea: { at: ['0 7 * * *'] }, nextAt: null, goneAt: null, callRelease: null, at }), answer: undefined },
  // schedule-calls.ts
  addScheduleCall: { call: (tx, ids) => store.addScheduleCall(tx, { id: 'new', runId: ids.runId, at, tookMs: 1, status: 200, problem: null, begins: null, isCut: false }), answer: null },
  listScheduleCalls: { call: (tx, ids) => store.listScheduleCalls(tx, [ids.runId]), answer: new Map() },
  deleteOldScheduleCalls: { call: (tx) => store.deleteOldScheduleCalls(tx, new Date('2030-01-01')), answer: 0 },
  listCallsWrong: { call: (tx) => store.listCallsWrong(tx, { usual: 3, package: 'refunds', from: at }), answer: [] },
  pauseSchedule: { call: (tx) => store.pauseSchedule(tx, 'daily', { by: 'other', at }), answer: false },
  goOnWithSchedule: { call: (tx) => store.goOnWithSchedule(tx, 'daily', at), answer: false },
  // the schedule and the run are of `sales`: the first is not found, and without a run the row would be one of this area
  addScheduleStart: { call: (tx, ids) => store.addScheduleStart(tx, 'daily', { id: 'new', plannedAt: at, at, outcome: 'started', why: null, times: 1, runId: ids.runId, by: null }), answer: 'refused' },
  getScheduleStart: { call: (tx) => store.getScheduleStart(tx, 'daily', at), answer: null },
  workOfSchedule: { call: (tx) => store.workOfSchedule(tx, 'daily'), answer: { isRunning: false, waiting: 0 } },
  listScheduleStarts: { call: (tx) => store.listScheduleStarts(tx, 'daily', {}), answer: [] },
  lastScheduleStarts: { call: (tx) => store.lastScheduleStarts(tx, ['daily']), answer: new Map() },
  deleteOldScheduleStarts: { call: (tx) => store.deleteOldScheduleStarts(tx, new Date('2030-01-01')), answer: 0 },
  // series.ts: the series is of `sales`, with the run of that area as its first run and `REPEAT` as the next try
  addSeries: { call: (tx, ids) => store.addSeries(tx, { id: ids.runId, triggerId: 'daily', plannedAt: at, setting: {}, notAfter: null, at }), answer: 'refused' },
  addTry: { call: (tx, ids) => store.addTry(tx, ids.runId, { number: 3, runId: OF_OTHERS, plannedAt: at, beganAt: at, how: 'clock', by: null }), answer: 'refused' },
  endTry: { call: (tx, ids) => store.endTry(tx, ids.runId, 1, { failedAs: 'other', code: 'changed', step: null, system: null, endedAt: at }), answer: undefined },
  moveSeries: { call: (tx, ids) => store.moveSeries(tx, ids.runId, { state: 'stopped', why: 'stopped', by: 'other', at }), answer: undefined },
  holdSeries: { call: (tx, ids) => store.holdSeries(tx, ids.runId), answer: null },
  findSeriesOf: { call: (tx, ids) => Promise.all([store.findSeriesOf(tx, ids.runId), store.findSeriesOf(tx, REPEAT)]), answer: [null, null] },
  listSeriesToMove: { call: (tx) => store.listSeriesToMove(tx, new Date('2030-01-01'), 10), answer: { ended: [], due: [] } },
  listSeries: { call: (tx, ids) => Promise.all([store.listSeries(tx, { ids: [ids.runId, REPEAT] }), store.listSeries(tx, { open: { triggerId: 'daily' } })]), answer: [[], []] },
  getRunFailure: { call: (tx, ids) => store.getRunFailure(tx, ids.runId), answer: null },
  countDoneOutside: { call: (tx, ids) => store.countDoneOutside(tx, [ids.runId, REPEAT]), answer: { done: 0, unknown: 0, open: 0 } },
  listTriesToTell: { call: (tx) => store.listTriesToTell(tx, new Date('2000-01-01')), answer: [] },
  deleteOldSeries: { call: (tx) => store.deleteOldSeries(tx, new Date('2030-01-01')), answer: 0 },
  holdEventAddresses: { call: (tx) => Promise.all([store.holdEventAddresses(tx, 'all'), store.holdEventAddresses(tx, { id: 'form' }), store.holdEventAddresses(tx, { package: 'refunds' })]), answer: [[], [], []] },
  listEventAddresses: { call: (tx) => Promise.all([store.listEventAddresses(tx), store.listEventAddresses(tx, 'form')]), answer: [[], []] },
  putEventAddress: { call: (tx) => store.putEventAddress(tx, { id: 'form', package: 'refunds', workflow: 'refund', byArea: { isOff: true }, goneAt: null, at }), answer: undefined },
  // event-addresses.ts: the address with its secret, its message and what arrived is of `sales`
  listEventSecrets: { call: (tx) => store.listEventSecrets(tx, 'form', at), answer: [] },
  listEventSecretTimes: { call: (tx) => store.listEventSecretTimes(tx, at), answer: [] },
  nextEventSecret: { call: (tx) => store.nextEventSecret(tx, 'form'), answer: 1 },
  putEventSecret: { call: (tx) => store.putEventSecret(tx, 'form', { number: 2, madeHere: true, madeAt: at, madeBy: 'p', ciphertext: new Uint8Array(1), keyId: 'k' }, { oldUntil: at }), answer: 'refused' },
  endOldEventSecret: { call: (tx) => store.endOldEventSecret(tx, 'form', new Date('2000-01-01')), answer: false },
  letEventSecretsEnd: { call: (tx) => store.letEventSecretsEnd(tx, 'form', new Date('2000-01-01')), answer: undefined },
  deleteEventSecrets: { call: (tx) => store.deleteEventSecrets(tx, 'form'), answer: undefined },
  takeEventSecrets: { call: (tx) => store.takeEventSecrets(tx, { keys: ['k'], limit: 10, after: null }), answer: [] },
  putEventSecretKey: { call: (tx) => store.putEventSecretKey(tx, { triggerId: 'form', number: 1, ciphertext: new Uint8Array(1), keyId: 'other' }), answer: undefined },
  addEventMessage: { call: (tx) => store.addEventMessage(tx, 'form', { id: 'new', at, size: 1, body: new Uint8Array(1), ciphertext: new Uint8Array(1), keyId: 'k' }), answer: 'refused' },
  getEventMessage: { call: (tx) => store.getEventMessage(tx, 'message-of-sales'), answer: null },
  deleteOldEventMessages: { call: (tx) => store.deleteOldEventMessages(tx, { now: new Date('2030-01-01'), most: 14 }), answer: 0 },
  takeEventMessageKeys: { call: (tx) => store.takeEventMessageKeys(tx, { keys: ['k'], limit: 10, after: '' }), answer: [] },
  putEventMessageKey: { call: (tx) => store.putEventMessageKey(tx, { id: 'message-of-sales', ciphertext: new Uint8Array(1), keyId: 'other' }), answer: undefined },
  addEventArrival: { call: (tx, ids) => store.addEventArrival(tx, 'form', arrivalWith('new', ids.runId)), answer: 'refused' },
  countEventArrival: { call: (tx) => store.countEventArrival(tx, 'arrival-of-sales', { times: 9, at }), answer: undefined },
  listEventArrivals: { call: (tx) => store.listEventArrivals(tx, 'form', {}), answer: [] },
  getEventArrival: { call: (tx) => store.getEventArrival(tx, 'form', 'arrival-of-sales'), answer: null },
  countEventArrivals: { call: (tx) => store.countEventArrivals(tx, ['form'], new Date('2000-01-01')), answer: new Map([['form', { last: null, came: 0, failed: 0, lastSecret: null }]]) },
  deleteEndedEventSecrets: { call: (tx) => store.deleteEndedEventSecrets(tx, new Date('2030-01-01')), answer: 0 },
  deleteOldEventArrivals: { call: (tx) => store.deleteOldEventArrivals(tx, new Date('2030-01-01')), answer: 0 },
  putTrigger: { call: (tx) => store.putTrigger(tx, { id: 'daily', package: 'refunds', workflow: 'refund', kind: 'event', settings: {}, nextAt: null, at }), answer: undefined },
  getTrigger: { call: (tx) => store.getTrigger(tx, 'daily'), answer: null },
  listTriggers: { call: (tx) => store.listTriggers(tx), answer: [] },
  endTriggers: { call: (tx) => store.endTriggers(tx, 'refunds', [], at), answer: 0 },
  findTriggers: { call: (tx) => Promise.all([store.findTriggers(tx, { workflow: 'refund' }), store.findTriggers(tx, { id: 'form' })]), answer: [[], []] },
  listDueSchedules: { call: (tx) => store.listDueSchedules(tx, new Date('2030-01-01')), answer: [] },
  moveSchedule: { call: (tx) => store.moveSchedule(tx, 'daily', { from: at, lastAt: at, nextAt: null }), answer: false },
  keepTriggerEvent: { call: (tx) => store.keepTriggerEvent(tx, { id: 'new', triggerId: 'form', key: 'k', digest: null, at }), answer: 'refused' },
  knownTriggerEvents: { call: (tx) => store.knownTriggerEvents(tx, 'form', ['k']), answer: new Set() },
  refuseTriggerEvent: { call: (tx) => store.refuseTriggerEvent(tx, { id: 'refused', triggerId: 'form', key: 'other', at }), answer: 'refused' },
  getTriggerEvent: { call: (tx) => store.getTriggerEvent(tx, 'form', ['k']), answer: null },
  listNamedStarts: { call: (tx) => Promise.all([store.listNamedStarts(tx, { workflow: 'refund' }, ['k']), store.listNamedStarts(tx, { id: 'form' }, ['k'])]), answer: [[], []] },
  endTriggerEvent: { call: (tx) => store.endTriggerEvent(tx, 'event-of-sales', { runId: 'x', at }), answer: false },
  deleteOldTriggerEvents: { call: (tx) => store.deleteOldTriggerEvents(tx, new Date('2030-01-01')), answer: 0 },
  // starts.ts
  addStart: { call: (tx, ids) => store.addStart(tx, { runId: ids.runId, triggerId: 'form', forPerson: null, accessKey: null, content: null, at, waits: false }), answer: 'refused' },
  findCase: { call: (tx, ids) => store.findCase(tx, { package: 'refunds', workflow: 'refund', key: `case of ${ids.runId}`, at }), answer: null },
  letGoOfCase: { call: (tx, ids) => store.letGoOfCase(tx, { package: 'refunds', workflow: 'refund', key: `case of ${ids.runId}`, at }), answer: undefined },
  letStartsIn: { call: (tx) => store.letStartsIn(tx, 'form', { atOnce: null, perHour: null, most: 10, now: at }), answer: [] },
  listLines: { call: (tx) => store.listLines(tx), answer: [] },
  listStartsToGive: { call: (tx, ids) => Promise.all([store.listStartsToGive(tx, { runIds: [ids.runId] }), store.listStartsToGive(tx, { before: new Date('2030-01-01'), limit: 10 }), store.listStartsToGive(tx, { before: new Date('2030-01-01'), limit: 10, without: ['none'] })]), answer: [[], [], []] },
  markStartsGiven: { call: (tx, ids) => store.markStartsGiven(tx, [ids.runId], at), answer: undefined },
  madeFor: { call: (tx, ids) => store.madeFor(tx, ids.runId, 'mia'), answer: null },
  makerOfStart: { call: (tx, ids) => store.makerOfStart(tx, ids.runId), answer: null },
  startsThatMayBegin: { call: (tx) => store.startsThatMayBegin(tx, 'form', { atOnce: null, perHour: null, most: 10, now: at, closed: [] }), answer: { over: [], next: [] } },
  beginStarts: { call: (tx, ids) => store.beginStarts(tx, [ids.runId], at), answer: [] },
  // quality.ts: `sales` judges an agent of the same name, and the same person has marked a run there
  takeSample: { call: (tx) => store.takeSample(tx, JUDGED, '2026-12-05', { percent: 100, atLeast: 0, atMost: 10 }, at), answer: { runs: 0, chosen: 0 } },
  takeWrongRuns: { call: (tx) => store.takeWrongRuns(tx, JUDGED, { from: '2026-12-01', to: '2030-01-01', most: 10, at }), answer: 0 },
  takeTalks: { call: (tx) => store.takeTalks(tx, JUDGED, '2026-12-05', { percent: 100, atLeast: 0, atMost: 10, quietMinutes: 30 }, at), answer: { runs: 0, chosen: 0, again: 0 } },
  takeCalls: { call: (tx) => store.takeCalls(tx, JUDGED, '2026-12-05', { percent: 100, atLeast: 0, atMost: 10, only: 'all' }, at), answer: { runs: 0, chosen: 0 } },
  takeCallsAtWork: { call: (tx, { runId }) => store.takeCallsAtWork(tx, runId), answer: [] },
  takeWorkToJudge: { call: (tx) => Promise.all([store.takeWorkToJudge(tx, JUDGED, { ...JUDGING, at: new Date('2030-01-01') }), store.takeWorkToJudge(tx, JUDGED, { ...JUDGING, at: new Date('2030-01-01'), lot: { kind: 'call', covers: ['call'] } })]), answer: [null, null] },
  holdJudgingMoney: { call: (tx, ids) => Promise.all([JUDGED_RUN(ids), JUDGED_CALL(ids)].map((work) => store.holdJudgingMoney(tx, work, { ...JUDGING, most: '1', limit: '100' }))), answer: [false, false] },
  payForJudging: { call: (tx, ids) => Promise.all([JUDGED_RUN(ids), JUDGED_CALL(ids)].map((work) => store.payForJudging(tx, work, { ...JUDGING, held: '1', spent: '1' }))), answer: [undefined, undefined] },
  judgingMoneySpent: { call: (tx) => store.judgingMoneySpent(tx, JUDGED, JUDGING.today), answer: '0' },
  listVersionsOfDays: { call: (tx) => store.listVersionsOfDays(tx, JUDGED, { from: '2026-12-01', to: '2026-12-31' }), answer: [] },
  listFoundByJudges: { call: (tx) => store.listFoundByJudges(tx, { from: new Date(0), to: new Date('2100-01-01') }), answer: [] },
  putScore: { call: (tx, ids) => Promise.all([JUDGED_RUN(ids), JUDGED_CALL(ids)].map((work) => store.putScore(tx, work, SCORE, JUDGING))), answer: [false, false] },
  letJudgingWait: { call: (tx, ids) => Promise.all([JUDGED_RUN(ids), JUDGED_CALL(ids)].map((work) => store.letJudgingWait(tx, work, { program: JUDGING.program, problem: 'broken', nextAt: at, isBroken: true }))), answer: [undefined, undefined] },
  endJudging: { call: (tx, ids) => Promise.all([JUDGED_RUN(ids), JUDGED_CALL(ids)].map((work) => store.endJudging(tx, work, { program: JUDGING.program, score: '1', scores: [], problem: null, at }))), answer: [false, false] },
  listQualityDays: { call: (tx) => store.listQualityDays(tx, { from: '2026-12-01', to: '2026-12-31' }), answer: [] },
  listJudgesOfDays: { call: (tx) => store.listJudgesOfDays(tx, JUDGED, { from: '2026-12-01', to: '2026-12-31' }), answer: [] },
  listKindDays: { call: (tx) => store.listKindDays(tx, { from: '2026-12-01', to: '2026-12-31' }), answer: [] },
  listJudgesOfTools: { call: (tx) => store.listJudgesOfTools(tx, JUDGED, { from: '2026-12-01', to: '2026-12-31' }), answer: [] },
  listRunsOfTalks: { call: (tx) => store.listRunsOfTalks(tx, [{ id: TALK.id, turns: 9 }]), answer: new Map() },
  listReasons: { call: (tx) => store.listReasons(tx, JUDGED, { from: '2026-12-01', to: '2026-12-31', kind: 'call' }), answer: [] },
  listJudgedPieces: { call: (tx, ids) => store.listJudgedPieces(tx, { runId: ids.runId }), answer: [] },
  listJudgingCostsOfKinds: { call: (tx) => store.listJudgingCostsOfKinds(tx, { from: '2026-12-01', to: '2026-12-31' }), answer: [] },
  noteWarned: { call: (tx) => store.noteWarned(tx, { ...JUDGED, day: '2026-12-04', version: '1.0.0' }, 'under'), answer: false },
  listJudgingCosts: { call: (tx) => store.listJudgingCosts(tx, { from: '2026-12-01', to: '2026-12-31' }), answer: [] },
  listActivations: { call: (tx) => store.listActivations(tx, 'refunds', { from: '2026-12-01', to: '2026-12-31' }), answer: [] },
  countRunsOfAgents: { call: (tx) => store.countRunsOfAgents(tx, '2026-12-01'), answer: [] },
  listJudgedRuns: { call: (tx, ids) => store.listJudgedRuns(tx, { runId: ids.runId }), answer: [] },
  addCaseTest: { call: (tx, ids) => store.addCaseTest(tx, { id: crypto.randomUUID(), runId: ids.runId, body: new Uint8Array([1]), by: PERSON, at }), answer: null },
  getCaseTest: { call: (tx) => store.getCaseTest(tx, CASE_TEST), answer: null },
  listCaseTests: { call: (tx, ids) => store.listCaseTests(tx, { runIds: [ids.runId] }), answer: [] },
  countCaseTests: { call: (tx) => store.countCaseTests(tx), answer: { draft: 0, asked: 0, agreed: 0, sent: 0 } },
  changeCaseTest: { call: (tx) => store.changeCaseTest(tx, { id: CASE_TEST, revision: 1 }, { body: new Uint8Array([2]), at }), answer: false },
  askForCaseTest: { call: (tx) => store.askForCaseTest(tx, { id: CASE_TEST, revision: 1 }, { body: new Uint8Array([2]), by: PERSON, at }), answer: false },
  returnCaseTest: { call: (tx) => store.returnCaseTest(tx, { id: ASKED_TEST, revision: 1 }, { body: new Uint8Array([2]), by: PERSON, at }), answer: false },
  agreeToCaseTest: { call: (tx) => store.agreeToCaseTest(tx, { id: ASKED_TEST, revision: 1 }, { by: 'somebody', at }), answer: false },
  dropCaseTest: { call: (tx) => store.dropCaseTest(tx, { id: CASE_TEST, revision: 1 }), answer: false },
  noteCaseTestLeaves: { call: (tx) => store.noteCaseTestLeaves(tx, AGREED_TEST, at), answer: false },
  noteCaseTestWaits: { call: (tx) => store.noteCaseTestWaits(tx, AGREED_TEST, { problem: 'full', nextAt: at, isAway: true }), answer: false },
  noteCaseTestSent: { call: (tx) => store.noteCaseTestSent(tx, AGREED_TEST, at), answer: false },
  addStartList: {
    call: (tx) => store.addStartList(tx, { id: START_LISTS.going, name: 'Ours', start: 'refunds.refund.by-hand', package: 'refunds', workflow: 'refund', madeBy: PERSON, madeAt: at, inTheirName: false, class: null, connections: null, columns: [], first: null, lines: [{ line: 2, input: new Uint8Array([1]), fields: [] }], key: OTHER }),
    answer: true,
  },
  getStartList: { call: (tx) => store.getStartList(tx, START_LISTS.going), answer: null },
  listStartLists: { call: (tx) => store.listStartLists(tx), answer: [] },
  holdStartList: { call: (tx) => store.holdStartList(tx, START_LISTS.going, { why: 'person', by: PERSON, at }), answer: false },
  letStartListGoOn: { call: (tx) => store.letStartListGoOn(tx, START_LISTS.held, { by: PERSON, at }), answer: false },
  endStartList: { call: (tx) => store.endStartList(tx, START_LISTS.going, { why: 'stopped', by: PERSON, at }), answer: null },
  takeStartList: { call: (tx) => store.takeStartList(tx, { program: 'p', at: new Date('2027-01-01'), until: new Date('2027-01-02') }), answer: null },
  putStartListBack: { call: (tx) => store.putStartListBack(tx, START_LISTS.going, { program: 'p', nextAt: new Date('2027-01-02') }), answer: undefined },
  listOldStartLists: { call: (tx) => store.listOldStartLists(tx, new Date('2100-01-01')), answer: [] },
  lookAtStartList: { call: (tx) => store.lookAtStartList(tx, START_LISTS.going, { most: 5, inARow: 10, since: new Date(0) }), answer: { working: 0, next: [], isRestored: false, isRefusedAgain: false, isFailedAgain: false } },
  deleteOldStartLists: { call: (tx) => store.deleteOldStartLists(tx, { words: new Date('2100-01-01'), lists: new Date('2100-01-01') }), answer: undefined },
  endStartLine: { call: (tx) => store.endStartLine(tx, START_LISTS.going, 2, { state: 'refused', reason: 'input_wrong', at }), answer: false },
  listStartLines: { call: (tx) => store.listStartLines(tx, START_LISTS.going, {}), answer: [] },
  pageStartLineTexts: { call: (tx) => store.pageStartLineTexts(tx, null, 10), answer: [] },
  getStartLineText: { call: (tx) => store.getStartLineText(tx, { list: START_LISTS.going, line: 2 }), answer: null },
  emptyStartLine: { call: (tx) => store.emptyStartLine(tx, { list: START_LISTS.held, line: 2 }), answer: false },
  startListsOfRun: { call: (tx, ids) => store.startListsOfRun(tx, ids.runId), answer: [] },
  usualCostOf: { call: (tx) => store.usualCostOf(tx, { package: 'refunds', workflow: 'refund', since: new Date(0), least: 1, most: 10 }), answer: null },
  takeStartListKeys: { call: (tx) => store.takeStartListKeys(tx, { ...OLD_KEY, after: null }), answer: [] },
  putStartListKey: { call: (tx) => store.putStartListKey(tx, { id: START_LISTS.going, ...OTHER }), answer: undefined },
  findHeldCases: { call: (tx, ids) => store.findHeldCases(tx, { package: 'refunds', workflow: 'refund', keys: [`case of ${ids.runId}`], at }), answer: new Map() },
  findForSet: { call: (tx, ids) => store.findForSet(tx, { finder: {}, runs: [ids.runId], package: null }), answer: { found: 0, leftOut: {}, packages: [], package: null, candidates: [] } },
  addCaseSet: { call: (tx, ids) => store.addCaseSet(tx, { id: SETS.draft.set, name: 'Ours', package: 'refunds', madeBy: PERSON, madeAt: at, chosen: {}, plan: 'lot', found: 1, able: 1, leftOut: {}, runs: [ids.runId] }), answer: 'refused' },
  getCaseSet: { call: (tx) => store.getCaseSet(tx, SETS.draft.set), answer: null },
  listCaseSets: { call: (tx) => store.listCaseSets(tx), answer: [] },
  listCaseSetRuns: { call: (tx) => store.listCaseSetRuns(tx, SETS.draft.set), answer: [] },
  renameCaseSet: { call: (tx) => store.renameCaseSet(tx, SETS.draft.set, { name: 'Ours', was: 'Theirs' }), answer: 'gone' },
  takeCaseSet: { call: (tx) => store.takeCaseSet(tx, { program: 'p', at: new Date('2027-01-01'), until: new Date('2027-01-02') }), answer: null },
  keepCaseSet: { call: (tx) => store.keepCaseSet(tx, SETS.making.set, { program: 'their program', until: new Date('2027-01-02'), read: 1 }), answer: false },
  letCaseSetWait: { call: (tx) => store.letCaseSetWait(tx, SETS.making.set, { program: 'their program', problem: 'broken', nextAt: at, isBroken: true }), answer: undefined },
  putMadeCaseSet: { call: (tx) => store.putMadeCaseSet(tx, SETS.making.set, { runs: [], moved: null, replaced: [], covered: {} }, { program: 'their program', at, by: PERSON }), answer: false },
  noteLooked: { call: (tx) => store.noteLooked(tx, SETS.draft.set, { test: SETS.draft.test, by: PERSON, at }), answer: undefined },
  listLooked: { call: (tx) => store.listLooked(tx, SETS.asked.set), answer: [] },
  changeCaseSet: { call: (tx) => store.changeCaseSet(tx, { id: SETS.draft.set, revision: 1 }, at), answer: false },
  putSetBodies: { call: (tx) => store.putSetBodies(tx, SETS.draft.set, [{ test: SETS.draft.test, body: new Uint8Array([2]) }], at), answer: undefined },
  putReplacedInSet: { call: (tx) => store.putReplacedInSet(tx, SETS.draft.set, [{ kind: 'name', values: 1, places: 1, made: ['Ours'] }]), answer: undefined },
  leaveOutOfSet: { call: (tx) => store.leaveOutOfSet(tx, SETS.draft.set, [SETS.draft.test], 'by_hand'), answer: [] },
  askForCaseSet: { call: (tx) => store.askForCaseSet(tx, { id: SETS.draft.set, revision: 1 }, { by: PERSON, at }), answer: false },
  returnCaseSet: { call: (tx) => store.returnCaseSet(tx, { id: SETS.asked.set, revision: 1 }, { by: PERSON, at, whyIn: null, body: null }), answer: false },
  agreeToCaseSet: { call: (tx) => store.agreeToCaseSet(tx, { id: SETS.asked.set, revision: 1 }, { by: 'somebody', at }), answer: false },
  agreeInSet: { call: (tx) => store.agreeInSet(tx, SETS.agreed.set, SETS.agreed.test, { program: 'their program', by: 'somebody', at }), answer: false },
  dropCaseSet: { call: (tx) => store.dropCaseSet(tx, { id: SETS.draft.set, revision: 1 }), answer: false },
  noteCaseSetLeaves: { call: (tx) => store.noteCaseSetLeaves(tx, SETS.agreed.set, at), answer: false },
  noteCaseSetWaits: { call: (tx) => store.noteCaseSetWaits(tx, SETS.agreed.set, { problem: 'full', nextAt: at }), answer: false },
  notePartSent: { call: (tx) => store.notePartSent(tx, SETS.agreed.set, [SETS.agreed.test], at), answer: undefined },
  noteCaseSetSent: { call: (tx) => store.noteCaseSetSent(tx, SETS.agreed.set, at), answer: false },
  listSaidBeside: { call: (tx, ids) => store.listSaidBeside(tx, ids.runId), answer: [] },
  listJudgedAgents: { call: (tx, ids) => store.listJudgedAgents(tx, { package: JUDGED.package, runId: ids.runId, since: new Date(0) }), answer: [] },
  // quality-rounds.ts: `sales` has a round that a program works at, and one that is over
  chooseRunsToJudge: { call: (tx, ids) => Promise.all([store.chooseRunsToJudge(tx, { finder: {}, runs: [ids.runId], most: 10 }), store.chooseRunsToJudge(tx, { finder: {}, most: 10 })]), answer: Array(2).fill({ found: 0, able: 0, leftOut: {}, runs: [] }) },
  listWorkInRuns: { call: (tx, ids) => store.listWorkInRuns(tx, [ids.runId]), answer: [] },
  addRound: { call: (tx, ids) => store.addRound(tx, NEW_ROUND(ids)), answer: 'refused' },
  getRound: { call: (tx) => store.getRound(tx, JUDGING_ROUND), answer: null },
  findToRecheck: { call: (tx, { runId }) => store.findToRecheck(tx, { finder: {}, runs: [runId] }), answer: { found: 0, able: 0, working: 0, elsewhere: 0, leftOut: { test: 0, deleted: 0 } } },
  addRecheck: { call: (tx, { runId }) => store.addRecheck(tx, { id: crypto.randomUUID(), name: 'Mine', why: 'Wrong', madeBy: PERSON, madeAt: at, chosen: {}, which: { finder: {}, runs: [runId] } }), answer: 'none' },
  addToRecheck: { call: (tx, { runId }) => store.addToRecheck(tx, RECHECK, { finder: {}, runs: [runId] }), answer: null },
  getRecheck: { call: (tx) => store.getRecheck(tx, RECHECK), answer: null },
  listRechecks: { call: async (tx) => (await store.listRechecks(tx)).filter(({ name }) => name !== 'Mine'), answer: [] },
  changeRecheck: { call: (tx) => store.changeRecheck(tx, RECHECK, { revision: 1, name: 'Mine', why: 'Wrong' }), answer: false },
  endRecheck: { call: (tx) => store.endRecheck(tx, RECHECK, { by: PERSON, at, why: null }), answer: false },
  openRecheckAgain: { call: (tx) => store.openRecheckAgain(tx, RECHECK), answer: false },
  listRecheckRuns: { call: (tx) => store.listRecheckRuns(tx, RECHECK, { at }), answer: [] },
  listRechecksOfRun: { call: (tx, { runId }) => store.listRechecksOfRun(tx, runId, at), answer: [] },
  listRecheckPeople: { call: (tx) => store.listRecheckPeople(tx, RECHECK, at), answer: [] },
  takeRecheckRun: { call: (tx) => store.takeRecheckRun(tx, RECHECK, { by: PERSON, at, until: new Date('2030-01-01') }), answer: null },
  holdRecheckRuns: { call: (tx, { runId }) => store.holdRecheckRuns(tx, RECHECK, [runId]), answer: false },
  putRecheckOutcome: { call: (tx, { runId }) => store.putRecheckOutcome(tx, RECHECK, runId, { outcome: 'fine', note: null, by: PERSON, at }), answer: undefined },
  listRounds: { call: (tx) => Promise.all([store.listRounds(tx), store.listRounds(tx, { search: 'round', maker: PERSON })]), answer: [[], []] },
  listRoundJudges: { call: (tx) => store.listRoundJudges(tx, [JUDGING_ROUND, ENDED_ROUND]), answer: new Map() },
  renameRound: { call: (tx) => store.renameRound(tx, JUDGING_ROUND, { name: 'Another', was: 'Round of sales' }), answer: 'gone' },
  stopRound: { call: (tx) => store.stopRound(tx, JUDGING_ROUND, { by: PERSON, at: new Date('2030-01-01') }), answer: false },
  deleteRound: { call: (tx) => Promise.all([JUDGING_ROUND, ENDED_ROUND].map((id) => store.deleteRound(tx, id))), answer: [false, false] },
  listOpenRounds: { call: (tx) => store.listOpenRounds(tx, { at: new Date('2030-01-01'), limit: '1000' }), answer: [] },
  takeRoundWork: { call: (tx) => store.takeRoundWork(tx, JUDGING_ROUND, { ...JUDGING, at: new Date('2030-01-01'), but: [] }), answer: null },
  countRoundWaiting: { call: (tx) => store.countRoundWaiting(tx, JUDGING_ROUND, at), answer: { waits: 0, taken: 0 } },
  keepRoundWork: { call: (tx, ids) => store.keepRoundWork(tx, ROUND_WORK(ids), JUDGING), answer: false },
  holdRoundMoney: { call: (tx, ids) => store.holdRoundMoney(tx, ROUND_WORK(ids), { ...JUDGING, most: '1', limit: '100' }), answer: false },
  payForRound: { call: (tx, ids) => store.payForRound(tx, ROUND_WORK(ids), { ...JUDGING, judge: ROUND_SCORE.judge, held: '1', spent: '1' }), answer: undefined },
  roundMoneySpent: { call: (tx) => store.roundMoneySpent(tx, JUDGING.today), answer: '0' },
  putRoundScore: { call: (tx, ids) => store.putRoundScore(tx, ROUND_WORK(ids), ROUND_SCORE, JUDGING), answer: false },
  letRoundWorkWait: { call: (tx, ids) => store.letRoundWorkWait(tx, ROUND_WORK(ids), { program: JUDGING.program, problem: 'broken', nextAt: at, isBroken: true }), answer: undefined },
  pauseRound: { call: (tx) => store.pauseRound(tx, JUDGING_ROUND, { problem: 'no_money', at, nextAt: new Date('2030-01-01') }), answer: undefined },
  goOnWithRound: { call: (tx) => store.goOnWithRound(tx, JUDGING_ROUND), answer: undefined },
  endRoundWork: { call: (tx, ids) => store.endRoundWork(tx, ROUND_WORK(ids), { program: JUDGING.program, score: '1', severity: null, problem: null, said: [], at }), answer: false },
  closeRound: { call: (tx) => store.closeRound(tx, JUDGING_ROUND, at), answer: null },
  listRoundWorks: { call: (tx) => store.listRoundWorks(tx, JUDGING_ROUND), answer: [] },
  sampleOfAgents: { call: (tx) => store.sampleOfAgents(tx, [JUDGED], { from: '2026-12-01', to: '2026-12-31' }), answer: { judged: 0, sum: 0, judges: [] } },
  inBothRounds: { call: (tx) => store.inBothRounds(tx, JUDGING_ROUND, ENDED_ROUND), answer: { works: 0, sum: 0, otherSum: 0 } },
  listKnownCosts: { call: (tx) => store.listKnownCosts(tx, [JUDGED], { from: new Date(0), most: 10 }), answer: [] },
  // wrong.ts: `sales` has a group of the same name, and a failed test and a mark in it
  findWrong: { call: (tx) => store.findWrong(tx, WRONG), answer: undefined },
  setWrongTests: { call: (tx) => store.setWrongTests(tx, 'refunds', [], at), answer: undefined },
  listWrongWaiting: { call: (tx) => store.listWrongWaiting(tx, WRONG, { but: [], limit: 10 }), answer: [] },
  setWrongUnreadable: { call: (tx) => store.setWrongUnreadable(tx, [WRONG_WAITS]), answer: undefined },
  listGroupNames: { call: (tx) => store.listGroupNames(tx, 'refunds', 10), answer: [] },
  putInGroups: { call: (tx) => store.putInGroups(tx, 'refunds', [{ name: 'Forgets the day', cause: 'rule', kind: 'value', cases: [WRONG_WAITS] }], at), answer: undefined },
  joinGroups: { call: (tx) => store.joinGroups(tx, WRONG_GROUP, WRONG_OTHER, at), answer: undefined },
  listWrongGroups: { call: (tx) => store.listWrongGroups(tx, WRONG, 10), answer: [] },
  countWrong: { call: (tx) => store.countWrong(tx, WRONG), answer: { from: { low_score: 0, mark: 0, repair: 0, said_no: 0, test: 0, error: 0, asked_again: 0, handed_over: 0 }, waiting: 0, unreadable: 0 } },
  bringGroupsBack: { call: (tx) => store.bringGroupsBack(tx, 'refunds', [], at), answer: undefined },
  listGroupJoins: { call: (tx) => store.listGroupJoins(tx, 'refunds', 10), answer: [] },
  moreOfGroups: { call: (tx) => store.moreOfGroups(tx, WRONG, [WRONG_GROUP]), answer: new Map() },
  listRunDaysOfAgents: { call: (tx) => store.listRunDaysOfAgents(tx, { package: 'packs', from: new Date('2026-01-01') }, ['agent-1'], 10), answer: [] },
  countNewLowScores: { call: (tx) => store.countNewLowScores(tx, new Date('2026-01-01')), answer: [] },
  listCasesOfGroup: { call: (tx) => store.listCasesOfGroup(tx, { package: 'refunds', group: WRONG_GROUP, limit: 10 }), answer: [] },
  getWrongCases: { call: (tx) => store.getWrongCases(tx, [WRONG_CASE]), answer: [] },
  getWrongGroup: { call: (tx) => store.getWrongGroup(tx, { package: 'refunds', group: WRONG_GROUP }), answer: null },
  deleteWrongCases: { call: (tx, ids) => store.deleteWrongCases(tx, [ids.runId, ids.goneId]), answer: undefined },
  putMark: { call: (tx, ids) => store.putMark(tx, { runId: ids.goneId, personId: PERSON, mark: { isGood: false, why: null }, at }), answer: false },
  listMarks: { call: (tx, ids) => store.listMarks(tx, [ids.runId]), answer: [] },
  listOwnMarks: { call: (tx, ids) => store.listOwnMarks(tx, PERSON, [ids.runId]), answer: new Map() },
  putNotRight: { call: (tx, ids) => store.putNotRight(tx, { runId: ids.runId, personId: PERSON, wrong: 'time', entries: [], at }), answer: [] },
  forgetNotRight: { call: (tx, ids) => store.forgetNotRight(tx, ids.runId, PERSON), answer: undefined },
  listNotRight: { call: (tx) => store.listNotRight(tx, { limit: 10 }), answer: [] },
  listNotRightTold: { call: (tx) => store.listNotRightTold(tx), answer: [] },
  tellNotRightIn: { call: (tx) => store.tellNotRightIn(tx, [{ owner: 'approver', messageId: null }], 'mine'), answer: undefined },
  setNotRightSeen: { call: (tx) => store.setNotRightSeen(tx, { package: 'refunds', entry: 'number/turnover', owners: ['approver'], upTo: at, personId: PERSON, at }), answer: 0 },
  compareMarks: { call: (tx) => store.compareMarks(tx, JUDGED, { from: '2026-12-01', to: '2026-12-31' }), answer: { both: 0, same: 0 } },
  // usage.ts: `sales` is counted, for the same person, and somebody has left there
  beginUsage: { call: (tx) => store.beginUsage(tx, { timeZone: 'UTC', at }), answer: true },
  countOldUsage: { call: (tx) => store.countOldUsage(tx, { from: '2026-01-01', most: 10 }), answer: false },
  setUsageRules: { call: (tx) => store.setUsageRules(tx, { byPerson: false, centres: { all: ['1'], groups: [], otherwise: '1' }, timeZone: 'UTC' }), answer: undefined },
  forgetUsagePerson: { call: (tx) => store.forgetUsagePerson(tx, PERSON, at), answer: null },
  listUsageLeavers: { call: (tx) => store.listUsageLeavers(tx), answer: [] },
  deleteOldUsage: { call: (tx) => store.deleteOldUsage(tx, { keepFrom: '2030-01-01', month: '2030-01-01' }), answer: 0 },
  forgetRunPayer: { call: (tx) => store.forgetRunPayer(tx), answer: false },
  knownUse: { call: (tx) => store.knownUse(tx), answer: null },
  sumUse: { call: (tx) => store.sumUse(tx, { days: { from: '2020-01-01', to: '2030-12-31' }, beside: { from: '2019-01-01', to: '2019-12-31' }, by: 'person', then: 'agent', saves: [], asks: { runs: true, firstWord: true, scores: true } }), answer: null },
  usageMonths: { call: (tx) => store.usageMonths(tx), answer: null },
  // use-told.ts: `sales` lets Studio know its use, and a day of it waits
  setToldUse: { call: (tx) => store.setToldUse(tx, 'no', TOLD_TO), answer: undefined },
  noteUseDays: { call: (tx, ids) => store.noteUseDays(tx, { runs: [ids.runId], times: [at] }), answer: undefined },
  listUntoldUse: { call: (tx) => store.listUntoldUse(tx, 10), answer: [] },
  markUseTold: { call: (tx) => store.markUseTold(tx, [{ day: TOLD_DAY, version: 9 }], TOLD_TO), answer: undefined },
  readToldUse: { call: (tx) => store.readToldUse(tx, TOLD_DAY, { people: true, saves: [] }), answer: [] },
  sumUsage: { call: async (tx) => (await store.sumUsage(tx, { month: '2026-12', by: 'person' })).lines, answer: [] },
  // budgets.ts: `sales` has a budget of the same name, and of the same person
  hasCountedBudgetDays: { call: (tx) => store.hasCountedBudgetDays(tx), answer: false },
  countBudgetDays: { call: (tx) => store.countBudgetDays(tx, { timeZone: 'UTC', from: '2026-11-01', at, dearest: { input: '1', output: '1' } }), answer: undefined },
  setDearestPrice: { call: (tx) => store.setDearestPrice(tx, { input: '7', output: '7' }), answer: undefined },
  deleteOldBudgetRows: { call: (tx) => store.deleteOldBudgetRows(tx, '2030-01-01', new Date('2030-01-02')), answer: undefined },
  addBudgetRun: { call: (tx, ids) => store.addBudgetRun(tx, { ...BUDGET_RUN, runId: ids.runId }), answer: 'refused' },
  beginBudgetRuns: { call: (tx, ids) => store.beginBudgetRuns(tx, [ids.runId], at), answer: undefined },
  waitForBudgets: { call: (tx, ids) => store.waitForBudgets(tx, [{ runId: ids.runId, budget: 'mine', subject: '', said: {} }]), answer: undefined },
  tellWaitingRuns: { call: (tx) => store.tellWaitingRuns(tx, { budget: 'each', subject: PERSON, said: { share: 'of sales' } }), answer: undefined },
  holdBudgets: { call: (tx) => store.holdBudgets(tx), answer: undefined },
  readBudgets: { call: (tx) => store.readBudgets(tx, [BUDGET_ASKED], at), answer: [{ id: 'each', subject: PERSON, used: '0', guessed: '0', held: '0', working: 0, more: '0', hasLine: false }] },
  readBudgetSubjects: { call: (tx) => store.readBudgetSubjects(tx, BUDGET_ASKED, { limit: 10 }), answer: [] },
  listBudgetLines: { call: (tx) => store.listBudgetLines(tx), answer: [] },
  listWaitingRuns: { call: (tx, ids) => store.listWaitingRuns(tx, [ids.runId]), answer: [] },
  listUnknownRuns: { call: (tx) => store.listUnknownRuns(tx, 10), answer: [] },
  budgetWaitOf: { call: (tx, ids) => store.budgetWaitOf(tx, ids.runId), answer: null },
  hasCountedBudgetTimes: { call: (tx) => store.hasCountedBudgetTimes(tx, at, 'days'), answer: false },
  countBudgetTimes: { call: (tx) => store.countBudgetTimes(tx, { at, reach: 'days', dearest: { input: '1', output: '1' } }), answer: undefined },
  gatherBudgetHours: { call: (tx) => store.gatherBudgetHours(tx, new Date('2030-01-02')), answer: undefined },
  whenSoMuchHasLeft: { call: (tx) => store.whenSoMuchHasLeft(tx, { ...HOUR_ASKED, since: HOUR_ASKED.since! }, { amount: '1', lengthMs: 3_600_000 }), answer: null },
  // a limit of a unit is one for all areas of the Runtime: `read` makes one sum of all, and after it the transaction sees its own area alone
  overAreas: { call: async (tx) => (await store.overAreas(tx, async () => {}), store.listBudgetLines(tx)), answer: [] },
  readBudgetNeeds: { call: (tx) => store.readBudgetNeeds(tx, [{ id: BUDGET_ASKED.id, what: 'runs' }], at, ['sales', 'finance']), answer: [{ line: '0', resting: 0 }] },
  readStudioShares: { call: (tx) => store.readStudioShares(tx), answer: { shares: {}, wanted: {}, heardAt: null } },
  payerOf: { call: (tx, ids) => store.payerOf(tx, ids.runId), answer: null },
  holdBudgetTurns: { call: (tx) => store.holdBudgetTurns(tx), answer: undefined },
  countBudgetTurns: { call: (tx) => store.countBudgetTurns(tx, TURN_ON_ITS_WAY.budgets, { runId: '', callKey: '' }, at), answer: [{ calls: 0, usd: '0', tokens: 0, resting: 0 }] },
  addBudgetTurn: { call: (tx, ids) => store.addBudgetTurn(tx, { ...TURN_ON_ITS_WAY, runId: ids.runId, callKey: 'mine' }), answer: 'refused' },
  endBudgetTurn: { call: (tx, ids) => store.endBudgetTurn(tx, { runId: ids.runId, callKey: TURN_ON_ITS_WAY.callKey }), answer: false },
  addBudgetRest: { call: (tx, ids) => store.addBudgetRest(tx, { ...REST, runId: ids.runId, step: 'mine', firstRun: ids.runId, said: {} }), answer: 'refused' },
  endBudgetRest: { call: (tx, ids) => store.endBudgetRest(tx, { runId: ids.runId, step: REST.step }), answer: undefined },
  listBudgetRests: { call: (tx) => store.listBudgetRests(tx, at), answer: [] },
  wakeBudgetRests: { call: (tx, ids) => store.wakeBudgetRests(tx, [{ runId: ids.runId, step: REST.step }], at), answer: undefined },
  budgetRestOf: { call: (tx, ids) => store.budgetRestOf(tx, ids.runId), answer: null },
  hasAskedBefore: { call: (tx, ids) => store.hasAskedBefore(tx, ids.runId, 'step'), answer: false },
  hasBudgetExtra: { call: (tx) => store.hasBudgetExtra(tx, BUDGET_EXTRA.id), answer: false },
  addBudgetExtra: { call: (tx) => store.addBudgetExtra(tx, { ...BUDGET_EXTRA, amount: '9' }), answer: undefined },
  listBudgetExtras: { call: (tx) => store.listBudgetExtras(tx, [BUDGET_ASKED.window], at), answer: [] },
  addBudgetMarks: { call: (tx) => store.addBudgetMarks(tx, [{ ...BUDGET_MARK, used: '9' }]), answer: [{ ...BUDGET_MARK, used: '9' }] },
  listBudgetMarks: { call: (tx) => store.listBudgetMarks(tx, [BUDGET_ASKED.window]), answer: [] },
  // pages.ts: the same page of the same connection is another one in another area
  listApprovedPages: { call: (tx) => store.listApprovedPages(tx), answer: [] },
  noteSeenVersions: { call: (tx) => store.noteSeenVersions(tx, 'handbook', [{ page: PAGE.page, version: '9.0' }], at), answer: [] },
  deleteApprovedPage: { call: (tx) => store.deleteApprovedPage(tx, PAGE), answer: false },
  putApprovedPage: { call: (tx) => store.putApprovedPage(tx, { ...PAGE, title: 'mine' }), answer: undefined },
  setPagesMessage: { call: (tx) => store.setPagesMessage(tx, [{ ...PAGE, need: 'over' }], 'mine'), answer: undefined },
  // source-answers.ts: the same two sources of the same agent
  listSourceAnswers: { call: (tx) => store.listSourceAnswers(tx), answer: [] },
  putSourceAnswer: { call: (tx) => store.putSourceAnswer(tx, { ...ANSWER, note: 'mine' }), answer: undefined },

  // people.ts
  rolesOf: { call: (tx) => store.rolesOf(tx, PERSON), answer: [] },
  listAreaPeople: { call: (tx) => store.listAreaPeople(tx), answer: [] },
  listRoleTimes: { call: (tx) => store.listRoleTimes(tx), answer: [] },
  listLeavers: { call: (tx) => store.listLeavers(tx), answer: [] },
  holdLeaver: { call: (tx) => store.holdLeaver(tx, 'nobody'), answer: false },
  countRoles: { call: (tx) => store.countRoles(tx), answer: [] },
  rolesOfOthers: { call: (tx) => store.rolesOfOthers(tx, 'nobody'), answer: [] },
  giveRole: { call: (tx) => store.giveRole(tx, { personId: PERSON, role: 'operator', by: 'p', at }), answer: 'new' },
  listAbsent: { call: async (tx) => [...(await store.listAbsent(tx, at))], answer: [] },
  listAbsences: { call: async (tx) => [...(await store.listAbsences(tx, [PERSON], at))], answer: [] },
  sayAway: { call: (tx) => store.sayAway(tx, { personId: PERSON, firstDay: null, lastDay: '2030-01-01', by: 'p', at }), answer: false },
  endAbsence: { call: (tx) => store.endAbsence(tx, PERSON, at), answer: false },
  endAbsencesOver: { call: (tx) => store.endAbsencesOver(tx, new Date('2040-01-01')), answer: [] },
  endRolesOver: { call: (tx) => store.endRolesOver(tx, new Date('2040-01-01')), answer: [] },
  todayOf: { call: (tx) => store.todayOf(tx, at), answer: '2026-12-04' },
  takeRoleOf: { call: (tx) => store.takeRoleOf(tx, { personId: PERSON, role: 'operator', source: 'console' }), answer: 'not_there' },
  takeRole: { call: (tx) => store.takeRole(tx, { personId: PERSON, role: 'operator' }), answer: 'not_there' },
  takeEveryRole: { call: (tx) => store.takeEveryRole(tx, PERSON), answer: 'last' },
  addAccessKey: { call: (tx) => store.addAccessKey(tx, { id: 'key-of-sales', name: 'n', hash: 'another hash', start: 'nxa_', role: 'operator', by: 'p', at, endsAt: new Date('2027-01-01') }), answer: undefined },
  listAccessKeys: { call: (tx) => store.listAccessKeys(tx), answer: [] },
  listEndingKeys: { call: (tx) => store.listEndingKeys(tx, { from: new Date(0), until: new Date('2099-01-01'), usedSince: new Date(0) }), answer: [] },
  getAccessKey: { call: (tx) => store.getAccessKey(tx, 'key-of-sales'), answer: null },
  isKeyThere: { call: (tx) => store.isKeyThere(tx, 'client of sales'), answer: false },
  freeEndedClients: { call: (tx) => store.freeEndedClients(tx, 'client of sales', new Date('2100-01-01')), answer: undefined },
  revokeAccessKey: { call: (tx) => store.revokeAccessKey(tx, 'key-of-sales', { by: 'p', at }), answer: null },
  // inbox.ts
  getPersonInArea: { call: (tx) => store.getPersonInArea(tx, PERSON).then((person) => person?.roles), answer: [] },
  // a sign-in belongs to a person and to no area, and only a look at their own search asks for it
  groupsOfPerson: { call: (tx) => store.groupsOfPerson(tx, PERSON), answer: [] },
  countKnownReaders: { call: async (tx) => [await store.countKnownReaders(tx, 'roles', ['operator', 'finance-head', 'nobody']), await store.countKnownReaders(tx, 'emails', ['sam@example.com']), await store.countKnownReaders(tx, 'groups', ['staff'])], answer: [0, 0, 0] },
  findPersonOfDirectory: { call: (tx) => store.findPersonOfDirectory(tx, 'tenant/sales').then((person) => person?.roles), answer: [] },
  // of an address that a package has named itself: whose account it is, so that this person is kept out of a decision
  accountsAt: { call: (tx) => store.accountsAt(tx, ['Sam@example.com']), answer: [PERSON] },
  whoIsOurs: { call: (tx) => store.whoIsOurs(tx, ['sam@example.com', 'lee@example.com']), answer: [] },
  listPeopleFor: { call: (tx) => store.listPeopleFor(tx, { roles: ['operator'], people: [PERSON, 'sam@example.com'] }), answer: [] },
  lockInboxOfRun: { call: (tx, ids) => store.lockInboxOfRun(tx, ids.runId), answer: { isOver: false, isTry: false, mailInCopy: false } },
  senderDoubtOf: { call: (tx, ids) => store.senderDoubtOf(tx, ids.runId), answer: null },
  farAbove: { call: (tx, ids) => store.farAbove(tx, { runId: ids.runId, rule: 'r', role: 'operator', effect: 'final', amount: { value: '9', currency: 'EUR' }, people: 9, records: 9, at: new Date('2030-01-01') }), answer: [] },
  askedOften: { call: (tx) => store.askedOften(tx, { from: new Date(0), to: new Date('2030-01-01') }), answer: { counted: 0, rules: [] } },
  addApproval: { call: (tx, ids) => store.addApproval(tx, approvalIn(ids.runId, 'new')), answer: 'refused' },
  lockApprovalsLike: { call: (tx, ids) => store.lockApprovalsLike(tx, { runId: ids.runId, requestKey: 'refund/1', digest: 'x' }), answer: [] },
  getApproval: { call: async (tx) => [await store.getApproval(tx, 'approval'), await store.getApproval(tx, 'approval', 'wait'), await store.getApproval(tx, 'approval', 'skip')], answer: [null, null, null] },
  holdLiveInbox: { call: (tx, ids) => store.holdLiveInbox(tx, ids.runId), answer: { approvals: [], questions: [] } },
  holdQuestionsAbout: { call: (tx) => store.holdQuestionsAbout(tx, 'approval'), answer: undefined },
  listLiveApprovals: { call: (tx, ids) => store.listLiveApprovals(tx, ids.runId), answer: [] },
  moveApproval: { call: (tx) => store.moveApproval(tx, 'approval', { ...WAITS, nextAt: new Date('2030-01-01'), at }), answer: undefined },
  putApprovalOff: { call: (tx) => store.putApprovalOff(tx, 'approval', { goesAt: new Date('2030-01-01'), at }), answer: undefined },
  putGivenOff: { call: (tx) => store.putGivenOff(tx, 'approval', new Date('2030-01-01')), answer: undefined },
  putApprovalForward: { call: (tx) => store.putApprovalForward(tx, 'approval'), answer: undefined },
  holdApproval: { call: (tx) => store.holdApproval(tx, 'approval', new Date('2030-01-01')), answer: undefined },
  openAgain: { call: (tx) => store.openAgain(tx, 'approval', at), answer: undefined },
  needNoticesAgain: { call: (tx) => store.needNoticesAgain(tx, 'approval', at), answer: undefined },
  endApproval: { call: (tx) => store.endApproval(tx, 'approval', { state: 'given', reason: null, at }), answer: undefined },
  excludeFromApproval: { call: (tx) => store.excludeFromApproval(tx, 'approval', PERSON), answer: undefined },
  useApproval: { call: (tx) => store.useApproval(tx, 'given', { requestKey: 'refund/2', at }), answer: false },
  giveApprovalBack: { call: (tx, ids) => store.giveApprovalBack(tx, { id: 'used', runId: ids.runId, requestKey: 'refund/3' }), answer: false },
  addQuestion: { call: (tx, ids) => store.addQuestion(tx, questionIn(ids.runId, 'new')), answer: 'refused' },
  // outside.ts
  getOutside: { call: (tx) => store.getOutside(tx, 'jonas', { hold: true }), answer: null },
  listOutside: { call: (tx) => store.listOutside(tx, 'question', 'question', { hold: true }), answer: [] },
  addOutside: { call: (tx) => store.addOutside(tx, outsideOn('question', 'mine')), answer: 'refused' },
  listOutsideDue: { call: (tx) => store.listOutsideDue(tx, new Date('2030-01-01')), answer: [] },
  remindedOutside: { call: (tx) => store.remindedOutside(tx, 'jonas', at), answer: undefined },
  noteCanSettle: { call: (tx) => store.noteCanSettle(tx, 'question', 'question', false), answer: undefined },
  noteOutsideWord: { call: (tx) => store.noteOutsideWord(tx, { id: 'jonas', runId: 'run' }, { said: 'yes', answer: { inline: 'mine' } }), answer: undefined },
  listOutsideWords: { call: (tx) => store.listOutsideWords(tx, 'question', 'question', 'run'), answer: [] },
  endOutside: { call: (tx) => store.endOutside(tx, 'jonas', { state: 'taken_back', by: PERSON, at }), answer: undefined },
  askOutsideAgain: { call: (tx) => store.askOutsideAgain(tx, { id: 'jonas', endsAt: new Date('2031-01-01'), remindedAt: null }, at), answer: undefined },
  renewOutside: { call: (tx) => store.renewOutside(tx, 'jonas', { link: SEALED, at, remindAt: at, endsAt: at }), answer: undefined },
  noteOutsideCode: { call: (tx) => store.noteOutsideCode(tx, 'jonas', { hash: 'mine', at, codes: 1, since: at }), answer: undefined },
  dropOutsideCode: { call: (tx) => store.dropOutsideCode(tx, 'jonas', 'code of jonas'), answer: undefined },
  countOutsideTry: { call: (tx) => store.countOutsideTry(tx, 'jonas', at), answer: undefined },
  openOutside: { call: (tx) => store.openOutside(tx, 'jonas', { hash: 'mine', until: at, at }), answer: undefined },
  addOutsideMail: { call: (tx) => store.addOutsideMail(tx, { outsideId: 'jonas', kind: 'remind', linkNumber: 1 }, at), answer: 'refused' },
  takeOutsideMail: { call: (tx) => store.takeOutsideMail(tx, new Date('2030-01-01'), new Date('2030-01-02')), answer: null },
  listOutsideMails: { call: (tx) => store.listOutsideMails(tx, ['jonas']), answer: [] },
  beginOutsideMail: { call: (tx) => store.beginOutsideMail(tx, OUTSIDE_MAIL), answer: undefined },
  outsideMailArrived: { call: (tx) => store.outsideMailArrived(tx, { id: 'jonas', linkNumber: 1 }, at), answer: undefined },
  endOutsideMail: { call: (tx) => store.endOutsideMail(tx, OUTSIDE_MAIL, 'sent', at), answer: false },
  delayOutsideMail: { call: (tx) => store.delayOutsideMail(tx, OUTSIDE_MAIL, at, { counts: true }), answer: undefined },
  hurryOutsideMails: { call: (tx) => store.hurryOutsideMails(tx, at, at), answer: 0 },
  packageBehind: { call: (tx, ids) => store.packageBehind(tx, ids.runId), answer: '' },
  isOfArea: { call: (tx) => store.isOfArea(tx, 'sam@example.com', []), answer: false },
  listOutsideDomains: { call: (tx) => store.listOutsideDomains(tx), answer: [] },
  getOutsideDomain: { call: (tx) => store.getOutsideDomain(tx, 'partner.test', { hold: true }), answer: null },
  lockOutsideRules: { call: (tx) => store.lockOutsideRules(tx), answer: undefined },
  putOutsideDomain: { call: (tx) => store.putOutsideDomain(tx, { ...PARTNER, packages: null }), answer: undefined },
  deleteOutsideDomain: { call: (tx) => store.deleteOutsideDomain(tx, 'partner.test'), answer: false },
  getOutsideRules: { call: (tx) => store.getOutsideRules(tx), answer: null },
  putOutsideRules: { call: (tx) => store.putOutsideRules(tx, { ...PARTNER, kinds: ['text'] }), answer: undefined },
  getMailDesignChoice: { call: (tx) => store.getMailDesignChoice(tx), answer: null },
  putMailDesignChoice: { call: (tx) => store.putMailDesignChoice(tx, { design: 'claims', ...CHOSEN }), answer: undefined },
  listMailFronts: { call: (tx) => store.listMailFronts(tx), answer: [] },
  isMailFront: { call: (tx) => store.isMailFront(tx, IN_FRONT), answer: false },
  addMailFront: { call: (tx) => store.addMailFront(tx, { address: IN_FRONT, ...CHOSEN }), answer: true },
  deleteMailFront: { call: (tx) => store.deleteMailFront(tx, IN_FRONT), answer: false },
  takeOutsideLinks: { call: (tx) => store.takeOutsideLinks(tx, { ...OLD_KEY, after: '' }), answer: [] },
  putOutsideLink: { call: (tx) => store.putOutsideLink(tx, { id: 'jonas', ...SEALED }), answer: undefined },
  listSameQuestions: { call: (tx) => store.listSameQuestions(tx, 'question'), answer: [] },
  getQuestion: { call: async (tx, ids) => [await store.getQuestion(tx, { id: 'question' }), await store.getQuestion(tx, { runId: ids.runId, requestKey: 'ask' }), await store.getQuestion(tx, { id: 'question' }, 'skip')], answer: [null, null, null] },
  listQuestionsOfRun: { call: (tx, ids) => store.listQuestionsOfRun(tx, ids.runId), answer: [] },
  listQuestionsFor: { call: (tx) => store.listQuestionsFor(tx, 'ask'), answer: [] },
  listQuestionsAbout: { call: (tx) => store.listQuestionsAbout(tx, 'approval'), answer: [] },
  listOpenQuestions: { call: (tx, ids) => store.listOpenQuestions(tx, ids.runId), answer: [] },
  moveQuestion: { call: (tx) => store.moveQuestion(tx, 'question', { ...WAITS, nextAt: new Date('2030-01-01'), at }), answer: undefined },
  endQuestion: { call: (tx, ids) => store.endQuestion(tx, { id: 'question', runId: ids.runId, about: null }, { state: 'over', reason: null, at }), answer: undefined },
  addQuestionFile: { call: (tx) => store.addQuestionFile(tx, fileOf('new')), answer: 'refused' },
  listQuestionFiles: { call: (tx) => store.listQuestionFiles(tx, 'question'), answer: [] },
  getQuestionFile: { call: (tx) => store.getQuestionFile(tx, 'letter'), answer: null },
  getQuestionFiles: { call: (tx) => store.getQuestionFiles(tx, ['file', 'gone-letter']), answer: [] },
  listQuestionFilesOfCase: { call: (tx, ids) => store.listQuestionFilesOfCase(tx, ids.caseId), answer: [] },
  addFile: { call: (tx) => store.addFile(tx, givenFile(FILE.new), { files: 1, bytes: 10 }), answer: true },
  getFile: { call: async (tx) => [await store.getFile(tx, FILE.coming), await store.getFile(tx, FILE.given)], answer: [null, null] },
  getFiles: { call: (tx) => store.getFiles(tx, [FILE.coming, FILE.given]), answer: new Map() },
  addFilePart: { call: (tx) => store.addFilePart(tx, { id: FILE.coming, from: 0, part: { name: 'b'.repeat(64), size: 1 }, until: at }), answer: null },
  addPartOfLink: { call: (tx) => store.addPartOfLink(tx, { id: FILE.waiting, from: 1, part: { name: 'b'.repeat(64), size: 0 } }), answer: null },
  endFile: { call: (tx) => store.endFile(tx, FILE.coming), answer: null },
  takeLook: { call: (tx) => store.takeLook(tx, FILE.waiting, new Date('2030-01-01'), new Date('2031-01-01')), answer: null },
  keepLook: { call: (tx) => store.keepLook(tx, FILE.waiting, new Date('2031-01-01')), answer: false },
  letGoOfLook: { call: (tx) => store.letGoOfLook(tx, FILE.waiting), answer: undefined },
  endLook: { call: (tx) => store.endLook(tx, FILE.waiting, { state: 'refused', why: 'virus', finding: 'x', ...LOOKED }), answer: null },
  giveFilesToRun: { call: (tx, ids) => store.giveFilesToRun(tx, [{ id: FILE.ready, field: 'invoice' }], ids), answer: false },
  findCameFile: { call: (tx, ids) => store.findCameFile(tx, { runId: ids.runId, ...CAME }), answer: null },
  listFilesOfRuns: { call: (tx, ids) => store.listFilesOfRuns(tx, [ids.runId]), answer: [] },
  listFilesBehind: { call: (tx, ids) => store.listFilesBehind(tx, ids.runId), answer: [] },
  listGivenFilesOfCase: { call: (tx, ids) => store.listGivenFilesOfCase(tx, ids.caseId), answer: [] },
  dropFile: { call: (tx) => store.dropFile(tx, FILE.ready), answer: false },
  dropOldFiles: { call: (tx) => store.dropOldFiles(tx, new Date('2040-01-01')), answer: 0 },
  listGoneFiles: { call: (tx) => store.listGoneFiles(tx), answer: [] },
  takeFileKeys: { call: (tx) => store.takeFileKeys(tx, { ...OLD_KEY, after: '' }), answer: [] },
  putFileKey: { call: (tx) => store.putFileKey(tx, { id: FILE.ready, ...OTHER }), answer: undefined },
  forgetFile: { call: (tx) => store.forgetFile(tx, FILE.gone), answer: undefined },
  addMadeFile: { call: (tx, ids) => store.addMadeFile(tx, { ...madeFile(FILE.other, ids), name: 'other.png' }), answer: 'refused' },
  addUnfit: { call: (tx, ids) => store.addUnfit(tx, { ...madeFile(FILE.other, ids), name: 'other.json' }), answer: 'refused' },
  addWrittenFile: { call: async (tx, ids) => (await store.addWrittenFile(tx, { ...writtenFile(FILE.other, ids), name: 'other.docx' }, MOST_WRITTEN)).kind, answer: 'refused' },
  lastWritten: { call: (tx, ids) => store.lastWritten(tx, { caseId: ids.caseId, name: 'letter.docx' }), answer: null },
  listDrawn: { call: (tx, ids) => store.listDrawn(tx, { runId: ids.runId, ...DRAWN }), answer: [] },
  listWritten: { call: (tx, ids) => store.listWritten(tx, { caseId: ids.caseId, name: 'letter.docx' }), answer: [] },
  keepPages: { call: (tx) => store.keepPages(tx, { id: FILE.letter, pages: 9 }), answer: undefined },
  listPrintsOf: { call: (tx) => store.listPrintsOf(tx, FILE.letter), answer: [] },
  replacedBy: { call: (tx, ids) => store.replacedBy(tx, { id: FILE.made, runId: ids.runId }), answer: null },
  countMadeFiles: { call: (tx, ids) => store.countMadeFiles(tx, { runId: ids.runId, step: 'read' }), answer: 0 },
  listMadeFiles: { call: (tx, ids) => store.listMadeFiles(tx, [ids.runId]), answer: [] },
  runsForTalksOf: { call: (tx, ids) => store.runsForTalksOf(tx, { runIds: [ids.runId], personId: PERSON }), answer: new Set() },
  receiptOfProgram: { call: (tx, ids) => store.receiptOfProgram(tx, { runId: ids.runId, requestKey: 'program' }), answer: null },
  placesOfMadeFiles: { call: (tx, ids) => store.placesOfMadeFiles(tx, [{ id: FILE.made, caseId: ids.caseId }]), answer: new Map() },
  // area-files.ts
  listAreaFiles: { call: (tx) => store.listAreaFiles(tx, {}), answer: [] },
  countAreaFiles: { call: (tx) => store.countAreaFiles(tx, {}), answer: { files: 0, bytes: 0 } },
  getAreaFiles: { call: (tx) => store.getAreaFiles(tx, [FILE.given, 'file', 'gone-letter']), answer: [] },
  noteFoundInFile: { call: async (tx) => [await store.noteFoundInFile(tx, FILE.given, ['iban']), await store.noteFoundInFile(tx, 'file', ['iban'])], answer: [undefined, undefined] },
  holdCaseToDelete: { call: (tx, ids) => store.holdCaseToDelete(tx, ids.caseId), answer: { state: 'forgotten', endedAt: null } },
  dropFilesOfCase: { call: (tx, ids) => store.dropFilesOfCase(tx, ids.caseId, [FILE.given, FILE.letter, 'file']), answer: [] },
  listRunsOfCase: { call: (tx, ids) => store.listRunsOfCase(tx, ids.caseId), answer: [] },
  listFileDays: { call: (tx) => store.listFileDays(tx, at), answer: [] },
  listFilesPastTime: { call: (tx) => store.listFilesPastTime(tx, { now: new Date('2040-01-01'), areaDays: 1 }), answer: [] },
  listGoneAnswerFiles: { call: (tx) => store.listGoneAnswerFiles(tx), answer: [] },
  forgetAnswerFile: { call: (tx) => store.forgetAnswerFile(tx, 'gone-letter'), answer: undefined },
  listLegalHolds: { call: (tx) => store.listLegalHolds(tx), answer: [] },
  holdLegalHold: { call: (tx) => store.holdLegalHold(tx, 'hold-of-sales'), answer: null },
  takeCaseToHold: { call: (tx, ids) => store.takeCaseToHold(tx, ids.caseId), answer: null },
  isCaseHeld: { call: (tx) => store.isCaseHeld(tx, HELD_CASE), answer: false },
  namesOfHeldFiles: { call: (tx, ids) => store.namesOfHeldFiles(tx, ids.caseId), answer: [] },
  // page-pieces.ts
  listPagePieces: { call: (tx) => store.listPagePieces(tx, FILE.given), answer: [] },
  listPagePiecesOfRun: { call: (tx, ids) => store.listPagePiecesOfRun(tx, ids.runId), answer: [] },
  countPagePieces: { call: (tx) => store.countPagePieces(tx, [FILE.given]), answer: new Map() },
  getPagePieces: { call: (tx) => store.getPagePieces(tx, FILE.given, 2), answer: null },
  takePieces: { call: (tx, ids) => store.takePieces(tx, { fileId: FILE.given, page: 1, runId: ids.runId, reader: 'main', model: null, now: new Date('2030-01-01'), busyUntil: new Date('2031-01-01') }), answer: 'refused' },
  countPiecesSeen: { call: (tx) => store.countPiecesSeen(tx, FILE.given), answer: 0 },
  postponePieces: { call: (tx) => store.postponePieces(tx, { fileId: FILE.given, pages: [1], now: new Date('2030-01-01'), until: new Date('2030-01-02') }), answer: undefined },
  countPiecesOfFile: { call: (tx) => store.countPiecesOfFile(tx, FILE.given), answer: 0 },
  keepPieces: { call: (tx) => store.keepPieces(tx, { fileId: FILE.given, page: 1, was: at, busyUntil: new Date('2031-01-01') }), answer: false },
  letGoOfPieces: { call: (tx) => store.letGoOfPieces(tx, { fileId: FILE.given, page: 1, was: at, at }), answer: undefined },
  putPieces: { call: (tx) => store.putPieces(tx, { fileId: FILE.given, page: 1, was: at }, { state: 'failed', why: 'broken', costUsd: '1' }), answer: false },
  correctPieces: { call: (tx) => store.correctPieces(tx, { fileId: FILE.given, page: 2, version: 2 }, { ...FOUND_ON_PAGE, content: new Uint8Array([9]) }), answer: false },
  listDuePieces: { call: (tx) => store.listDuePieces(tx, new Date('2030-01-01'), 10), answer: [] },
  askForPieces: { call: (tx, ids) => store.askForPieces(tx, { fileId: FILE.given, runId: ids.runId, pages: [77], now: at }), answer: 'refused' },
  passOverPieces: { call: (tx, ids) => store.passOverPieces(tx, { fileId: FILE.given, runId: ids.runId, pages: [78] }), answer: 'refused' },
  letPiecesBe: { call: (tx) => store.letPiecesBe(tx, FILE.given), answer: undefined },
  isTurnOfTalk: { call: (tx, ids) => store.isTurnOfTalk(tx, ids.runId), answer: false },
  takeLockTry: { call: (tx) => store.takeLockTry(tx, FILE.given, { at, since: new Date(0) }), answer: false },
  keepUnlocked: { call: (tx) => store.keepUnlocked(tx, FILE.given, null, { parts: [{ name: 'p0', size: 1 }], size: 1, type: 'application/pdf', digest: 'open', isPartly: false, at: at.toISOString(), by: { kind: 'person', id: PERSON } }), answer: false },
  needsNoPassword: { call: (tx) => store.needsNoPassword(tx, FILE.given), answer: undefined },
  forgetPagesOf: { call: (tx) => store.forgetPagesOf(tx, FILE.given), answer: undefined },
  setFileReading: { call: (tx) => store.setFileReading(tx, { fileId: FILE.given, was: null, level: 'everything' }), answer: false },
  readingOfFile: { call: (tx) => store.readingOfFile(tx, FILE.given), answer: undefined },
  holdPageMoney: { call: (tx) => store.holdPageMoney(tx, { fileId: FILE.given, page: 1, was: at, day: '2026-12-05', usd: '0.1', mostADay: '1', mostAFile: '1' }), answer: 'gone' },
  settlePageMoney: { call: (tx) => store.settlePageMoney(tx, '2026-12-05', '0.5', '0'), answer: undefined },
  pageMoneyOf: { call: (tx) => store.pageMoneyOf(tx, '2026-12-05'), answer: { usd: '0', pages: 0 } },
  // page-reading-tests.ts
  addReadingTest: { call: async (tx) => (await store.addReadingTest(tx, { ...READING_TEST, id: 'other', at }))?.id, answer: 'other' },
  getReadingTest: { call: (tx) => store.getReadingTest(tx, READING_TEST.id), answer: null },
  listReadingTests: { call: async (tx) => (await store.listReadingTests(tx, 10)).filter(({ id }) => id === READING_TEST.id), answer: [] },
  takeReadingTest: { call: async (tx) => (await store.takeReadingTest(tx, { now: new Date('2031-01-01'), until: new Date('2032-01-01') }))?.id === READING_TEST.id, answer: false },
  keepReadingTest: { call: (tx) => store.keepReadingTest(tx, { id: READING_TEST.id, was: at, until: null }), answer: false },
  putReadingTest: { call: (tx) => store.putReadingTest(tx, { id: READING_TEST.id, from: 0 }, { done: 9, score: {}, ms: 1, costUsd: '1' }), answer: false },
  endReadingTest: { call: (tx) => store.endReadingTest(tx, READING_TEST.id, { state: 'stopped', at }), answer: null },
  forgetReadingTests: { call: (tx) => store.forgetReadingTests(tx, 0), answer: undefined },
  holdTestMoney: { call: (tx) => store.holdTestMoney(tx, { day: '2026-12-05', usd: '0.9', isAgain: false, mostADay: '1' }), answer: true },
  // amounts-in-parts.ts
  lockParts: { call: (tx) => store.lockParts(tx, 'whose'), answer: undefined },
  addAmountInParts: { call: (tx, ids) => store.addAmountInParts(tx, { attemptId: ids.attemptId, belongs: 'whose', currency: 'EUR', amount: '5', at }), answer: 'refused' },
  sumOfParts: { call: (tx) => store.sumOfParts(tx, { belongs: ['whose'], currency: 'EUR', since: new Date(0), own: null }), answer: { sum: '0', count: 0, since: null } },
  deleteOldAmountsInParts: { call: (tx) => store.deleteOldAmountsInParts(tx, new Date('2100-01-01')), answer: undefined },
  // documents-read.ts
  listReadsOf: { call: (tx) => store.listReadsOf(tx, DOCUMENT_READ), answer: [] },
  // known-places.ts
  lockPlaces: { call: (tx) => store.lockPlaces(tx, 'whose'), answer: undefined },
  addPlace: { call: (tx, ids) => store.addPlace(tx, { attemptId: ids.attemptId, belongs: 'whose', place: 'where', at }), answer: 'refused' },
  placesSeen: { call: (tx) => store.placesSeen(tx, { belongs: ['whose'], place: ['where'], since: new Date(0), own: null }), answer: { here: 0, elsewhere: 0, since: null, last: null, lastAttempt: null } },
  deleteOldPlaces: { call: (tx) => store.deleteOldPlaces(tx, new Date('2100-01-01')), answer: undefined },
  // left-there.ts
  addLeft: { call: (tx, ids) => store.addLeft(tx, { attemptId: ids.attemptId, record: 'record', value: 'value', at, fields: { limit: 'digest' }, agreedAt: null }), answer: 'refused' },
  listLeft: { call: (tx, ids) => store.listLeft(tx, { record: ['record'], fields: ['limit'], own: { runId: ids.runId, requestKey: 'none', agent: null } }), answer: [] },
  keepAsItIs: { call: (tx, ids) => store.keepAsItIs(tx, ids.attemptId, { at, approvalId: 'approval', now: 'now' }), answer: undefined },
  deleteOldLeft: { call: (tx) => store.deleteOldLeft(tx, new Date('2100-01-01')), answer: undefined },
  // files-met.ts
  addFilesMet: { call: (tx, ids) => store.addFilesMet(tx, ids.runId, [{ file: FILE_MET, mark: '2', size: 3, digest: null }], { observationId: null, at }), answer: 'refused' },
  getFileMet: { call: (tx, ids) => store.getFileMet(tx, ids.runId, FILE_MET), answer: null },
  // file-readings.ts
  readingsOf: { call: (tx, ids) => store.readingsOf(tx, [{ id: FILE.given, caseId: ids.caseId }]), answer: new Map() },
  listPiles: { call: (tx, ids) => store.listPiles(tx, ids.runId), answer: [] },
  usedPapersOf: { call: (tx, ids) => store.usedPapersOf(tx, [{ id: FILE.given, caseId: ids.caseId }]), answer: new Map() },
  // page-waits.ts
  putPageWait: { call: (tx, ids) => store.putPageWait(tx, { id: 'pages-new', fileId: FILE.given, runId: ids.runId, pages: [1], askedAt: at }, 'draft/file'), answer: 'refused' },
  listPageWaits: { call: (tx) => store.listPageWaits(tx, { tellAgain: new Date('2031-01-01'), limit: 10 }), answer: [] },
  takePageWaits: { call: (tx) => store.takePageWaits(tx, ['pages-there'], { at, tellAgain: new Date('2031-01-01') }), answer: [] },
  endPageWaits: { call: (tx) => store.endPageWaits(tx, ['pages-there']), answer: undefined },
  // read-pages.ts
  listReadPages: { call: (tx) => store.listReadPages(tx, FILE.given), answer: [] },
  listReadPagesOfRun: { call: (tx, ids) => store.listReadPagesOfRun(tx, ids.runId), answer: [] },
  getReadPage: { call: (tx) => store.getReadPage(tx, FILE.given, 1), answer: null },
  countReadPages: { call: (tx) => store.countReadPages(tx, [FILE.given]), answer: new Map() },
  takePage: { call: (tx, ids) => store.takePage(tx, { fileId: FILE.given, page: 1, runId: ids.runId, now: new Date('2030-01-01'), busyUntil: new Date('2031-01-01') }), answer: 'refused' },
  keepPage: { call: (tx) => store.keepPage(tx, { fileId: FILE.given, page: 1, was: at, busyUntil: new Date('2031-01-01') }), answer: false },
  letGoOfPage: { call: (tx) => store.letGoOfPage(tx, { fileId: FILE.given, page: 1, was: at }), answer: undefined },
  putPage: { call: (tx) => store.putPage(tx, { fileId: FILE.given, page: 1 }, { state: 'blank', at }), answer: undefined },
  correctPage: { call: (tx) => store.correctPage(tx, { fileId: FILE.given, page: 2, version: 1 }, { words: 1, unsure: 0, certainty: 100, content: new Uint8Array([9]) }), answer: false },
  listAsksForFiles: { call: (tx, ids) => store.listAsksForFiles(tx, { caseId: ids.caseId, files: ['a'] }), answer: [] },
  listNamingFile: { call: (tx, ids) => store.listNamingFile(tx, { id: 'letter', caseId: ids.caseId, questionId: 'none' }, ['approver']), answer: { approvals: [], questions: [] } },
  listAskedWithFile: { call: (tx, ids) => store.listAskedWithFile(tx, { id: FILE.given, runId: ids.runId }, at), answer: [] },
  listApprovalsWithFile: { call: (tx, ids) => store.listApprovalsWithFile(tx, { id: FILE.given, runId: ids.runId }, ['approver']), answer: [] },
  addDecision: { call: (tx) => store.addDecision(tx, decisionOn('approval', 'new', 'no')), answer: 'refused' },
  listVotes: { call: (tx) => store.listVotes(tx, ['given']), answer: [] },
  listDecisionsOfRun: { call: (tx, ids) => store.listDecisionsOfRun(tx, ids.runId), answer: [] },
  listDecisions: { call: (tx) => store.listDecisions(tx, 'given'), answer: [] },
  listDue: { call: (tx) => store.listDue(tx, new Date('2030-01-01')), answer: [] },
  nextOfInbox: { call: (tx) => store.nextOfInbox(tx), answer: { at: null, signalDue: false } },
  listSignalsDue: { call: (tx) => store.listSignalsDue(tx), answer: [] },
  endSignal: { call: (tx) => store.endSignal(tx, 'approval', 'given'), answer: undefined },
  listInbox: { call: (tx) => store.listInbox(tx, { personId: PERSON, who: ['operator'] }), answer: [] },
  countInbox: { call: (tx) => store.countInbox(tx, { personId: PERSON, who: ['operator'] }), answer: 0 },
  listApprovalsOfRun: { call: (tx, ids) => store.listApprovalsOfRun(tx, ids.runId), answer: [] },
  listApprovalsOfRequest: { call: (tx, ids) => store.listApprovalsOfRequest(tx, { runId: ids.runId, requestKey: 'refund/1' }), answer: [] },
  listWantedInstead: { call: (tx, ids) => store.listWantedInstead(tx, ids.runId), answer: [] },
  listApprovalsAlike: { call: (tx) => store.listApprovalsAlike(tx, 'approval'), answer: [] },
  // a notice names no row by a key: the reader of the notice looks for it in the area
  addNotices: { call: (tx) => store.addNotices(tx, { about: 'approval', id: 'approval' }, 'asked', [PERSON], at), answer: undefined },
  addNoticesAgain: { call: (tx) => store.addNoticesAgain(tx, { about: 'stop', id: 'over' }, 'cases_end', [PERSON], at), answer: undefined },
  takeNotices: { call: (tx) => store.takeNotices(tx, new Date('2030-01-01'), at, new Date('2030-01-02')), answer: null },
  endNotices: { call: (tx) => store.endNotices(tx, ['notice'], 'sent', at), answer: undefined },
  noteNotReached: { call: (tx) => store.noteNotReached(tx, PERSON, { because: 'refused', code: null }, at), answer: undefined },
  noteMailGoes: { call: (tx) => store.noteMailGoes(tx), answer: undefined },
  noteReached: { call: (tx) => store.noteReached(tx, PERSON), answer: undefined },
  listNotReached: { call: (tx) => store.listNotReached(tx, 'approval'), answer: [] },
  sendToNewAddresses: { call: (tx) => store.sendToNewAddresses(tx, at), answer: 0 },
  delayNotices: { call: (tx) => store.delayNotices(tx, ['notice'], at), answer: undefined },
  hurryNotices: { call: (tx) => store.hurryNotices(tx, at, at), answer: 0 },
  addManyNotices: { call: (tx) => store.addManyNotices(tx, [{ about: 'approval', id: 'approval', kind: 'remind', person: PERSON }], at), answer: undefined },
  listNoticeReaders: { call: (tx) => store.listNoticeReaders(tx, ['approval']), answer: new Map() },
  addressesOfLeft: { call: (tx) => store.addressesOfLeft(tx, ['lee@example.com']), answer: new Set() },
  deleteOldNotices: { call: (tx) => store.deleteOldNotices(tx, new Date('2030-01-01')), answer: 0 },
  // open-asked.ts
  rolesMark: { call: (tx) => store.rolesMark(tx, at), answer: '' },
  listEverybody: { call: (tx) => store.listEverybody(tx), answer: [] },
  listOpenAsked: { call: (tx) => store.listOpenAsked(tx, 'try:tester'), answer: [] },
  whoHasNotHeard: { call: (tx) => store.whoHasNotHeard(tx, [{ ids: ['approval'], people: ['lee'] }], ['asked']), answer: [{ id: 'approval', person: 'lee' }] },
  giveQuestionTo: { call: (tx) => store.giveQuestionTo(tx, 'question', 'operator'), answer: false },
  // record-lists.ts
  listRunRecordEnds: { call: (tx, ids) => store.listRunRecordEnds(tx, { runId: ids.runId }), answer: [] },
  getAreaRecordEnd: { call: (tx) => store.getAreaRecordEnd(tx), answer: { number: 0, digest: null, highest: 0 } },
  // it may name the run, as text, and changes nothing in it
  addRecordList: { call: (tx, ids) => store.addRecordList(tx, listWith(1), [{ runId: ids.runId, number: 9, digest: 'x' }]), answer: true },
  listRecordLists: { call: (tx) => store.listRecordLists(tx), answer: [] },
  findBrokenList: { call: (tx) => store.findBrokenList(tx), answer: null },
  lastRecordList: { call: (tx) => store.lastRecordList(tx), answer: null },
  getRecordList: { call: (tx) => store.getRecordList(tx, 1), answer: null },
  listRunsOfList: { call: (tx) => store.listRunsOfList(tx, 1), answer: [] },
  lastListOfRun: { call: (tx, ids) => store.lastListOfRun(tx, ids.runId), answer: null },
  lastListsOfRuns: { call: (tx, ids) => store.lastListsOfRuns(tx, [ids.runId]), answer: new Map() },
  listLostRuns: { call: (tx) => store.listLostRuns(tx), answer: [] },
  // record-deletion.ts
  holdArea: { call: (tx) => store.holdArea(tx), answer: undefined },
  getRecordTime: { call: (tx) => store.getRecordTime(tx, at), answer: null },
  takeOldRuns: { call: (tx) => store.takeOldRuns(tx, new Date('2030-01-01')), answer: [] },
  // the area has no time for its records; and the run is not in it
  deleteRunRecords: { call: (tx, ids) => store.deleteRunRecords(tx, [ids.runId]), answer: 'refused' },
  markRecordsDeleted: { call: (tx, ids) => store.markRecordsDeleted(tx, [ids.runId], 1), answer: undefined },
  listRunsDeletedBy: { call: (tx) => store.listRunsDeletedBy(tx, 7), answer: [] },
  forgetRuns: { call: (tx, ids) => store.forgetRuns(tx, ids.caseId, [ids.runId]), answer: [] },
  letEngineForget: { call: (tx, ids) => store.letEngineForget(tx, [ids.runId]), answer: undefined },
  // leaving.ts
  listLeaving: { call: (tx) => store.listLeaving(tx, new Date('2030-01-01')), answer: [] },
  takeWorkOf: { call: (tx, ids) => store.takeWorkOf(tx, ids.runId), answer: { runs: [], leaving: [] } },
  lookLater: { call: (tx, ids) => store.lookLater(tx, [{ runId: ids.runId, what: 'answer', number: 1 }], new Date('2040-01-01')), answer: undefined },
  addLeaving: { call: (tx, ids) => store.addLeaving(tx, { runId: ids.runId, what: 'output', number: 0, about: null }, at), answer: 'refused' },
  endLeaving: { call: (tx, ids) => store.endLeaving(tx, [{ runId: ids.runId, what: 'answer', number: 1 }]), answer: undefined },
  forgetLeaving: { call: (tx, ids) => store.forgetLeaving(tx, [ids.runId]), answer: undefined },
  letResultsLeave: { call: (tx, ids) => store.letResultsLeave(tx, [ids.runId], { events: {}, steps: [], values: [] }), answer: 'refused' },
  emptyQuestions: { call: (tx, ids) => store.emptyQuestions(tx, [ids.attemptId]), answer: undefined },
  eventsThatLeft: { call: (tx, ids) => store.eventsThatLeft(tx, ids.runId, [1]), answer: new Set() },
  stepsThatLeft: { call: (tx, ids) => store.stepsThatLeft(tx, [ids.runId]), answer: new Set() },
  forgetCase: { call: (tx, ids) => store.forgetCase(tx, ids.caseId), answer: null },
  deleteOldCaseKeys: { call: (tx) => store.deleteOldCaseKeys(tx, new Date('2030-01-01')), answer: undefined },
  listCleanUps: { call: (tx) => store.listCleanUps(tx), answer: [] },
  endCleanUp: { call: (tx, ids) => store.endCleanUp(tx, ids.runId, 'record'), answer: false },
  noteNothingDone: { call: (tx) => store.noteNothingDone(tx, 'a-1', 'Nothing was done.'), answer: undefined },
  // releases.ts
  addRelease: {
    // the same version may be installed in both, with another digest too
    call: (tx) =>
      store.addRelease(tx, { id: 'mine', package: 'refunds', version: '1.0.0', digest: store.sha256('x'), format: 'nexgile.agents/v1', signer: 's', signedAt: at, statement: {}, archive: { digest: store.sha256('y'), size: 1 }, needsConnections: [], keyIds: [], installedBy: 'p', installedAt: at }),
    answer: { isAdded: true },
  },
  getRelease: { call: (tx, ids) => store.getRelease(tx, ids.releaseId), answer: null },
  holdRelease: { call: (tx, ids) => store.holdRelease(tx, ids.releaseId), answer: null },
  releaseRevokedAt: { call: (tx, ids) => store.releaseRevokedAt(tx, ids.releaseId), answer: null },
  findRelease: { call: (tx) => store.findRelease(tx, 'refunds', '1.0.0'), answer: null },
  findReleaseByDigest: { call: (tx) => store.findReleaseByDigest(tx, store.sha256('refunds 1.0.0')), answer: null },
  wasReleaseActive: { call: (tx, ids) => store.wasReleaseActive(tx, ids.releaseId), answer: false },
  wasPackageActive: { call: (tx) => store.wasPackageActive(tx, 'refunds'), answer: false },
  whyRetired: { call: (tx, ids) => store.whyRetired(tx, ids.otherReleaseId), answer: null },
  findReleasesOf: { call: (tx) => store.findReleasesOf(tx, [store.sha256('refunds 1.0.0')]), answer: [] },
  releaseForNewRun: { call: (tx) => store.releaseForNewRun(tx, 'refunds'), answer: { kind: 'none' } },
  releaseSpace: { call: (tx) => store.releaseSpace(tx), answer: { releases: 0, bytes: 0, packages: [] } },
  // door.ts: the case and the run of an agent of another kit in another area are not there, and its release starts no run here
  openDoorRun: {
    call: (tx, ids) => store.openDoorRun(tx, { package: 'refunds', agent: 'booker', workflow: 'refund', key: `case of ${ids.runId}`, runId: 'mine', caseId: 'mine', releaseId: ids.releaseId, accessKey: 'key-of-sales', at, deadlineAt: null }),
    answer: 'refused',
  },
  doorRun: { call: (tx, ids) => store.doorRun(tx, { package: 'refunds', agent: 'booker' }, ids.runId), answer: null },
  doorRunById: { call: (tx, ids) => store.doorRunById(tx, ids.runId), answer: null },
  doorRunOfCase: { call: (tx, ids) => store.doorRunOfCase(tx, { package: 'refunds', agent: 'booker', workflow: 'refund' }, `case of ${ids.runId}`), answer: null },
  doorRequest: { call: (tx, ids) => store.doorRequest(tx, ids.runId, ['refund/1', 'refund/2']), answer: null },
  letGoOfDoorCase: { call: (tx, ids) => store.letGoOfDoorCase(tx, ids.runId, at), answer: undefined },
  listSeenByRun: { call: (tx, ids) => store.listSeenByRun(tx, ids.runId, 10), answer: [] },
  listOverdueDoorRuns: { call: (tx) => store.listOverdueDoorRuns(tx, new Date('2030-01-01')), answer: [] },
  makersOfDoorRun: { call: (tx, ids) => store.makersOfDoorRun(tx, ids.runId), answer: [] },
  noteDoorKey: { call: (tx, ids) => store.noteDoorKey(tx, ids.runId, 'key-of-nobody'), answer: undefined },
  listDoorOfRuns: { call: (tx, ids) => store.listDoorOfRuns(tx, [ids.runId]), answer: [] },
  countDoorUse: { call: (tx) => store.countDoorUse(tx, { now: at, since: new Date(0) }), answer: [] },
  // try-worlds.ts
  listTryWorlds: { call: (tx, ids) => store.listTryWorlds(tx, ids.caseId), answer: [] },
  getTryWorld: { call: (tx, ids) => store.getTryWorld(tx, ids.caseId, 'shop'), answer: null },
  addTryWorld: { call: (tx, ids) => store.addTryWorld(tx, { caseId: ids.caseId, place: 'shop', id: 'mine', url: null, urls: {}, at }), answer: 'refused' },
  shareTryWorlds: { call: (tx, ids) => store.shareTryWorlds(tx, { from: ids.caseId, to: 'mine' }), answer: undefined },
  listUnusedTryWorlds: { call: (tx) => store.listUnusedTryWorlds(tx, new Date('2030-01-01')), answer: [] },
  endTryWorld: { call: (tx) => store.endTryWorld(tx, { place: 'shop', id: 'world-of-sales', at }), answer: undefined },
  // agents.ts
  sumCosts: { call: (tx) => store.sumCosts(tx, { from: '2026-12-01', to: '2026-12-31', timeZone: 'Europe/Berlin' }), answer: { total: { costUsd: '0', calls: 0, callsWithoutPrice: 0, runs: 0, tokensIn: 0, tokensOut: 0 }, days: [], agents: [], workflows: [], models: [] } },
  sumCostsOfRecord: { call: (tx) => store.sumCostsOfRecord(tx, { from: '2026-12-01', to: '2026-12-31', timeZone: 'Europe/Berlin' }), answer: { total: { costUsd: '0', calls: 0, callsWithoutPrice: 0, runs: 0, tokensIn: 0, tokensOut: 0 }, days: [], agents: [], workflows: [], models: [] } },
  countOpenRunsOfWorkflows: { call: (tx) => store.countOpenRunsOfWorkflows(tx), answer: [] },
  countOpenRunsWithChoice: { call: (tx) => store.countOpenRunsWithChoice(tx, 'desk-south'), answer: 0 },
  countUnknownOfAgents: { call: (tx) => store.countUnknownOfAgents(tx), answer: [] },
  listAgentActions: { call: (tx) => store.listAgentActions(tx, { package: 'refunds', id: 'booker' }, { since: new Date(0) }), answer: [] },
  listUsedLimits: { call: (tx) => store.listUsedLimits(tx, ['day:2026-12-02']), answer: [] },
  countActionsAtStop: { call: (tx) => store.countActionsAtStop(tx, { covers: 'area', target: '', setAt: at }), answer: { running: 0, done: 0, failed: 0, unknown: 0 } },
  listRetiredPackages: { call: (tx) => store.listRetiredPackages(tx), answer: [] },
  listReleasesInUse: { call: (tx) => store.listReleasesInUse(tx), answer: [] },
  listNewestReleases: { call: (tx) => store.listNewestReleases(tx), answer: [] },
  listReleases: { call: (tx) => store.listReleases(tx), answer: [] },
  signReleaseAgain: { call: (tx, ids) => store.signReleaseAgain(tx, ids.releaseId, { signer: 's', signedAt: at, statement: {}, archive: { digest: store.sha256('y'), size: 1 }, keyIds: [] }), answer: undefined },
  deactivateRelease: { call: (tx, ids) => store.deactivateRelease(tx, ids.releaseId), answer: false },
  setReleaseState: { call: (tx, ids) => store.setReleaseState(tx, ids.releaseId, 'revoked', 'x'), answer: false },
  deleteRelease: { call: (tx, ids) => store.deleteRelease(tx, ids.otherReleaseId), answer: false },
  getActiveRelease: { call: (tx) => store.getActiveRelease(tx, 'refunds'), answer: null },
  findActiveDigest: { call: (tx) => store.findActiveDigest(tx, 'refunds'), answer: null },
  lastSigners: { call: (tx) => store.lastSigners(tx), answer: [] },
  listActiveReleases: { call: (tx) => store.listActiveReleases(tx), answer: [] },
  // another area has releases, and nobody here has a role
  findFirstSteps: { call: (tx) => store.findFirstSteps(tx), answer: { installed: 0, hasOperator: false } },
  listReleasesBefore: { call: (tx) => store.listReleasesBefore(tx), answer: [] },
  listReleasesToActivate: { call: (tx) => store.listReleasesToActivate(tx), answer: [] },
  // attempts.ts and limits.ts
  addAttempt: { call: (tx, ids) => store.addAttempt(tx, attemptIn(ids.runId, 'new')), answer: 'refused' },
  findAttempt: { call: (tx) => store.findAttempt(tx, 'book-refund', 'key of sales'), answer: null },
  findAttemptOfRequest: { call: (tx, ids) => store.findAttemptOfRequest(tx, { runId: ids.runId, requestKey: 'refund/1', action: 'book-refund' }), answer: null },
  findAttemptsReadAs: { call: (tx) => store.findAttemptsReadAs(tx, 'book-refund', { digests: ['reads like the one of sales'], keys: [] }), answer: [] },
  findUndoOf: { call: (tx, ids) => store.findUndoOf(tx, ids.attemptId), answer: null },
  markAttemptAnswered: { call: (tx, ids) => store.markAttemptAnswered(tx, { id: ids.attemptId, runId: ids.runId }, { at, output: { inline: 1 } }), answer: null },
  findContradictedFailure: { call: (tx) => store.findContradictedFailure(tx, 'book-refund', 'key of sales'), answer: null },
  findForgottenAttempt: { call: (tx) => store.findForgottenAttempt(tx, 'book-refund', ['key of sales']), answer: null },
  listPlainKeys: { call: (tx, ids) => store.listPlainKeys(tx, [ids.runId]), answer: [] },
  replacePlainKeys: { call: (tx, ids) => store.replacePlainKeys(tx, [{ id: ids.attemptId, key: `forgotten:k:${'0'.repeat(64)}` }]), answer: undefined },
  wentOutBefore: { call: (tx) => store.wentOutBefore(tx, { action: 'book-refund', keys: ['key of sales'], id: 'other' }, { since: new Date(0), looks: 2, unseenSince: new Date(0) }), answer: false },
  endLooksAtFailures: { call: (tx) => store.endLooksAtFailures(tx, 'book-refund', 'key of sales'), answer: false },
  takeMemoryOver: { call: (tx, ids) => store.takeMemoryOver(tx, ids.attemptId, new Date(0)), answer: null },
  getAttempt: { call: (tx, ids) => store.getAttempt(tx, ids.attemptId), answer: null },
  lockAttempt: { call: (tx, ids) => store.lockAttempt(tx, ids.attemptId), answer: null },
  markAttemptSent: { call: (tx, ids) => store.markAttemptSent(tx, ids.attemptId, { at, answerBy: at, lateMs: 1 }), answer: null },
  attemptGoesOn: { call: (tx, ids) => store.attemptGoesOn(tx, ids.attemptId, 'talk.1', at), answer: undefined },
  takeTurn: { call: (tx) => store.takeTurn(tx, { name: 'a'.repeat(64), holder: 'b'.repeat(64) }, 1_000), answer: true },
  endTurn: { call: (tx) => store.endTurn(tx, { name: 'c'.repeat(64), holder: 'd'.repeat(64) }), answer: undefined },
  memoriesOfRun: { call: (tx, ids) => store.memoriesOfRun(tx, ids.runId, ['another', 'book'], 'besides'), answer: [] },
  keepAttemptMemory: { call: (tx, ids) => store.keepAttemptMemory(tx, ids.attemptId, { page: 1 }), answer: false },
  markAttemptWaits: { call: (tx, ids) => store.markAttemptWaits(tx, ids.attemptId, { waitsFor: 'talk.1', until: at }), answer: null },
  markAttemptLooked: { call: (tx, ids) => store.markAttemptLooked(tx, ids.attemptId, { answerBy: at, keyIsSent: true, looks: 1, lookedAt: at, lookAt: null }), answer: null },
  endAttempt: { call: (tx, ids) => store.endAttempt(tx, { id: ids.attemptId, runId: ids.runId }, { state: 'failed', at, settledBy: 'check', lookAt: null }), answer: null },
  findActions: { call: (tx, ids) => Promise.all([store.findActions(tx, { number: 'receipt-of-sales', limit: 10 }), store.findActions(tx, { number: ids.attemptId, limit: 10 })]), answer: [[], []] },
  addNumbersOf: { call: (tx, ids) => store.addNumbersOf(tx, ids.attemptId, { id: 'number-of-finance' }), answer: undefined },
  contradictAttempt: { call: (tx, ids) => store.contradictAttempt(tx, ids.attemptId, { kind: 'x' }), answer: null },
  noteAttempt: { call: (tx, ids) => store.noteAttempt(tx, ids.attemptId, 'p', at), answer: false },
  countAttemptsForPeople: { call: (tx) => store.countAttemptsForPeople(tx), answer: 0 },
  listAttempts: {
    call: async (tx, ids) => {
      const later = new Date(at.getTime() + 86_400_000)
      const all = []
      for (const which of [{ list: 'run', runId: ids.runId }, { list: 'open' }, { list: 'unknown' }, { list: 'loud' }, { list: 'due', at: later }, { list: 'never_sent', at: later }] as const) all.push(...(await store.listAttempts(tx, which)))
      return all
    },
    answer: [],
  },
  // the same counter is another one in another area, and the attempt is not there
  reserveAmount: {
    call: (tx, ids) => store.reserveAmount(tx, { attemptId: ids.attemptId, counterId: 'counter of sales', limit: 'l', window: 'day:2026-12-04', windowEndsAt: null, currency: 'EUR', amount: '1', max: '10', at }),
    answer: 'refused',
  },
  countReservations: { call: (tx, ids) => store.countReservations(tx, ids.attemptId, 1, at), answer: undefined },
  getCounter: { call: (tx) => store.getCounter(tx, 'counter of sales'), answer: null },
  // workers.ts
  noteWorker: { call: (tx) => store.noteWorker(tx, { keyId: WORKER_KEY, name: 'w', connection: 'prices', functions: [TAX], offer: 'o', at }, MOST), answer: 'refused' },
  touchWorker: { call: (tx) => store.touchWorker(tx, WORKER_KEY, 'w', new Date('2027-01-01')), answer: undefined },
  listWorkers: { call: (tx) => store.listWorkers(tx, { since: at, now: at }), answer: [] },
  listOffered: { call: (tx) => store.listOffered(tx, { ...TAX, connection: 'prices' }, { since: at, now: at }), answer: [] },
  workerKeyHolds: { call: (tx) => store.workerKeyHolds(tx, WORKER_KEY, at), answer: false },
  // computers.ts
  beginComputer: { call: (tx, ids) => store.beginComputer(tx, { ...COMPUTER, runId: ids.runId, title: 'Another one' }), answer: 'refused' },
  getComputer: { call: (tx, ids) => store.getComputer(tx, ids.runId, COMPUTER.step), answer: null },
  listComputers: { call: (tx, ids) => store.listComputers(tx, ids.runId), answer: [] },
  saveComputer: { call: (tx, ids) => store.saveComputer(tx, { ...COMPUTER, runId: ids.runId, times: 9, rules: null, place: null, acts: 9, done: null, takenBy: null, takenAt: null, handAt: null, approvalId: null, questionId: null, questionFor: null, activeMs: 0, workingSince: null, saved: null, seen: null, endedAt: at }), answer: undefined },
  filesOfComputer: { call: (tx, ids) => store.filesOfComputer(tx, { runId: ids.runId, field: 'letter', keys: ['reserve'] }), answer: [] },
  noteRefusedSite: { call: (tx, ids) => store.noteRefusedSite(tx, { runId: ids.runId, step: COMPUTER.step, site: 'shop.example.test', at }), answer: undefined },
  lastRefusedSite: { call: (tx) => store.lastRefusedSite(tx), answer: null },
  askedOnComputer: { call: (tx, ids) => store.askedOnComputer(tx, { runId: ids.runId, questionId: 'sign-in-please' }), answer: null },
  // workbenches.ts
  beginWorkbench: { call: (tx, ids) => store.beginWorkbench(tx, { ...WORKBENCH, runId: ids.runId, title: 'Another one' }), answer: 'refused' },
  getWorkbench: { call: (tx, ids) => store.getWorkbench(tx, ids.runId, WORKBENCH.step), answer: null },
  listWorkbenches: { call: (tx, ids) => store.listWorkbenches(tx, ids.runId), answer: [] },
  listOpenWorkbenches: { call: (tx) => store.listOpenWorkbenches(tx), answer: [] },
  saveWorkbench: {
    call: (tx, ids) => store.saveWorkbench(tx, {
      ...WORKBENCH, runId: ids.runId, times: 9, box: 'a-box', acts: 9, commands: 9, begun: null, allowed: [{ from: 'npm', name: 'left-pad' }], takenBy: null, takenAt: null, handAt: null, approvalId: null, activeMs: 0, workingSince: null,
      running: null, told: null, heard: 0, refused: 0, entries: 9, bytes: 9, place: '/work', keepUntil: at, folderGoneAt: null, endedAt: at,
    }),
    answer: undefined,
  },
  allowedInRun: { call: (tx, ids) => store.allowedInRun(tx, ids.runId), answer: [] },
  listParts: { call: (tx, ids) => store.listParts(tx, { runId: ids.runId, step: WORKBENCH.step }), answer: [] },
  addPart: { call: (tx, ids) => store.addPart(tx, { runId: ids.runId, step: WORKBENCH.step }, PART), answer: 'refused' },
  listFoldersDue: { call: (tx) => store.listFoldersDue(tx, new Date('2030-01-01')), answer: [] },
  forgetFolder: { call: (tx, ids) => store.forgetFolder(tx, { runId: ids.runId, step: WORKBENCH.step }, new Date('2030-01-01')), answer: false },
  listActsOnWorkbench: { call: (tx, ids) => store.listActsOnWorkbench(tx, { runId: ids.runId, step: WORKBENCH.step }, { limit: 10 }), answer: [] },
  numbersOfPackages: { call: (tx, ids) => store.numbersOfPackages(tx, { runId: ids.runId, step: WORKBENCH.step }, [1]), answer: [] },
  // bench-repositories.ts
  listRepositories: { call: (tx, ids) => store.listRepositories(tx, { runId: ids.runId }), answer: [] },
  saveRepository: { call: (tx, ids) => store.saveRepository(tx, { ...REPOSITORY, runId: ids.runId, state: 'failed', holds: Buffer.from('of finance') }), answer: 'refused' },
  addBenchChange: { call: (tx, ids) => store.addBenchChange(tx, ids.runId, { ...CHANGE, holds: 'change-of-finance' }), answer: 'refused' },
  getBenchChange: { call: (tx, ids) => store.getBenchChange(tx, ids.runId, CHANGE), answer: null },
  // file-links.ts
  putFileLink: { call: (tx, ids) => store.putFileLink(tx, linkOf(ids.runId, 'another link')), answer: 'refused' },
  openFileLink: { call: (tx) => store.openFileLink(tx, linkOf('', 'link').digest, { at, most: 9, isLook: false }), answer: null },
  askWorkers: { call: (tx, ids) => store.askWorkers(tx, callOf(ids.runId, 'another-call'), TIMES), answer: 'refused' },
  endOfCall: { call: (tx) => store.endOfCall(tx, 'ended-call'), answer: null },
  awaitSignal: { call: (tx) => store.awaitSignal(tx, 'open-call'), answer: false },
  withdrawCall: { call: (tx) => store.withdrawCall(tx, 'open-call', { at, error: NOBODY, alsoBegun: true }), answer: false },
  deleteWorkerCall: { call: (tx) => store.deleteWorkerCall(tx, 'open-call'), answer: undefined },
  listWaiting: { call: (tx) => store.listWaiting(tx, 'waiting', { connection: 'prices', functions: [TAX], now: at, after: null, limit: 10 }), answer: [] },
  inputOfCall: { call: (tx) => store.inputOfCall(tx, 'open-call'), answer: null },
  putInputOfCall: { call: (tx) => store.putInputOfCall(tx, 'open-call', { ciphertext: new Uint8Array([9]), keyId: 'other' }), answer: undefined },
  // the ids are true, and the area is another one
  listOpenCalls: { call: (tx) => store.listOpenCalls(tx), answer: [] },
  giveCall: { call: (tx) => store.giveCall(tx, 'open-call', { ticket: 't', keyId: WORKER_KEY, worker: 'w', at }), answer: null },
  keepCallSecrets: { call: (tx) => store.keepCallSecrets(tx, { id: 'given-call', ticket: 'ticket' }, SEALED), answer: false },
  secretsOfCall: { call: (tx) => store.secretsOfCall(tx, TICKET), answer: null },
  callOfQuestion: { call: (tx, ids) => store.callOfQuestion(tx, ids.runId, 'open-call'), answer: null },
  takeCallBack: { call: (tx) => store.takeCallBack(tx, { id: 'given-call', ticket: 'ticket' }), answer: false },
  returnCall: { call: (tx) => store.returnCall(tx, TICKET, WORKER_KEY, 10), answer: 'unknown' },
  inviteRun: { call: (tx) => store.inviteRun(tx, 'wanted-call', at), answer: false },
  holdCall: { call: (tx) => store.holdCall(tx, TICKET, WORKER_KEY, at), answer: 'unknown' },
  aboutCall: { call: (tx) => store.aboutCall(tx, 'open-call'), answer: null },
  hearOfCall: { call: (tx) => store.hearOfCall(tx, 'given-call', at), answer: undefined },
  endCall: { call: (tx) => store.endCall(tx, TICKET, WORKER_KEY, { at, error: NOBODY }), answer: 'unknown' },
  tellWorkers: { call: (tx) => store.tellWorkers(tx, {}), answer: undefined },
  listWaitingFor: { call: (tx) => store.listWaitingFor(tx), answer: [] },
  runToTell: { call: (tx) => store.runToTell(tx, 'ended-call'), answer: null },
  endCallSignal: { call: (tx) => store.endCallSignal(tx, 'ended-call'), answer: undefined },
  takeUnanswered: { call: (tx) => store.takeUnanswered(tx, new Date('2030-01-01'), at), answer: [] },
  activateRelease: { call: (tx, ids) => store.activateRelease(tx, { releaseId: ids.otherReleaseId, instead: ids.releaseId, by: 'p', reason: 'r', at }), answer: { isActive: false, activeReleaseId: null } },
}

const TOOL = { pinned: `sha256:${'1'.repeat(64)}`, new: `sha256:${'2'.repeat(64)}` }
const toolChange = (entry: string, kind: 'changed' | 'gone') => ({ package: 'refunds', entry, pinnedDigest: TOOL.pinned, seenDigest: kind === 'gone' ? null : TOOL.new, kind, connection: 'service-desk', tool: 'pay', owner: 'operator', seenAt: at })
const listWith = (runCount: number): store.RecordListRow => ({ number: 1, at, runCount, areaEventNumber: 0, areaEventDigest: null, previousDigest: null, digest: 'd'.repeat(64), keyId: 'k', signature: new Uint8Array(64) })
const attemptIn = (runId: string, id: string): store.NewAttempt => ({ id, runId, caseId: 'c', releaseDigest: 'x', requestKey: 'refund/1', action: 'book-refund', key: 'key of sales', keyFields: ['1'], input: { inline: {} }, inputDigest: 'x', keyIsSent: true, at })

const WAITS: store.InboxTimes = { askedAt: at, remindAt: at, deadlineAt: at, remindStandInAt: null, endsAt: at, lastStep: null, standInAskedAt: null }
const approvalIn = (runId: string, id: string): store.NewApproval => ({ ...WAITS, id, runId, requestKey: 'refund/1', digest: id, rule: 'r', title: 't', effect: 'final', amount: null, request: { inline: {} }, role: 'operator', standIn: null, peopleNeeded: 1, notBy: [], ownAllowed: null, wantedBy: [], retries: 0 })
const questionIn = (runId: string, id: string): store.NewQuestion => ({ ...WAITS, id, runId, requestKey: 'ask', title: 't', request: { inline: {} }, role: 'operator', toPeople: null, standIn: null, about: null })
const fileOf = (id: string): store.QuestionFile => ({ id, questionId: 'question', personId: PERSON, field: 'photo', name: 'a.jpg', type: 'image/jpeg', digest: 'a'.repeat(64), size: 1, told: null, reading: null, addedAt: at })
/** One that the other area keeps for a legal case. */
const HELD_CASE = 'held-case-of-sales'
const fileNumber = (n: number) => `file-0190a1b2-0000-7000-8000-${String(n).padStart(12, '0')}`
const FILE_MET = 'f'.repeat(64)
const DOCUMENT_READ = 'knowledge/refund-rules/prices'
const READING_TEST = { id: 'reads', reader: 'main', model: null, pages: 20, mostUsd: '1', begunBy: 'max' }
const FILE = { coming: fileNumber(1), waiting: fileNumber(2), ready: fileNumber(3), given: fileNumber(4), gone: fileNumber(5), new: fileNumber(6), rule: fileNumber(7), next: fileNumber(8), scan: fileNumber(9), older: fileNumber(10), made: fileNumber(11), other: fileNumber(12), letter: fileNumber(13), nextLetter: fileNumber(14), page: fileNumber(15) }
const linkOf = (runId: string, name: string): store.NewFileLink => ({ digest: store.sha256(new TextEncoder().encode(name)), runId, fileId: FILE.given, requestKey: 'send', connection: 'prices', account: 'prices', at, endsAt: new Date('2030-01-01') })
const givenFile = (id: string): store.NewFile => ({ id, name: 'a.jpg', type: 'image/jpeg', size: 1, digest: null, givenBy: { kind: 'person', id: PERSON }, addedAt: at, until: new Date('2030-01-01'), dataKey: SEALED })
/** A file that a connection of the other area has answered with. */
const CAME = { connection: 'shop', field: 'photo', name: 'a.jpg', digest: 'c'.repeat(64) }
/** What a program of an agent has written in the run of this area. */
const madeFile = (id: string, { runId, caseId }: Pick<Ids, 'runId' | 'caseId'>): store.MadeFile => ({
  id, name: 'chart.png', type: 'image/png', size: 1, hasPassword: false, lookedBy: null, givenBy: { kind: 'agent', id: 'refund-agent' }, addedAt: at, digest: 'a'.repeat(64), parts: [{ name: 'e'.repeat(64), size: 1 }], dataKey: SEALED,
  runId, caseId, step: 'read', requestKey: 'program',
})
/** The call in which a model has made the next letter: one that draws letters, so that the test needs no third file. */
const DRAWN = { step: 'letter', requestKey: 'letter' }
const writtenFile = (id: string, ids: Pick<Ids, 'runId' | 'caseId'>): store.WrittenFile => ({ ...madeFile(id, ids), name: 'letter.docx', givenBy: { kind: 'workflow', id: 'refund' }, step: 'letter', requestKey: 'letter', digest: id.slice(-1).repeat(64), template: 'claim.docx', madeFrom: null, told: null, holds: null, drawn: null })
const MOST_WRITTEN: store.MostWritten = { files: 9, bytes: 100 }
const PARTNER = { domain: 'partner.test', reason: 'r', by: PERSON, at }
const CHOSEN = { reason: 'r', by: PERSON, at }
const IN_FRONT = 'https://www.partner.test/answer'
const OUTSIDE_MAIL = 'mail of jonas'
/** Tests out of cases: a draft, one that waits for a second look, and one on its way. */
/** Sets of tests out of many runs, one of each state (EVA-6), with the one test that is in it. */
const SETS = Object.fromEntries((['making', 'draft', 'asked', 'agreed'] as const).map((state, at) => [state, { set: `0190aaab-0000-7000-8000-00000000000${at}`, test: `0190aaab-0000-7000-8000-0000000000a${at}` }])) as Record<'making' | 'draft' | 'asked' | 'agreed', { set: string; test: string }>
const [CASE_TEST, ASKED_TEST, AGREED_TEST] = ['0190aaaa-0000-7000-8000-00000000000a', '0190aaaa-0000-7000-8000-00000000000b', '0190aaaa-0000-7000-8000-00000000000c'] as const
const WRONG = { package: 'refunds', from: new Date('2026-12-01') }
const [WRONG_GROUP, WRONG_OTHER, WRONG_CASE, WRONG_WAITS] = ['0190bbbb-0000-4000-8000-00000000000a', '0190bbbb-0000-4000-8000-00000000000b', '0190bbbb-0000-4000-8000-00000000000c', '0190bbbb-0000-4000-8000-00000000000d'] as const
const outsideOn = (questionId: string, id: string): store.NewOutside => ({ id, about: 'question', aboutId: questionId, place: 0, at, endsAt: at, is: { link: SEALED, remindAt: at } })
const LOOKED = { digest: 'a'.repeat(64), type: 'image/jpeg', hasPassword: false, lookedBy: null, at }
const decisionOn = (approvalId: string, id: string, answer: 'yes' | 'no'): store.NewDecision => ({ id, approvalId, person: PERSON, answer, reason: 'r', wanted: null, role: 'operator', ownReason: null, saw: 's', seenDigest: 'x', asStandIn: false, at })

/** What the step `keep` of the run of `sales` has brought into `BASE`. Without a change it was so already. */
const stepOfSales = ({ runId, caseId }: Pick<Ids, 'runId' | 'caseId'>, change: number | null): store.NewStepInBase => ({
  runId, step: change === null ? 'known' : 'keep', caseId, workId: runId, base: BASE.id, change, needs: change === null ? 1 : null, package: 'refunds', workflow: 'refund',
  documents: [{ name: change === null ? 'rule' : 'next', title: 'Next', what: 'put', wasThere: false }], waits: true,
})

/** `BASE`, as it says of itself. */
async function addBaseOfSales(tx: AreaTx, ids: Pick<Ids, 'runId' | 'caseId'>): Promise<Pick<Ids, 'itemId' | 'groupThere' | 'questionId' | 'draftingId' | 'measurementId' | 'watchId' | 'groupMeasurementId' | 'thing' | 'otherThing' | 'fact' | 'sureRecord' | 'askedRecord'>> {
  await store.takeShelf(tx, 'base', BASE.id, { id: BASE_SHELF, at })
  await store.addBase(tx, BASE, at)
  for (const id of [FILE.rule, FILE.next, FILE.scan, FILE.page]) {
    await store.addFile(tx, givenFile(id), { files: 9, bytes: 100 })
    await store.addFilePart(tx, { id, from: 0, part: { name: 'c'.repeat(64), size: 1 }, until: new Date('2030-01-01') })
  }
  const until = new Date('2030-01-01')
  await store.addChange(tx, BASE.id, BY_PERSON, [comes('rule'), comes('scan')], at)
  for (let item; (item = await store.takeItem(tx, 'their program', at, until)); ) {
    if (item.name === 'scan') await store.itemUnreadable(tx, BASE, item, 'scan')
    else {
      await store.addSearchDocument(tx, BASE_SHELF, { id: RULE, name: item.name, title: 'Rule', digest: 'd', about: { address: null, file: item.file }, parts: [], fromEdition: null }, at)
      await store.itemRead(tx, item.id, RULE)
    }
  }
  await store.finishChange(tx, (await store.getBase(tx, BASE.id, { holds: true }))!, at)
  await store.letAnswer(tx, BASE.id, 1, at)
  const held = (await store.getBase(tx, BASE.id, { holds: true }))!
  await store.setRebuild(tx, held, REBUILD, at)
  await store.planRereads(tx, held, REBUILD, at, 10)
  await store.takeReread(tx, 'their program', at, until)
  await store.holdDraftMoney(tx, BASE.id, '2026-12-05', '0.5', '1')
  await store.addChange(tx, BASE.id, BY_PERSON, [comes('next')], at)
  for (const change of [2, null]) await store.addStepInBase(tx, stepOfSales(ids, change), at)
  await store.addChange(tx, BASE.id, BY_PERSON, [{ what: 'remove', name: 'rule' }], at)
  const { id: questionId } = await store.addKnownQuestion(tx, BASE.id, KNOWN_ONE, at)
  await store.setMarks(tx, BASE.id, questionId, [MARKED], at)
  await store.keepDraftOfQuestion(tx, questionId, { text: 'Theirs.', ms: 5 })
  await store.addKnownQuestion(tx, BASE.id, { ...KNOWN_ONE, question: 'A draft?', state: 'draft', from: 'model' }, at)
  await store.setCompared(tx, BASE.id, [{ by: 'meaning' }])
  await store.beginDrafting(tx, BASE.id, { wanted: 5, madeBy: BY_PERSON }, at)
  const { id: draftingId } = (await store.takeDrafting(tx, 'their program', at, until))!
  // the first one is complete and worse than the one before, and the second one is on its way
  for (const number of [1, 2]) {
    await store.addMeasurement(tx, BASE.id, MEASURES, at)
    await store.takeMeasurement(tx, 'their program', at, until)
    await store.addMeasured(tx, BASE.id, number, [{ ...FOUND, question: questionId }])
    if (number === 1) await store.endMeasurement(tx, BASE.id, number, { state: 'done', lost: 1 }, at)
  }
  const { id: measurementId } = (await store.getMeasurement(tx, BASE.id, 1))!
  await store.setChoosing(tx, { by: 'model', mostUsd: '2' }, PERSON, at)
  await store.holdChoosingMoney(tx, '2026-12-05', '0.5', '1')
  // one that is over, and one that a program works on
  const measureGroup = async (): Promise<string> => (await store.addGroupMeasurement(tx, GROUP_MEASURED, [{ question: questionId, base: BASE.id }], at))!
  const ofGroup = await measureGroup()
  await store.setGroupMeasured(tx, ofGroup, { ...GROUP_FOUND, question: questionId })
  await store.endGroupMeasurement(tx, ofGroup, 'done', at)
  const groupMeasurementId = await measureGroup()
  await store.takeGroupMeasurement(tx, 'their program', at, until)
  await store.addOwnIndex(tx, OWN_INDEX, { holder: WRITES, at, until })
  await store.documentsAreWritten(tx, OWN_INDEX.id, [WRITTEN, { ...WRITTEN, document: GONE_DOCUMENT }])
  await store.setOwnIndexState(tx, OWN_INDEX.id, 'ready', at)
  await store.addSource(tx, SITE, at)
  await store.noteSourceTold(tx, WEBSITE, SITE_MESSAGE)
  const out = 'https://help.example.com/out'
  for (const number of [1, 2]) {
    await store.openReading(tx, { id: WEBSITE, kind: 'website', fromNew: true }, { askedBy: BY_PERSON, hosts: ['help.example.com'] }, at)
    await store.takeReading(tx, READS.holder, at, until)
    await store.beginPages(tx, WEBSITE, number, { starts: [{ address: HOME_PAGE, isKnown: false }], again: [] })
    await store.savePage(tx, { ...READS, number }, HOME_PAGE, { said: 'page', status: 200, text: { ...PAGE_TEXT, file: number === 2 ? FILE.page : null } }, { links: [NEXT_PAGE, ...(number === 1 ? [out] : [])].map((address) => ({ address, depth: 1 })), most: 10, deepest: 4, until })
    if (number === 2) break
    await store.reportPages(tx, WEBSITE, [HOME_PAGE, NEXT_PAGE, out].map((address) => ({ address, group: 'new', why: null, sameAs: null, missed: 0, change: null, isBrought: false })), [])
    await store.erasePage(tx, BASE.id, out, PERSON, at)
    await store.endReading(tx, WEBSITE, number, { state: 'failed', why: 'no_answer' }, at)
  }
  await store.addSource(tx, { ...SITE, id: PLACE, kind: 'sharepoint', title: 'Guides', settings: { connection: 'documents', place: 'here', rights: 'there' } }, at)
  await store.openReading(tx, { id: PLACE, kind: 'sharepoint', fromNew: true }, { askedBy: BY_PERSON, hosts: [`source:${PLACE}`] }, at)
  await store.takeReading(tx, READS_PLACE.holder, at, until)
  await store.beginListing(tx, READS_PLACE, { listing: LISTING, marker: null, isFull: true }, until)
  await store.storeNodes(tx, PLACE, LISTING, [
    { id: 'folder', kind: 'folder', parentId: null, name: 'Folder' }, { id: 'page', kind: 'page', parentId: null, name: 'Page', url: 'https://acme.test/page' }, { id: 'below', kind: 'page', parentId: 'page', name: 'Below' },
  ])
  await store.chooseNodes(tx, PLACE, LISTING, { of: 'all' })
  await store.saveListed(tx, READS_PLACE, { listing: LISTING, files: [{ address: NAMED_THERE, there: IN_PLACE }], gone: [], marker: GOES_ON, isLast: true }, until)
  await store.wantFiles(tx, READS_PLACE, [{ address: NAMED_THERE, title: 'Guide', url: IN_PLACE.url, folder: 'Folder', said: null, why: null, mark: 'm', isSharedAnew: false }], { isCut: false }, until)
  const numberOf = await store.saveReadersThere(tx, PLACE, [{ ...PERSON_THERE, address: 'address', signIn: null }, GROUP_THERE], at)
  const groupThere = numberOf(GROUP_THERE)
  await store.saveGroupsThere(tx, PLACE, [{ group: groupThere, members: [numberOf(PERSON_THERE)], askedAt: at, why: null }])
  await store.saveReaderSets(tx, PLACE, new Map([['sset', [[groupThere]]]]))
  await store.saveRights(tx, BASE, PLACE, [{ address: NAMED_THERE, readers: [`there:${groupThere}`], why: null, at }])
  await store.rightsFrom(tx, PLACE, at)
  await store.addMissingNews(tx, at)
  await store.setMark(tx, PLACE, GOES_ON)
  const watchId = await store.watchOf(tx, WATCHED, at)
  await store.addChannel(tx, watchId, CHANNEL, at)
  await store.setWatchOfSource(tx, PLACE, { watch: watchId, why: null, again: at }, at)
  await store.hearNotices(tx, { id: CHANNEL.id, watch: watchId }, { there: 'theirs', aboutThere: null, notices: [{ what: 'change', number: null, id: 'first' }] }, at)
  await store.setFactMap(tx, { ...BASE, inUse: 0 }, { kinds: [], links: [], trusted: ['hand'], version: 0, by: PERSON }, at)
  const idOf = await store.putThings(tx, BASE.id, NAMES, at)
  const [thing, otherThing] = NAMES.map(idOf) as [string, string]
  await store.addFacts(tx, BASE.id, RULE, [{ ...SAID, from: thing, to: otherThing }], { reading: null, rule: PERSON }, at)
  await store.addFacts(tx, BASE.id, RULE, [{ ...SAID, link: 'far', from: thing, to: otherThing }], { reading: null, rule: null }, at)
  const [{ id: fact }] = (await store.listFactsOfDocument(tx, READER, RULE, { states: ['approved'], after: null, limit: 1 })) as [store.FactRow]
  await store.takeToCompare(tx, 'their program', at, until)
  await store.beginFactReading(tx, BASE, ALL_DOCUMENTS, { reader: ['all'], mostUsd: 5, madeBy: BY_PERSON }, at)
  await addGraphOfSales(tx, { thing, otherThing, fact })
  await store.addRecordKind(tx, { ...RECORD_KIND, at })
  await store.takeRecordKind(tx, COMPARES, at, new Date('2030-01-01'))
  await store.putDocumentRecords(tx, RECORD_KIND.id, [RULE, HANDBOOK], [NAMED, { ...NAMED, document: HANDBOOK }, { ...NAMED, state: 'asked', how: 'name', mark: null, saidMark: 'c'.repeat(64) }])
  const [sure, asked] = (await sqlOf(tx)`select id::text as id from knowledge_document_records where document_id = ${RULE}::uuid order by state desc`) as Array<{ id: string }>
  await sqlOf(tx)`update knowledge_record_kinds set space = ${SPACE}, list_mark = ${'f'.repeat(64)}, version = 1, looked_at = ${at}`
  return { groupThere, itemId: (await store.takeItem(tx, 'their program', at, until))!.id, questionId, draftingId, measurementId, watchId, groupMeasurementId, thing, otherThing, fact, sureRecord: sure!.id, askedRecord: asked!.id }
}

let t: TestStore
let ids: Ids
let owner: SQL
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  if (HAS_VECTOR) await owner`create extension vector`
  await t.store.asAdministrator((tx) => store.putPerson(tx, { id: PERSON, issuer: 'https://id.example.com', subject: 's-1', email: 'sam@example.com', name: 'Sam', directoryId: 'tenant/sales', at }))
  await t.store.asAdministrator((tx) => store.putPerson(tx, { id: GONE, issuer: 'https://id.example.com', subject: 's-2', email: 'lee@example.com', name: 'Lee', at }))
  await t.store.asAdministrator((tx) => store.putReceivers(tx, ['record', 'studio'], at))
  const releaseId = await addTestRelease(t.store, 'sales')
  const otherReleaseId = await addTestRelease(t.store, 'sales', '2.0.0')
  const runId = await addTestRun(t.store, 'sales', { releaseId })
  const otherwiseId = await t.store.inArea('sales', async (tx) => {
    await store.noteOtherwise(tx, OTHERWISE, [{ field: 'subject', how: 'cut', by: 20, isForPerson: false }], { runId, attemptId: 'attempt', at })
    return (await store.listOtherwise(tx, 1)).rows[0]!.id
  })
  const troubleId = await t.store.inArea('sales', async (tx) => {
    // one that somebody took note of, and one that is open
    const old = await store.addTrouble(tx, { ...TROUBLE, code: 'model.not_allowed' })
    await store.noteTrouble(tx, old.id, { by: 'p', at, times: 1 })
    return (await store.addTrouble(tx, TROUBLE)).id
  })
  await owner`insert into recoveries (area_id, id, why, began_at) values ('sales', 'recovery', 'older', ${at})`
  await owner`insert into installation (life, beat_at) values ('life', ${at})`
  await owner`insert into change_notes (area_id, events, notes) values ('sales', 1, 1)`
  await owner`insert into changes_to_read (area_id, life, after, asked_at) values ('sales', 'life', 1, ${at})`
  await t.store.inArea('sales', (tx) => store.addChangesSince(tx, 'recovery', [{ ...CHANGE_SINCE, state: 'to_do' }]))
  const waits = await addTestRun(t.store, 'sales', { releaseId, at })
  let ofBase!: Awaited<ReturnType<typeof addBaseOfSales>>
  const caseId = await t.store.inArea('sales', async (tx) => {
    await store.startStep(tx, { runId, key: 'read', step: 'read', kind: 'agent', at })
    const ofRun = (await store.classOfRun(tx, runId))!.caseId
    await store.addOutsideSession(tx, { id: OUTSIDE_SESSION, place: 'e2b', settings: {}, holdSeconds: 600, seconds: 3600 })
    await store.raiseClass(tx, ofRun, { mark: 'a', class: 'protected', rank: 3, source: 'file', sourceId: 'file-1' }, at)
    await store.putClassPrints(tx, 'file-1', { class: 'protected', rank: 3 }, [{ key: 'k', print: 'said' }])
    await store.askLowerClass(tx, { id: 'change', of: { caseId: ofRun }, runId, from: 'protected', to: null, reason: 'x', askedBy: PERSON, at })
    await store.takeOutsideComputer(tx, { ...OUTSIDE_COMPUTER, place: 'browserbase', holdSeconds: 600 })
    await store.askOutsideAct(tx, { ...OUTSIDE_ACT, key: 'open', ask: SEALED })
    await store.addPersonRequest(tx, { ...PERSON_REQUEST, laws: [...PERSON_REQUEST.laws] })
    await store.changePersonRequest(tx, 1, { provenHow: 'paper', provenAt: at, work: 'delete' }, at)
    await store.putFinds(tx, 1, [FIND_OF_PERSON], at)
    await store.decideFinds(tx, 1, { place: 'memory', ids: null, as: 'delete', by: PERSON }, at)
    await store.takePersonRequest(tx, 'program-of-sales', { now: at, until: new Date('2100-01-01') })
    await store.addDangerReport(tx, { ...DANGER, kinds: [...DANGER.kinds], place: { caseId: ofRun, runId } })
    await store.leaveOutOfDanger(tx, { package: 'pkg-of-sales', reason: 'Claims.', by: PERSON, at })
    await store.addPersonAsk(tx, { ...PERSON_ASK, caseId: ofRun, runId })
    await store.addPromise(tx, { ...PROMISE, caseId: ofRun, runId })
    await store.addSaidNo(tx, SAID_NO)
    const theirs = (await store.getRun(tx, runId))!
    await store.addRun(tx, { id: REPEAT, caseId: theirs.caseId, releaseId, connections: { supplier: { key: 'south', connection: 'desk-south' } }, package: theirs.package, workflow: theirs.workflow, state: 'running', startedBy: { kind: 'schedule', id: 'nightly' }, input: { inline: 1 }, at, repeats: { runId, from: ['read'], origin: { runId, at: theirs.createdAt } } })
    await store.moveRun(tx, REPEAT, { from: ['running'], to: 'canceled', at })
    await store.addRunReleases(tx, runId, [{ package: 'credit-check', range: '^3.2', release: { id: releaseId, digest: 'd', version: '1.0.0' }, problem: null }])
    await store.addRun(tx, { id: OF_OTHERS, caseId: theirs.caseId, releaseId, package: 'credit-check', workflow: 'ask:expert', state: 'running', startedBy: { kind: 'workflow', id: 'refund' }, input: { inline: 1 }, at, parentRunId: runId, parentStep: 'read/credit-check.expert/1', askedBy: ['reader'] })
    await store.moveRun(tx, OF_OTHERS, { from: ['running'], to: 'canceled', at })
    await store.writePackageUses(tx, [{ package: 'refunds', used: 'credit-check', range: '^3.2', releaseId }])
    await store.activateRelease(tx, { releaseId, instead: null, by: 'p', reason: 'the first one', at })
    await store.addAttempt(tx, attemptIn(runId, 'attempt'))
    await store.addHours(tx, { ...HOURS, attemptId: 'attempt' })
    await store.addLetterOut(tx, { ...LETTER, attemptId: 'attempt', runId, lookAt: at })
    await store.letterCameBack(tx, 'attempt', { isLate: false, why: 'no_address', at, prints: LETTER.prints, said: new Uint8Array([1, 2]), lookAt: null })
    await store.addMessagesTo(tx, { attemptId: 'attempt', prints: ['print'], answers: null, at })
    await store.addLetterIn(tx, { runId, number: 0, caseId: ofRun, print: 'print', beside: ['beside'], way: 'way', writtenAt: at, at })
    await store.addLetterWaiting(tx, { runId, number: 0, marks: [{ mark: 'mark of a letter', isWriter: true }], writtenAt: at, at })
    await store.reserveAmount(tx, { attemptId: 'attempt', counterId: 'counter of sales', limit: 'l', window: 'day:2026-12-04', windowEndsAt: null, currency: 'EUR', amount: '5', max: '10', at })
    await store.addAmountInParts(tx, { attemptId: 'attempt', belongs: 'whose', currency: 'EUR', amount: '5', at })
    await store.addPlace(tx, { attemptId: 'attempt', belongs: 'whose', place: 'where', at })
    await store.addLeft(tx, { attemptId: 'attempt', record: 'record', value: 'value', at, fields: { limit: 'digest' }, agreedAt: null })
    await store.markAttemptSent(tx, 'attempt', { at, answerBy: at, lateMs: 1 })
    await store.contradictAttempt(tx, 'attempt', { kind: 'more_than_once' })
    await store.appendRunEvent(tx, runId, 'start', () => NEW_EVENT)
    await store.appendRunEvent(tx, runId, `file.read:${FILE.given}`, () => ({ ...NEW_EVENT, type: 'file.read', v: 2, details: { inline: { type: 'file.read', v: 2, file: FILE.given, why: null, holds: [], noticed: [], recognised: null } } }))
    await store.appendAreaEvent(tx, () => ({ at, type: 'release.activated', v: 1, actor: { kind: 'system' }, details: { releaseId, package: 'refunds' }, digest: 'c'.repeat(64) }))
    await store.appendAreaEvent(tx, () => ({ at, type: 'release.revoked', v: 1, actor: { kind: 'system' }, details: { releaseId }, digest: 'd'.repeat(64) }))
    await store.appendAreaEvent(tx, () => ({ at, type: 'release.retired', v: 1, actor: { kind: 'system' }, details: { releaseId: otherReleaseId, reason: 'It books twice.' }, digest: 'e'.repeat(64) }))
    await store.putSecret(tx, { name: 'desk-key', source: 'stored', ciphertext: new Uint8Array([1, 2]), keyId: 'k1', by: 'p', at })
    await store.putSecret(tx, { name: 'free-key', source: 'file', reference: '/run/secrets/x', by: 'p', at })
    await store.putSecret(tx, { name: 'named:shop-key', source: 'stored', ciphertext: new Uint8Array([1, 2]), keyId: 'k1', by: 'p', at })
    await store.putSecret(tx, { name: 'kept:shop-key:0123456789abcdef', source: 'stored', ciphertext: new Uint8Array([3]), keyId: 'k1', by: 'p', at }) // gitleaks:allow: a test value, not a secret (OPS-05)
    await store.putSecret(tx, { name: 'next:shop-key', source: 'stored', ciphertext: new Uint8Array([3]), keyId: 'k1', by: 'p', at })
    await store.setNextOfSecret(tx, 'shop-key', { keepHours: 24, looks: { of: '1.1' } })
    await store.setHomeOfSecret(tx, 'shop-key', '["shop.example.com"]')
    await store.noteSecretUse(tx, 'shop-key', at)
    await store.putConnection(tx, { name: 'service-desk', kind: 'mcp', settings: { address: 'http://desk.example.com' }, secret: 'desk-key', by: 'p', at })
    await store.addObservation(tx, { id: 'seen', runId, tool: { kind: 'read', id: 'get-invoice' }, input: { id: 7 }, forPerson: PERSON, at, mailSender: 'not_proven', version: '3', digest: 'd', kept: { digest: 'd', size: 1, keyId: 'k1', until: at } })
    await store.hideValues(tx, { caseId: 'case-of-sales', tag: 'ccccc', values: [{ kind: 'card', digests: ['digest'], ciphertext: new Uint8Array([1]), keyId: 'k1' }], at })
    await store.addEventCounts(tx, [COUNT])
    await store.addStudioCounts(tx, [{ at, package: 'refunds', started: 1, ended: 'done', costUsd: '1' }])
    await store.addAgentCounts(tx, { calls: [{ at, package: 'refunds', agent: 'reader', costUsd: '1' }], ends: [] })
    await store.addStudioScore(tx, { day: '2026-12-04', package: 'refunds', agent: 'refund-clerk', score: '5' })
    await store.noteFactsOfDay(tx, at, { administrators: 1 })
    await store.noteSettingsFile(tx, { digest: 'theirs', numbers: { session_hours: 12 } })
    await store.holdDueSign(tx, { ...ASKED, now: at })
    await store.putAgentSign(tx, ASKED, { at, answers: true, tookMs: 5, problem: null })
    await store.putNextSign(tx, ASKED, { at: new Date(0), costs: [[at.getTime(), 5]] })
    const theirCase = (await store.getRun(tx, runId))!.caseId
    await store.takeShelf(tx, 'release', 'digest', { id: SHELF, at })
    const part = { place: 'Rules', text: 'A refund.', length: 2, words: ['refund'] }
    const document = { name: 'handbook', title: 'Handbook', digest: 'same parts', about: {}, parts: [part] }
    await store.addSearchDocument(tx, SHELF, { ...document, id: HANDBOOK }, at)
    await store.addShelfModel(tx, SHELF, { model: 'm', uses: {} }, at)
    await store.addVectors(tx, { document: HANDBOOK, model: 'm', shelf: SHELF }, [{ number: 1, vector: VECTOR }])
    await store.takeSearchWork(tx, 'm', 'first', at, at)
    await store.endSearchWork(tx, { document: HANDBOOK, model: 'm', shelf: SHELF }, 'first', at)
    await store.addSearchDocument(tx, SHELF, { ...document, id: NEWS, name: 'news' }, at)
    await store.takeSearchWork(tx, 'm', 'their program', at, at)
    await store.addShelfModel(tx, SHELF, { model: 'old', uses: {} }, at)
    ofBase = await addBaseOfSales(tx, { runId, caseId: theirCase })
    await store.addTryWorld(tx, { caseId: theirCase, place: 'shop', id: 'world-of-sales', url: null, urls: {}, at })
    await store.addTryCase(tx, { package: 'refunds', workflow: 'refund', key: 'try', caseId: 'try-of-sales', runId, until: new Date(0), at, fromTry: 'try-before-of-sales' })
    await store.putRight(tx, theirCase, 'invoice', { runId, step: 'read', agentId: 'reader', givenTo: 'clerk', givenStep: 'read/clerk/1' }, at)
    await store.holdBudget(tx, { runId, key: 'case' }, at)
    await store.takeFromBudget(tx, { runId, key: 'case' }, { id: 'call', usd: 5, tokens: 5, until: new Date('2030-01-01') })
    await store.putEventWait(tx, { runId, step: 'wait', event: 'paid', key: 'R-1', until: at, takes: null, at })
    await store.addHeardEvents(tx, 'heard-of-sales', [{ runId, step: 'wait' }], at)
    await store.setEntryState(tx, { package: 'refunds', entry: 'invoice', digest: 'd1', state: 'approved', at })
    await store.putToolVersion(tx, { connection: 'service-desk', tool: 'pay', digest: TOOL.new, definition: { name: 'pay' }, at })
    await store.putToolChange(tx, toolChange('invoice', 'changed'))
    await store.putToolChange(tx, toolChange('refund', 'changed'))
    await store.putToolChange(tx, { ...toolChange('invoice', 'changed'), account: 'desk-south' })
    await store.confirmToolChange(tx, { package: 'refunds', entry: 'refund', seenDigest: TOOL.new, by: 'p', at })
    await store.endToolLook(tx, 'service-desk', { ok: false, at })
    await store.putIdentity(tx, { ...AGENT, sponsor: PERSON, until: '2027-06-30', connections: { 'service-desk': 'desk-of-agent' }, by: 'p', at })
    await store.claimSourceLook(tx, { ...ERP, entries: 'one', at, leaseUntil: at })
    await store.putEntryFacts(tx, ERP, [{ ...INVOICE, digest: 'd', facts: {}, accepted: [] }], at)
    await store.putFinding(tx, FINDING)
    await store.tellFindings(tx, [FINDING], 'there', at)
    await store.putApprovedPage(tx, PAGE)
    await store.putSourceAnswer(tx, ANSWER)
    await store.holdMemory(tx, { package: 'refunds', agent: 'reader', field: 'customer', subjects: ['C-1'], tryCase: null }, 'memory-of-sales')
    await store.addMemoryEntry(tx, 'memory-of-sales', { text: 'Wants paper.', by: { runId, requestKey: 'remember/1' }, at, until: new Date('2030-01-01') }, null)
    await store.addMemoryProposal(tx, 'memory-of-sales', { ...PROPOSAL, runId })
    await store.beginMemoryService(tx, { id: SERVICE, kind: 'mem0', setting: 1, space: 'space-of-sales', at })
    await store.fillMemoryOutside(tx, SERVICE, { now: at, most: 10 })
    await store.takeMemoryToCarry(tx, SERVICE, { holder: 'p', until: new Date('2030-01-01'), now: at, most: 10 })
    await store.noteCarried(tx, SERVICE, CARRIED, 'p', { state: 'there', of: 1, there: 'there-of-sales', version: 1, seenAt: at })
    await store.useMemoryService(tx, SERVICE, at)
    await store.putLegalHold(tx, { id: 'case-hold-of-sales', kind: 'case', target: HELD_CASE, reason: 'A case at court.', person: 'p', at })
    await store.putLegalHold(tx, { id: 'hold-of-sales', kind: 'memory', target: 'memory-of-sales', reason: 'A case at court.', person: 'p', at })
    await store.holdMemory(tx, { package: 'refunds', agent: 'reader', field: 'customer', subjects: ['C-2'], tryCase: null }, 'leaving-memory-of-sales')
    await store.addMemoryEntry(tx, 'leaving-memory-of-sales', { text: 'Wants mail.', by: { runId, requestKey: 'remember/2' }, at, until: new Date('2030-01-01') }, null)
    await store.holdMemory(tx, { package: 'refunds', agent: 'reader', field: 'customer', subjects: ['C-3'], tryCase: null }, READ.memory)
    for (const number of [1, 2, 3]) await store.addMemoryEntry(tx, READ.memory, { text: 'Wants paper.', by: { runId, requestKey: `remember/3/${number}` }, at, until: new Date('2030-01-01') }, null)
    await store.addMemoryWords(tx, [READ, WITHOUT_VECTOR].map((key) => ({ ...key, version: 1, words: ['paper'] })))
    await store.addMemoryVectors(tx, 'm', [{ ...READ, version: 1, vector: VECTOR }])
    await store.holdProgramMemories(tx, [CUSTOMER], () => ASKED_BY_PROGRAM.memory, at)
    await store.addProgramEntries(tx, [{ ...FROM_PROGRAM, memory: ASKED_BY_PROGRAM.memory, after: null }])
    await store.noteSent(tx, [{ ...SENT, memory: ASKED_BY_PROGRAM.memory, number: 1, until: new Date('2030-01-01') }])
    await store.addProgramProposals(tx, [ASKED_BY_PROGRAM])
    await store.putObjection(tx, PERSON, [{ field: '@customer', subject: 'C-1', anyCase: false }], at)
    await store.noteMemoryCalls(tx, [{ ...READ_ONCE, run: { id: runId, requestKey: 'look' } }], at)
    await store.planMemoryLook(tx, { nextAt: at, saidBy: '02:00 UTC' })
    await store.takeMemoryLook(tx, LOOKING, { now: at, until: new Date('2030-01-01'), nextAt: new Date('2030-01-01') })
    await store.beginKindJob(tx, { entries: 3, mostUsd: 1, by: 'p', at })
    await store.takeKindJob(tx, SORTER, { now: at, until: new Date('2030-01-01') })
    await store.noteMemoryCompared(tx, [{ ...READ, version: 1 }], at)
    await store.putMemoryPairs(tx, 1, [PAIR_TO_ASK], () => FOUND_PAIR, at)
    await store.putMemorySingles(tx, 1, { what: 'old', idleBefore: new Date('2030-01-01') }, at)
    await store.beginMemoryDeletion(tx, { memories: ['leaving-memory-of-sales'] }, { id: 'deletion-of-sales', what: 'subject', person: 'p', reason: 'r', at }, at)
    const last = await store.holdKept(tx, KEPT, { id: 'last-of-sales', at, until: new Date('2030-01-01') })
    await store.changeKept(tx, last!, { ...KEPT_CHANGE, by: { runId, requestKey: 'keep/1' } })
    await store.holdKept(tx, { ...KEPT, name: 'seen' }, { id: 'seen-of-sales', at, until: new Date('2030-01-01') })
    await store.putKeptEntry(tx, 'seen-of-sales', 'a', { at, until: new Date('2030-01-01'), runId, requestKey: 'keep/2' })
    await store.holdKept(tx, { ...KEPT, tryCase: theirCase }, { id: 'last-of-a-try', at, until: new Date('2030-01-01') })
    await store.addPlannedPause(tx, PLAN)
    await store.noteCalls(tx, [{ connection: 'crm', day: '2027-01-02', runId: null, calls: 7, isCounted: false }], [{ connection: 'crm', day: '2027-01-02', used: 9, all: 10, at }])
    await store.addStop(tx, { id: 'stop-of-sales', covers: 'tool', target: 'book-refund', form: 'pause', reason: 'r', by: 'p', at })
    await store.addStop(tx, { id: 'over', covers: 'area', form: 'pause', reason: 'r', by: 'p', at })
    await store.putStoppedRun(tx, { runId, step: 'book', stopId: 'over', at })
    await store.endStop(tx, 'over', { by: 'p', reason: 'r', at })
    await store.addStop(tx, { id: 'over too', covers: 'release', target: releaseId, form: 'end', reason: 'r', by: 'p', at })
    await store.endStop(tx, 'over too', { by: 'p', reason: 'r', at })
    await store.putTrigger(tx, { id: 'daily', package: 'refunds', workflow: 'refund', kind: 'schedule', settings: { cron: '0 6 * * *' }, nextAt: at, at })
    await store.addRecordList(tx, listWith(2), [{ runId, number: 1, digest: 'a'.repeat(64) }, { runId: 'lost', number: 1, digest: 'b'.repeat(64) }])
    await store.addScheduleStart(tx, 'daily', { id: 'start-of-sales', plannedAt: at, at, outcome: 'started', why: null, times: 1, runId, by: null })
    await store.addSeries(tx, { id: runId, triggerId: 'daily', plannedAt: at, setting: { tellsEach: true }, notAfter: null, at })
    await store.endTry(tx, runId, 1, { failedAs: 'away', code: 'system_away', step: 'book', system: 'bank', endedAt: at })
    await store.addTry(tx, runId, { number: 2, runId: REPEAT, plannedAt: at, beganAt: at, how: 'clock', by: null })
    await store.moveSeries(tx, runId, { state: 'waits', nextAt: at, at, next: { number: 2, runId: REPEAT } })
    await store.putTrigger(tx, { id: 'form', package: 'refunds', workflow: 'refund', kind: 'event', settings: {}, nextAt: null, at })
    await store.countThanks(tx, 'form', at)
    await store.putEventSecret(tx, 'form', { number: 1, madeHere: true, madeAt: at, madeBy: 'p', ciphertext: new Uint8Array(1), keyId: 'k' }, { oldUntil: at })
    await store.addEventMessage(tx, 'form', { id: 'message-of-sales', at, size: 1, body: new Uint8Array(1), ciphertext: new Uint8Array(1), keyId: 'k' })
    await store.addEventArrival(tx, 'form', arrivalWith('arrival-of-sales', runId, 'message-of-sales'))
    await store.keepTriggerEvent(tx, { id: 'event-of-sales', triggerId: 'form', key: 'k', digest: null, at })
    await store.putTrigger(tx, { id: 'tasks', package: 'refunds', workflow: 'refund', kind: 'app', settings: {}, nextAt: null, at })
    await store.putAppStart(tx, { triggerId: 'tasks', since: at })
    await store.addStart(tx, { runId, triggerId: 'form', forPerson: null, accessKey: 'key-of-sales', content: null, at, waits: true })
    await store.putChatAgents(tx, 'refunds', [{ agent: 'refund-agent', title: 'Refunds', description: null, openTo: ['operator'] }])
    await store.addConversation(tx, { ...TALK, caseId: theirCase, firstRunId: runId, releaseId })
    await store.addTurn(tx, { ...TURN, number: 1, runId, key: 'first', channel: 'slack' })
    await store.addSummary(tx, { ...SUMMARY, runId })
    await store.addSheetVersion(tx, { ...SHEET, runId })
    await store.addPublicAgent(tx, OPENED)
    await store.addPublicVisitor(tx, VISITOR)
    await store.addPublicTalk(tx, { conversation: TALK.id, publicId: OPENED.id, visitorId: VISITOR.id, at })
    await store.notePublicQuestion(tx, { conversation: TALK.id, turn: 1, said: 'nothing_found', at })
    await store.addPublicProof(tx, { ...SHOWN, id: 'proof-of-number', kind: 'number', value: 'digest of a number', address: null })
    await store.changePublicProof(tx, 'proof-of-number', { code: null, sentAt: null, address: null, tries: 0, state: 'proven', provenAt: at })
    await store.addPublicProof(tx, SHOWN)
    await store.countPublicFor(tx, COUNTED, 'visitor v')
    await store.countPublicName(tx, { ...COUNTED, what: 'site' }, 'https://other.example', 5)
    // the second message waits for the answer to the first one
    await store.addStart(tx, { runId: waits, triggerId: null, forPerson: null, accessKey: null, content: null, at, waits: true })
    await store.addTurn(tx, { ...TURN, number: 2, runId: waits, key: 'later' })
    // the first one is being written, and the second one was stopped
    await store.takeWriting(tx, (await store.holdTurnOfRun(tx, runId))!, 'writer', at)
    await store.stopTurns(tx, TALK.id, { turn: 2, at })
    await store.giveRole(tx, { personId: PERSON, role: 'operator', by: 'p', at, untilDay: '2029-12-31' })
    await store.sayAway(tx, { personId: PERSON, firstDay: '2027-08-02', lastDay: '2027-08-13', by: 'p', at })
    await store.appendAreaEvent(tx, () => ({ at, type: 'role.taken', v: 1, actor: { kind: 'system' }, details: { person: GONE, role: 'operator' }, digest: 'f'.repeat(64) }))
    await store.addApproval(tx, approvalIn(runId, 'approval'))
    await store.addApproval(tx, approvalIn(runId, 'given'))
    await store.addDecision(tx, decisionOn('given', 'decision', 'yes'))
    await store.endApproval(tx, 'given', { state: 'given', reason: null, at })
    await store.addApproval(tx, approvalIn(runId, 'used'))
    await store.endApproval(tx, 'used', { state: 'given', reason: null, at })
    await store.useApproval(tx, 'used', { requestKey: 'refund/3', at })
    await store.endSignal(tx, 'approval', 'used')
    await store.addQuestion(tx, questionIn(runId, 'question'))
    await store.addQuestionFile(tx, fileOf('file'))
    await store.addQuestionFile(tx, { ...fileOf('gone-letter'), name: 'gone.jpg' })
    await store.addOutside(tx, outsideOn('question', 'jonas'))
    await store.noteOutsideCode(tx, 'jonas', { hash: 'code of jonas', at, codes: 1, since: at })
    await store.addOutsideMail(tx, { outsideId: 'jonas', kind: 'asked', linkNumber: 1 }, at)
    await store.putOutsideDomain(tx, { ...PARTNER, packages: ['refunds'] })
    await store.putOutsideRules(tx, { ...PARTNER, kinds: ['amount'] })
    await store.putMailDesignChoice(tx, { design: 'suppliers', ...CHOSEN })
    await store.addMailFront(tx, { address: IN_FRONT, ...CHOSEN })
    for (const id of [FILE.coming, FILE.waiting, FILE.ready, FILE.given, FILE.gone]) {
      await store.addFile(tx, givenFile(id), { files: 9, bytes: 100 })
      if (id !== FILE.coming) await store.addFilePart(tx, { id, from: 0, part: { name: 'b'.repeat(64), size: 1 }, until: new Date('2030-01-01') })
      if (id !== FILE.coming && id !== FILE.waiting) await store.endLook(tx, id, { state: 'ready', ...LOOKED })
    }
    await store.giveFilesToRun(tx, [{ id: FILE.given, field: 'photo' }], { runId, caseId: 'c' })
    for (const page of [1, 2]) await store.takePage(tx, { fileId: FILE.given, page, runId, now: at, busyUntil: at })
    await store.putPage(tx, { fileId: FILE.given, page: 2 }, { state: 'read', words: 2, unsure: 1, certainty: 90, content: new Uint8Array([3]), at })
    for (const page of [1, 2]) await store.takePieces(tx, { fileId: FILE.given, page, runId, reader: 'main', model: 'eu-model sees-2', now: at, busyUntil: at })
    expect(await store.holdPageMoney(tx, { fileId: FILE.given, page: 1, was: at, day: '2026-12-05', usd: '0.5', mostADay: '1', mostAFile: '1' })).toBe('held')
    await store.addReadingTest(tx, { ...READING_TEST, at })
    await store.takeReadingTest(tx, { now: at, until: at })
    expect(await store.putPieces(tx, { fileId: FILE.given, page: 2, was: at }, { state: 'read', at, costUsd: '0.2', ...FOUND_ON_PAGE, content: new Uint8Array([4]) })).toBe(true)
    await store.dropFile(tx, FILE.gone)
    for (const id of [FILE.older, FILE.made]) await store.addMadeFile(tx, madeFile(id, { runId, caseId: 'c' }))
    for (const id of [FILE.letter, FILE.nextLetter]) await store.addWrittenFile(tx, { ...writtenFile(id, { runId, caseId: theirCase }), ...(id === FILE.nextLetter && { drawn: { connection: 'drawing', model: 'made-up', width: 2, height: 1 } }) }, MOST_WRITTEN)
    await store.appendRunEvent(tx, runId, 'program', () => ({ ...NEW_EVENT, type: 'code.kept', v: 1, details: { inline: { type: 'code.kept', v: 1, step: 'read', requestKey: 'program', receipt: 'kept-1' } } }))
    await store.appendRunEvent(tx, runId, 'model', () => ({ ...NEW_EVENT, type: 'model.called', v: 4, details: { inline: { type: 'model.called', v: 4, step: 'read', role: 'main', model: { connection: 'house', model: 'big' }, usage: { input: 1, output: 1 }, measured: { ms: 5, words: 1, thinking: 1 } } } }))
    await store.appendRunEvent(tx, runId, `file.made:${FILE.made}`, () => ({ ...NEW_EVENT, type: 'file.made', v: 1, details: { inline: { type: 'file.made', v: 1, file: FILE.made } } }))
    // somebody who has no role any more, in every sense: what is theirs would be deleted, and only in their own area
    await store.putPersonAccess(tx, { connection: 'service-desk', personId: GONE, sealed: SEALED, at })
    await store.putPersonAccess(tx, { ...ACCESS, sealed: SEALED, at })
    await store.putAreaAccess(tx, { connection: ACCESS.connection, agreedBy: PERSON, sealed: SEALED, at })
    await store.putConnectionLook(tx, LOOK)
    await store.noteConnectionUse(tx, LOOK.connection, at)
    await store.lockAnswersSeen(tx, SEEN, at)
    await store.putAnswersSeen(tx, SEEN, { fields: { iban: { came: 3 } }, works: { came: 4 }, told: 'works' }, at)
    await store.putConnectionTest(tx, TESTED)
    await store.beginConnectionCheck(tx, CHECK)
    await store.takeConnectionCheck(tx, CHECK.connection, CHECKER.holder, { now: at, until: new Date('2029-01-01') })
    await store.beginConnectionProof(tx, PROOF)
    await store.takeConnectionProof(tx, PROOF, PROVER.holder, { now: at, until: new Date('2029-01-01') })
    await store.waitForConnection(tx, WANTED, { runId, requestKey: 'read/1' }, 'connection-there', at)
    await store.putPageWait(tx, { id: 'pages-there', fileId: FILE.given, runId, pages: [1], askedAt: at }, 'draft/file')
    await store.addAccessQuestion(tx, { ...ACCESS, questionId: 'question' })
    await store.addAskedRound(tx, { ...ASKS, runId }, { round: 1, asks: ROUND, at })
    await store.noteAskedRead(tx, { ...ASKS, runId }, 'asked-read')
    for (const id of [TASK.id, 'talk-asks']) {
      await store.beginTalk(tx, { ...TASK, id, work: id === TASK.id ? TASK.work : id, runId }, at)
      await store.talkBecame(tx, { id, turn: 1 }, { state: id === TASK.id ? 'at_work' : 'asks', taskId: 'task', contextId: 'context', lookInMs: 1_000 }, at)
      await store.countText(tx, TASK.connection, 5, at)
    }
    await store.waitForTalk(tx, { id: TASK.id, turn: 1 }, { runId, requestKey: 'read/1' }, 'wait-there')
    // two people of a channel: one is linked and asked something, and has left the area since; the other has a link that nobody opened
    await store.setChannels(tx, ['teams'], at)
    await store.agreeToChannel(tx, 'teams', PERSON, at)
    await store.seeChannelPerson(tx, { id: 'sam-there', kind: 'teams', outsideId: 'T1/sam', name: 'Sam', privatePlace: 'dm', at })
    await store.linkChannelPerson(tx, 'sam-there', GONE, at)
    await store.seeChannelPerson(tx, { id: 'lee-there', kind: 'teams', outsideId: 'T1/lee', name: 'Lee', privatePlace: null, at })
    await store.addChannelOffer(tx, { id: 'offer', channelPersonId: 'lee-there', tokenHash: 'offer of sales', at, endsAt: new Date('2030-01-01') })
    await store.addChannelOffer(tx, { id: 'ended-offer', channelPersonId: 'sam-there', tokenHash: 'ended offer of sales', at, endsAt: new Date('2030-01-01') })
    await store.endChannelOffer(tx, 'ended-offer', at)
    for (const id of ['old-event', 'held-event', 'asked-event', 'waiting-event']) await store.keepChannelEvent(tx, { id, kind: 'teams', key: id === 'waiting-event' ? 'event' : id, place: 'dm', sealed: SEALED, at })
    await store.endChannelEvent(tx, 'old-event', { result: 'answered', at })
    await store.holdChannelEvent(tx, 'held-event', { channelPersonId: 'sam-there', until: at })
    await store.askedChannelEvent(tx, 'asked-event', { channelPersonId: 'sam-there', conversation: 'talk', turn: '1', nextAt: new Date('2030-01-01') })
    await store.putChannelSecret(tx, { kind: 'teams', name: 'secret', sealed: SEALED, by: PERSON, at })
    await store.putChannelTalk(tx, { ...THERE, agent: 'desk', conversation: TALK.id, at })
    await store.addChannelMessage(tx, { id: 'message', kind: 'teams', place: 'dm', key: 'answer', channelPersonId: 'sam-there', needsRole: true, sealed: SEALED, at })
    await store.addChannelMessage(tx, { id: 'message-of-card', kind: 'teams', place: 'dm', key: store.cardKey(CARD.id, 1), channelPersonId: 'sam-there', needsRole: true, sealed: SEALED, at })
    // an address that is called, and a host at which the start of a run named one
    for (const hook of [HOOK, HOST]) {
      await store.addWebhook(tx, hook)
      await store.putWebhookSecret(tx, hook.id, { number: 1, source: 'stored', ...SEALED }, { at, oldUntil: at })
    }
    await store.addRunWebhook(tx, { runId, webhookId: HOST.id, address: 'https://erp.acme.test/x', events: ['run.done'] })
    await store.startGuardMap(tx, GUARD_MAP)
    await store.addGuardCalls(tx, [GUARD_CALL])
    await store.addRunFile(tx, RUN_FILE)
    await store.takeRunFile(tx, { program: FILE_TAKE.program, now: at, until: new Date('2099-01-01') })
    await store.planRunFile(tx, FILE_TAKE, ASKED_ROWS, { most: 10, perPart: 5 })
    await store.addRunQuestion(tx, { ...ASKED_RUNS, ...SEALED }, { program: ASKED_RUNS.program, until: at })
    await store.holdQuestionMoney(tx, ASKED_RUNS.day, '1', '2')
    await store.holdTranslationMoney(tx, ASKED_RUNS.day, '1', '2')
    // an alert that somebody has taken, one that is over, one that has not lasted long enough, a message, a secret and the connection that is asked for it
    await store.holdAlertRound(tx, at)
    for (const time of [ALERT, { ...ALERT, id: 'over-there', alert: 'over-there', overAt: at, overWhy: 'fine' as const, endTold: true }, { ...ALERT, id: 'near-there', alert: 'near-there', openedAt: null }]) await store.putAlertTime(tx, time)
    await store.takeAlert(tx, ALERT.id, { by: GONE, at })
    await store.addAlertMessages(tx, [ALERT_MESSAGE])
    await store.planUseReport(tx, REPORT_TIME, null)
    await store.addUseSends(tx, [REPORT_SEND])
    await store.putAlertSecret(tx, { ...ALERT_SECRET, number: 1, sealed: SEALED, by: PERSON, at, oldUntil: null })
    await store.takeAlertLook(tx, TESTED.connection, { now: at, next: at })
    await store.addWebhookCalls(tx, [{ ...WAITING_CALL, runId, number: 1, event: 'run.done', at }, { id: 'sent-call', webhookId: HOST.id, runId, number: 1, event: 'run.done', at }])
    await store.endWebhookCall(tx, { id: 'sent-call', webhookId: HOST.id }, { status: 200, code: null, tookMs: 5 }, at)
    await store.addRecoveryQuestion(tx, WAITS_AFTER_RESTORE)
    await store.addNotices(tx, { about: 'approval', id: 'approval' }, 'asked', [PERSON], at)
    // no email reaches Lee
    await store.addNotices(tx, { about: 'approval', id: 'approval' }, 'remind', [GONE], at)
    await sqlOf(tx)`update notices set result = 'refused', ended_at = ${at}, next_at = null where kind = 'remind'`
    await store.noteNotReached(tx, GONE, { because: 'refused', code: null }, at)
    await store.setAskingChannels(tx, ['teams'], at)
    await store.wantCards(tx, [{ about: 'approval', id: 'approval', person: GONE }], at)
    await store.addAccessKey(tx, { id: 'key-of-sales', name: 'n', hash: 'hash', start: 'nxa_', role: 'operator', by: 'p', at, endsAt: new Date('2027-01-01') })
    await store.setServed(tx, { isOn: true, seen: 0, by: PERSON, at })
    await store.addOffer(tx, { ...OFFER, isOn: true, by: PERSON, at })
    await store.setOfferCallers(tx, OFFER.address, [OWNER.key])
    await store.noteRefusal(tx, { address: OFFER.address, key: OWNER.key, code: 'INVALID_PARAMS', message: 'x', at })
    await store.addAskedTask(tx, { ...ASKED_TASK, runId })
    await store.beginCallAtWork(tx, { ...CALL_AT_WORK, runId, at })
    await store.setTaskAnswers(tx, runId, [{ message: 'answer', to: 'question' }])
    await store.addContext(tx, CONTEXT, { conversationId: 'talk-with-them', at })
    await store.putCallBack(tx, { runId, id: 'back', webhookId: HOST.id, url: 'https://erp.acme.test/z', secrets: SEALED }, at)
    await store.addAccessKey(tx, { id: WORKER_KEY, name: 'w', hash: 'hash-w', start: 'nxa_', role: 'worker', worker: { connection: 'prices', functions: ['computeTax'] }, by: 'p', at, endsAt: new Date('2027-01-01') })
    await store.noteWorker(tx, { keyId: WORKER_KEY, name: 'w', connection: 'prices', functions: [TAX], offer: 'o', at }, MOST)
    for (const id of ['open-call', 'given-call', 'begun-call', 'ended-call']) await store.askWorkers(tx, callOf(runId, id), TIMES)
    await store.askWorkers(tx, callOf(runId, 'wanted-call'), null)
    await store.putFileLink(tx, linkOf(runId, 'link'))
    await store.beginComputer(tx, { ...COMPUTER, runId })
    await store.saveComputer(tx, { ...(await store.getComputer(tx, runId, COMPUTER.step))!, place: 'browserbase', questionId: 'sign-in-please', questionFor: 'sign_in' })
    await store.noteRefusedSite(tx, { runId, step: COMPUTER.step, site: 'elsewhere.example.test', at })
    await store.beginWorkbench(tx, { ...WORKBENCH, runId })
    await store.addPart(tx, { runId, step: WORKBENCH.step }, PART)
    await store.saveRepository(tx, { ...REPOSITORY, runId })
    await store.addBenchChange(tx, runId, CHANGE)
    await store.saveWorkbench(tx, { ...(await store.getWorkbench(tx, runId, WORKBENCH.step))!, box: 'box-of-sales', allowed: [{ from: 'npm', name: 'shop' }], entries: 1 })
    for (const id of ['given-call', 'begun-call', 'ended-call']) await store.giveCall(tx, id, { ticket: 'ticket', keyId: WORKER_KEY, worker: 'w', at })
    for (const id of ['begun-call', 'ended-call']) await store.hearOfCall(tx, id, at)
    await store.awaitSignal(tx, 'ended-call')
    await store.endCall(tx, { id: 'ended-call', ticket: 'ticket' }, WORKER_KEY, { at, seal: () => SEALED })
    await store.changeRunTags(tx, runId, { add: ['tag-of-sales'], remove: [], by: PERSON, at })
    await store.addRunView(tx, VIEW)
    await store.chooseCards(tx, { personId: PERSON, cards: ['cost', 'saved'], at })
    await store.chooseRunColumns(tx, { personId: PERSON, columns: { case: [{ id: 'cost', width: null }] }, at })
    await store.failedAgain(tx, AWAY_MODEL, () => AWAY_MODEL)
    await store.putModelTest(tx, MODEL_TEST)
    await store.answeredAs(tx, { connection: 'main', model: 'n', version: 'n-1' }, at)
    await store.askTests(tx, ASKED_TESTS)
    // and some that have ended with a report
    await store.askTests(tx, ENDED_TESTS)
    await store.moveAskedTests(tx, ENDED_TESTS.id, ['asking'], { state: 'passed', at, testedVersion: '1.0.0', testedDigest: ENDED_TESTS.releaseDigest, tests: 3, testsRight: 3 })
    await store.countBudgetDays(tx, { timeZone: 'America/New_York', from: '2026-11-01', at, dearest: { input: '1', output: '1' } })
    await store.addBudgetRun(tx, { ...BUDGET_RUN, runId }, { budget: 'each', subject: PERSON, said: {} })
    await store.addBudgetRun(tx, { ...BUDGET_RUN, runId: waits })
    await store.beginBudgetRuns(tx, [waits], at)
    await store.countBudgetTimes(tx, { at, reach: 'days', dearest: { input: '1', output: '1' } })
    await store.addBudgetTurn(tx, { ...TURN_ON_ITS_WAY, runId: waits })
    await store.addBudgetRest(tx, { ...REST, runId: waits, firstRun: waits, said: {} })
    await store.addBudgetExtra(tx, BUDGET_EXTRA)
    await store.addBudgetMarks(tx, [BUDGET_MARK])
    await store.addSetting(tx, SETTING)
    await store.addSettingProposal(tx, { ...SETTING, id: 'proposal-of-sales' })
    await store.setCodeSwitch(tx, { isOn: true, reason: 'r', by: PERSON, at })
    return (await store.getRun(tx, runId))!.caseId
  })
  // one whose record is gone, and what is left of it still has to go
  const goneId = await addTestRun(t.store, 'sales', { releaseId, at })
  await owner`update runs set record_deleted_by = 7, cleanup_due = 'values', state = 'done', ended_at = ${at} where id = ${goneId}`
  await owner`update trigger_events set run_id = ${runId} where id = 'event-of-sales'`
  await owner`update agent_memory_findings set id = ${FOUND_OLD} where what = 'old' and memory_id = ${READ.memory} and number = 3`
  await owner`update memory_services set talks = 'on', talks_since = ${at} where id = ${SERVICE}`
  await owner`insert into talks_outside (area_id, service, conversation_id, part, person_id, state, begun_at, said_there, holder, held_until) values ('sales', ${SERVICE}, ${TALK.id}, 1, ${PERSON}, 'waits', ${at}, '{1}', 'p', '2030-01-01')`
  await owner`insert into conversation_heard (area_id, conversation_id, id, at, body) values ('sales', ${TALK.id}, 'heard-of-sales', ${at}, ${new Uint8Array([1])})`
  await owner`insert into run_facts_left (area_id, before_at, before_id) values ('sales', 'infinity', '')`
  await owner`insert into run_sums_left (area_id, before_at, before_id) values ('sales', 'infinity', '')`
  await owner`insert into run_payers_left (area_id, before_at, before_id) values ('sales', 'infinity', '')`
  await owner`insert into action_numbers (area_id, number, run_id, attempt_id) select area_id, 'receipt-of-sales', run_id, id from action_attempts where id = 'attempt'`
  await t.store.inArea('sales', async (tx) => {
    await store.addStartRounds(tx, { ...ROUNDS, runId, about: 'about of sales', at })
    await store.addDoneThings(tx, { runId, things: [{ thing: 'thing of sales', isMade: true }], sentAt: at, doneAt: at })
  })
  await owner`update starts set trigger_id = ${HELD_START}, held_from = 'camera of sales' where run_id = ${waits}`
  await owner`update outside_mails set id = ${OUTSIDE_MAIL}`
  await owner`update channel_cards set id = ${CARD.id}, round = 1, version = 1, sent_at = ${at}`
  await owner`update channel_messages set outside_id = 'there' where id = 'message-of-card'`
  await t.store.inArea('sales', async (tx) => {
    await store.beginUsage(tx, { timeZone: 'America/New_York', at: new Date('2020-01-01') })
    await store.setUsageRules(tx, { byPerson: true, centres: { all: ['4711'], groups: [], otherwise: '4711' }, timeZone: 'America/New_York' })
    await store.setToldUse(tx, 'people', TOLD_TO)
    await store.noteUseDays(tx, { runs: [runId], times: [at] })
    await store.forgetUsagePerson(tx, GONE, at)
  })
  expect((await owner`select 1 from studio_use_days where area_id = 'sales' and day = ${TOLD_DAY} and told < version`).length).toBe(1)
  await owner`insert into usage_lines (area_id, payer_kind, payer, package, workflow, release_id, agent, connection, model, cost_centre) values ('sales', 'person', ${PERSON}, 'refunds', 'refund', ${releaseId}, 'refund-agent', 'models', 'large', '4711')`
  await owner`insert into model_levels (area_id, role, level, began, part, steps, calls, usd, normal_usd) values ('sales', 'main', 'easy', '2026-12-04T00:00:00Z', 0, 1, 2, 0.1, 1)`
  await owner`insert into usage_days (area_id, day, line, part, calls, usd, runs) select 'sales', '2026-12-04', id, 0, 1, 3, 1 from usage_lines where area_id = 'sales' and payer = ${PERSON}`
  await owner`insert into usage_runs (area_id, run_id, last_day, seen) values ('sales', ${runId}, '2026-12-04', '{2026-12}') on conflict do nothing`
  await t.store.asAdministrator((tx) => store.setRunNews(tx, ['sales'], { series: 'series', at }))
  await owner`insert into run_news_unnumbered (area_id, run_id, number, type, at, digest, result) values ('sales', ${runId}, 1, 'run.started', ${at}, 'a', null), ('sales', ${runId}, 2, 'run.finished', ${at}, 'b', 'done')`
  await t.store.inArea('sales', (tx) => store.numberNews(tx, 1))
  await owner`insert into leaving_results (area_id, run_id, what, number, look_at) values ('sales', ${runId}, 'answer', 1, ${at})`
  await owner`insert into quality_agents (area_id, package, agent, chosen_until) values ('sales', 'refunds', 'refund-agent', '2026-12-04')`
  await owner`insert into quality_days (area_id, day, package, agent, version, runs, chosen, judged, score_sum, score_squares) values ('sales', '2026-12-04', 'refunds', 'refund-agent', '1.0.0', 2, 2, 1, 5, 25)`
  await owner`insert into quality_day_scores (area_id, day, package, agent, version, judge, title, judged, score_sum) values ('sales', '2026-12-04', 'refunds', 'refund-agent', '1.0.0', 'judge:polite', 'Polite', 1, 5)`
  await owner`insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, chosen_at, taken_by, taken_until, held_usd) values ('sales', ${runId}, 'refund-agent', 'refunds', '2026-12-04', '1.0.0', 'sample', '1', ${at}, 'their program', ${at}, 2)`
  await owner`insert into quality_scores (area_id, run_id, agent, judge, title, result, least, most, good_from, severity, at) values ('sales', ${runId}, 'refund-agent', 'judge:polite', 'Polite', 5, 1, 5, 4, 'high', ${at})`
  await owner`insert into quality_rounds (area_id, id, name, made_by_kind, made_by, asked_at, chosen, found, runs, works, agents, state, ended_at, judged, low, score_sum) values
    ('sales', ${JUDGING_ROUND}, 'Round of sales', 'person', ${PERSON}, ${at}, '{}', 1, 1, 1, ${JSON.stringify([{ ...JUDGED, works: 1 }])}::text::jsonb, 'working', null, 0, 0, 0),
    ('sales', ${ENDED_ROUND}, 'Older round of sales', 'person', ${PERSON}, ${at}, '{}', 1, 1, 1, ${JSON.stringify([{ ...JUDGED, works: 1 }])}::text::jsonb, 'done', ${at}, 1, 1, 2)`
  for (const round of [JUDGING_ROUND, ENDED_ROUND]) await owner`insert into quality_round_judges (area_id, round_id, judge, place, asked, title, least, most, good_from) values ('sales', ${round}, 'judge:refunds/polite', 0, '{}', 'Polite', 1, 5, 4)`
  await owner`insert into quality_round_works (area_id, round_id, run_id, agent, package, version, kind, place, taken_by, taken_until, held_usd) values ('sales', ${JUDGING_ROUND}, ${runId}, 'refund-agent', 'refunds', '1.0.0', 'run', 1, 'their program', ${at}, 2)`
  await owner`insert into quality_round_works (area_id, round_id, run_id, agent, package, version, kind, place, state, score, is_low, ended_at) values ('sales', ${ENDED_ROUND}, ${runId}, 'refund-agent', 'refunds', '1.0.0', 'run', 1, 'judged', 2, true, ${at})`
  await owner`insert into quality_round_scores (area_id, round_id, run_id, agent, judge, title, result, least, most, good_from, at) values ('sales', ${ENDED_ROUND}, ${runId}, 'refund-agent', 'judge:refunds/polite', 'Polite', 2, 1, 5, 4, ${at})`
  await owner`insert into quality_round_costs (area_id, day, usd) values ('sales', '2026-12-05', 3)`
  await owner`insert into quality_costs (area_id, day, package, agent, usd) values ('sales', '2026-12-05', 'refunds', 'refund-agent', 3)`
  await owner`insert into quality_kind_costs (area_id, day, package, agent, kind, usd) values ('sales', '2026-12-05', 'refunds', 'refund-agent', 'call', 2)`
  await owner`insert into quality_lots (area_id, package, agent, kind, chosen_until) values ('sales', 'refunds', 'refund-agent', 'call', '2026-12-04')`
  await owner`insert into quality_kind_days (area_id, day, package, agent, version, kind, tool, there, chosen, judged, score_sum, score_squares) values ('sales', '2026-12-04', 'refunds', 'refund-agent', '1.0.0', 'call', 'action:book-refund', 4, 1, 1, 2, 4)`
  await owner`insert into quality_kind_day_scores (area_id, day, package, agent, version, kind, tool, judge, title, judged, low, score_sum) values ('sales', '2026-12-04', 'refunds', 'refund-agent', '1.0.0', 'call', 'action:book-refund', 'judge:polite', 'Polite', 1, 1, 2)`
  await owner`insert into quality_pieces (area_id, id, kind, package, agent, day, version, run_id, event, tool, came, why, place, state, score, chosen_at, ended_at) values ('sales', ${`c/${runId}/2`}, 'call', 'refunds', 'refund-agent', '2026-12-04', '1.0.0', ${runId}, 2, 'action:book-refund', 'done', 'sample', '1', 'judged', 2, ${at}, ${at})`
  await owner`insert into quality_pieces (area_id, id, kind, package, agent, day, version, run_id, event, tool, came, why, place, chosen_at, taken_by, taken_until, held_usd) values ('sales', ${`c/${runId}/1`}, 'call', 'refunds', 'refund-agent', '2026-12-04', '1.0.0', ${runId}, 1, 'action:book-refund', 'done', 'sample', '1', ${at}, 'their program', ${at}, 2)`
  await owner`insert into quality_piece_scores (area_id, piece_id, judge, title, result, least, most, good_from, severity, at) values ('sales', ${`c/${runId}/2`}, 'judge:polite', 'Polite', 2, 1, 5, 4, 'low', ${at})`
  await owner`insert into run_marks (area_id, run_id, person_id, is_good, at) values ('sales', ${runId}, ${PERSON}, true, ${at})`
  await owner`insert into answers_not_right (area_id, run_id, person_id, package, entry, title, owner, wrong, at) values ('sales', ${runId}, ${PERSON}, 'refunds', 'number/turnover', 'Turnover', 'approver', 'time', ${at})`
  await owner`insert into rechecks (area_id, id, name, why, made_by, made_at, chosen, runs) values ('sales', ${RECHECK}, 'Letters of sales', 'They named a wrong day', ${PERSON}, ${at}, '{"filter": null, "searched": false, "named": 1}', 1)`
  await owner`insert into documents_read (area_id, document, version, run_id, at) values ('sales', ${new Bun.CryptoHasher('sha256').update(DOCUMENT_READ).digest('hex')}, '3', ${runId}, ${at})`
  await owner`insert into files_met (area_id, run_id, file, mark, size, digest, met_at) values ('sales', ${runId}, ${FILE_MET}, '1', 3, ${'0'.repeat(64)}, ${at})`
  await owner`insert into held_runs (area_id, stop_id, run_id, release, passes, by_id, reason, asked_at, next_at) values ('sales', 'over', ${runId}, 'today', true, ${PERSON}, 'r', ${at}, ${at})`
  await owner`insert into recheck_runs (area_id, recheck_id, run_id, place) values ('sales', ${RECHECK}, ${runId}, 1)`
  const inTests = async (id: string, of: string, state: 'draft' | 'asked' | 'agreed') => {
    const [isAsked, isAgreed] = [state !== 'draft', state === 'agreed']
    await owner`insert into case_tests (area_id, id, run_id, package, version, release_digest, state, body, made_by, made_at, changed_at, asked_by, asked_at, agreed_by, agreed_at, next_at) values ('sales', ${id}::uuid, ${of}, 'refunds', '1.0.0', ${'a'.repeat(64)}, ${state}, ${new Uint8Array([1])}, ${PERSON}, ${at}, ${at}, ${isAsked ? PERSON : null}, ${isAsked ? at : null}, ${isAgreed ? GONE : null}, ${isAgreed ? at : null}, ${isAgreed ? at : null})`
  }
  await inTests(CASE_TEST, runId, 'draft')
  for (const [id, state] of [[ASKED_TEST, 'asked'], [AGREED_TEST, 'agreed']] as const) {
    const over = await addTestRun(t.store, 'sales', { releaseId, at })
    await owner`update runs set state = 'canceled', ended_at = ${at} where id = ${over}`
    await inTests(id, over, state)
  }
  for (const [state, id] of Object.entries(START_LISTS)) {
    await owner`insert into start_lists (area_id, id, name, start, package, workflow, made_by, made_at, in_their_name, columns, lines, state, why, since, next_at, data_key, key_id) values
      ('sales', ${id}::uuid, 'Theirs', 'refunds.refund.by-hand', 'refunds', 'refund', ${PERSON}, ${at}, false, '[]', 2, ${state}, ${state === 'held' ? 'person' : null}, ${at}, ${at}, ${new Uint8Array([1])}, 'k')`
    await owner`insert into start_list_lines (area_id, list_id, line, state, input) values ('sales', ${id}::uuid, 2, 'waiting', ${new Uint8Array([1])})`
    await owner`insert into start_list_lines (area_id, list_id, line, state, run_id, tried_at) values ('sales', ${id}::uuid, 3, 'begun', ${runId}, ${at})`
  }
  for (const [state, { set, test }] of Object.entries(SETS)) {
    const [isMade, isAsked, isAgreed] = [state !== 'making', state === 'asked' || state === 'agreed', state === 'agreed']
    await owner`insert into case_sets (area_id, id, name, package, made_by, made_at, changed_at, chosen, plan, found, able, runs, state, taken_by, taken_until, asked_by, asked_at, agreed_by, agreed_at) values
      ('sales', ${set}::uuid, 'Theirs', 'refunds', ${PERSON}, ${at}, ${at}, '{}', 'lot', 1, 1, 1, ${state}, 'their program', ${at}, ${isAsked ? PERSON : null}, ${isAsked ? at : null}, ${isAgreed ? GONE : null}, ${isAgreed ? at : null})`
    const over = isMade ? await addTestRun(t.store, 'sales', { releaseId, at }) : runId
    if (isMade) {
      await owner`update runs set state = 'canceled', ended_at = ${at} where id = ${over}`
      // the yes of the second person comes to each test when it leaves
      await inTests(test, over, isAsked ? 'asked' : 'draft')
      await owner`update case_tests set set_id = ${set}::uuid where id = ${test}::uuid`
    }
    await owner`insert into case_set_runs (area_id, set_id, run_id, place, state, test_id) values ('sales', ${set}::uuid, ${over}, 1, ${isMade ? 'made' : 'waits'}, ${isMade ? test : null}::uuid)`
    if (isAsked) await owner`insert into case_set_looks (area_id, set_id, person_id, test_id, at) values ('sales', ${set}::uuid, ${PERSON}, ${test}::uuid, ${at})`
  }
  await owner`update files set given_as = 'connection', given_by = ${CAME.connection}, digest = ${CAME.digest} where area_id = 'sales' and id = ${FILE.given}`
  await owner`update question_files set state = 'gone' where area_id = 'sales' and id = 'gone-letter'`
  await owner`insert into wrong_groups (area_id, id, package, name, cause, made_at) values ('sales', ${WRONG_GROUP}::uuid, 'refunds', 'Forgets the day', 'instructions', ${at}), ('sales', ${WRONG_OTHER}::uuid, 'refunds', 'Is not polite', 'example', ${at})`
  await owner`insert into wrong_cases (area_id, id, package, kind, run_id, test_id, at, group_id) values ('sales', ${WRONG_CASE}::uuid, 'refunds', 'mark', ${runId}, null, ${at}, ${WRONG_GROUP}::uuid), ('sales', ${WRONG_WAITS}::uuid, 'refunds', 'test', null, 'large', ${at}, null)`
  ids = { releaseId, otherReleaseId, runId, goneId, caseId, attemptId: 'attempt', troubleId, otherwiseId, ...ofBase }
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

/** Every row of `sales`, in every table. */
async function addGraphOfSales(tx: AreaTx, { thing, otherThing, fact }: Pick<Ids, 'thing' | 'otherThing' | 'fact'>): Promise<void> {
  await store.addFactGraph(tx, FACT_GRAPH, at)
  await store.takeFactGraph(tx, FACT_GRAPH.id, { holder: WRITES, at, until: new Date('2030-01-01') })
  await store.nameFactGraph(tx, FACT_GRAPH, CALLED, at)
  const node = { what: 'thing' as const, called: 'Nx_Part', digest: 'd', from: null, to: null }
  const written = [{ ...node, id: thing }, { ...node, id: otherThing }, { what: 'fact' as const, id: fact, called: 'Nx_IS_NEAR', digest: 'd', from: thing, to: otherThing }]
  await store.noteGraphDone(tx, FACT_GRAPH.id, { written, removed: [], changes: [], differences: [{ what: 'fact', id: fact, kind: 'gone', theirs: null }], next: [] }, at)
  await store.setFactGraphState(tx, FACT_GRAPH.id, 'ready', at)
}

async function rowsOfSales(): Promise<Record<string, unknown>> {
  const tables = (await owner`select c.relname as name from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'area_id' where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace order by 1`) as Array<{ name: string }>
  const all: Record<string, unknown> = {}
  for (const { name } of tables) all[name] = await owner.unsafe(`select to_jsonb(x)::text as row from "${name}" x where area_id = 'sales' order by 1`)
  return all
}

/**
 * How the work of each waiting list is taken, and the tables with the times that decide it. Whoever asks once for all areas looks only where a list says something, so
 * what the list does not name lies there until every area is looked at again. It comes first: the tests below leave something behind.
 */
const LATER = new Date('2200-01-01')
const LOOKS = '01950000-0000-7000-8000-0000000a5ced'
const MODELS = ['m', 'another', 'small']
/** An area that came back from a backup sends nothing until its operators have opened it, as the other tests want it. */
const OPEN_AGAIN = [
  "update recoveries set opened_at = began_at, opened_by = 'p', look_until = began_at where area_id = 'sales' and opened_at is null",
  "update recoveries set opened_at = null, opened_by = null, look_until = null where area_id = 'sales' and look_until = began_at",
] as const
/** `made`: what the rows of `sales` lack for it, and how they are afterwards as they were. */
const TAKEN: Record<string, { lists: readonly store.WaitingList[]; tables: string[]; about?: readonly (string | null)[]; made?: readonly [does: string, undoes: string]; find(tx: AreaTx, at: Date, about: string | null): Array<Promise<unknown>> }> = {
  alert_messages: { lists: ['alertMessages'], tables: ['alert_messages'], made: OPEN_AGAIN, find: (tx, at) => [store.takeAlertMessages(tx, { now: at, until: LATER, mailUntil: LATER, limit: 10 })] },
  base_documents: { lists: ['items', 'changes', 'rebuilds', 'newPictures', 'fromRuns'],
    tables: ['knowledge_items', 'knowledge_rereads'],
    find: (tx, at) => [store.listBasesToFinish(tx), store.basesToReadAgain(tx, at), store.listRebuilds(tx), store.takeItem(tx, LOOKS, at, LATER), store.takeReread(tx, LOOKS, at, LATER)],
  },
  base_drafts: { lists: ['draftings'], tables: ['knowledge_drafting'], find: (tx, at) => [store.takeDrafting(tx, LOOKS, at, LATER)] },
  base_groups: { lists: ['groupMeasurements'], tables: ['knowledge_group_measurements'], find: (tx, at) => [store.takeGroupMeasurement(tx, LOOKS, at, LATER)] },
  base_measurements: { lists: ['measurements'], tables: ['knowledge_measurements'], find: (tx, at) => [store.takeMeasurement(tx, LOOKS, at, LATER)] },
  base_scans: { lists: ['items'],
    tables: ['knowledge_items'],
    made: ["update knowledge_items set pictures = true where area_id = 'sales' and state = 'waiting'", "update knowledge_items set pictures = false where area_id = 'sales' and state = 'waiting'"],
    find: (tx, at) => [store.takeItem(tx, LOOKS, at, LATER, { pictures: true })],
  },
  base_steps: { lists: ['fromRuns'],
    tables: [],
    made: ["update knowledge_from_runs set signal_due = true where area_id = 'sales' and step = 'known'", "update knowledge_from_runs set signal_due = false where area_id = 'sales' and step = 'known'"],
    find: (tx) => [store.listStepsToTell(tx)],
  },
  budget_use: { lists: ['budgetRests'], tables: ['budget_rests'], find: (tx, at) => [store.listBudgetRests(tx, at)] },
  start_lists: { lists: ['startLists'], tables: ['start_lists'], find: (tx, at) => [store.takeStartList(tx, { program: 'p', at, until: LATER }), store.listOldStartLists(tx, new Date(at.getTime() - 30 * 86_400_000))] },
  case_sets: { lists: ['caseSets'], tables: ['case_sets'], find: (tx, at) => [store.takeCaseSet(tx, { program: 'p', at, until: LATER })] },
  channel_cards: { lists: ['channelCards'], tables: ['channel_cards'], find: (tx, at) => [store.takeCard(tx, at, LATER)] },
  channel_events: { lists: ['channelEvents'], tables: ['channel_events'], find: (tx, at) => [store.takeChannelEvent(tx, at, LATER)] },
  channel_messages: { lists: ['channelMessages'], tables: ['channel_messages'], find: (tx, at) => [store.takeChannelMessage(tx, at, LATER)] },
  fact_graphs: { lists: ['factGraphs'], tables: [], find: (tx) => [store.listFactGraphs(tx)] },
  fact_readings: { lists: ['factReadings', 'factMaps'],
    tables: ['knowledge_fact_readings'],
    made: ["update knowledge_fact_maps set compared = compared + 10 where area_id = 'sales'", "update knowledge_fact_maps set compared = compared - 10 where area_id = 'sales'"],
    find: (tx, at) => [store.takeFactReading(tx, LOOKS, at, LATER)],
  },
  facts_to_compare: { lists: ['factMaps', 'factReadings'], tables: ['knowledge_fact_maps'], find: (tx, at) => [store.takeToCompare(tx, LOOKS, at, LATER)] },
  inbox_steps: { lists: ['inbox', 'answered'], tables: ['approvals', 'questions', 'outside_people'], find: (tx, at) => [store.listOutsideDue(tx, at), store.listDue(tx, at), store.listSignalsDue(tx)] },
  mails: { lists: ['emails'], tables: ['notices', 'outside_mails'], find: (tx, at) => [store.takeNotices(tx, at, at, LATER), store.takeOutsideMail(tx, at, LATER)] },
  memory_deletions: { lists: ['memoryDeletions'], tables: [], find: (tx) => [store.listOpenMemoryDeletions(tx)] },
  memory_kind_jobs: { lists: ['memoryKindJobs'], tables: ['agent_memory_kind_jobs'], find: (tx, at) => [store.takeKindJob(tx, LOOKS, { now: at, until: LATER })] },
  memory_looks: { lists: ['memoryLooks'], tables: ['agent_memory_looks'], find: (tx, at) => [store.takeMemoryLook(tx, LOOKS, { now: at, until: LATER, nextAt: LATER })] },
  memory_services: { lists: ['memoryServices'], tables: [], find: (tx) => [store.getMemoryServices(tx)] },
  memory_vectors: { lists: ['memoryToRead'], tables: ['agent_memory_state'], about: MODELS, find: (tx, at, about) => [store.takeMemoryWithoutVector(tx, about!, { most: 10, now: at, until: LATER })] },
  memory_words: { lists: ['memoryToRead'], tables: [], find: (tx) => [store.takeMemoryWithoutWords(tx, 10)] },
  own_indexes: { lists: ['ownIndexes'], tables: [], find: (tx) => [store.listOwnIndexes(tx)] },
  page_pieces: { lists: ['pages'], tables: ['page_pieces'], find: (tx, at) => [store.listDuePieces(tx, at, 10)] },
  page_waits: { lists: ['pageWaits'], tables: ['page_waits'], find: (tx, at) => [store.listPageWaits(tx, { tellAgain: at, limit: 10 })] },
  public_agents: { lists: ['publicAgents'], tables: [], find: (tx) => [store.listPublicAgents(tx)] },
  quality_rounds: { lists: ['qualityRounds'], tables: ['quality_rounds'], find: (tx, at) => [store.listOpenRounds(tx, { at, limit: '1000' })] },
  reading_tests: { lists: ['readingTests'], tables: ['page_reading_tests'], find: (tx, at) => [store.takeReadingTest(tx, { now: at, until: LATER })] },
  record_kinds: { lists: ['recordKinds'], tables: ['knowledge_record_kinds'], find: (tx, at) => [store.takeRecordKind(tx, LOOKS, at, LATER)] },
  run_files: { lists: ['runFiles'], tables: ['run_files'], find: (tx, at) => [store.takeRunFile(tx, { program: 'p', now: at, until: LATER })] },
  run_questions: { lists: ['runQuestions'], tables: ['run_questions'], find: (tx, at) => [store.takeRunQuestion(tx, { program: 'p', now: at, until: LATER })] },
  search_work: { lists: ['searchWork'], tables: ['search_work'], about: MODELS, find: (tx, at, about) => [store.takeSearchWork(tx, about!, LOOKS, at, LATER)] },
  sources: { lists: ['sources', 'readings', 'news', 'oldRights'],
    tables: ['knowledge_readings', 'knowledge_sources', 'knowledge_source_news', 'knowledge_source_watches'],
    find: (tx, at) => [
      store.takeReading(tx, LOOKS, at, LATER), store.takeDueSources(tx, at), store.getArea(tx).then((area) => store.listOtherTimeZones(tx, area!.timeZone)), store.takeOldRights(tx, at, LATER),
      store.newsIsDue(tx, at).then(({ tend, watch, look }) => tend || watch || look),
    ],
  },
  stopped_turns: { lists: ['stoppedAnswers'], tables: ['conversation_turns'], find: (tx, at) => [store.listTurnsToCancel(tx, at)] },
  use_reports: {
    lists: ['useReports'], tables: ['use_report_times', 'use_report_sends'],
    find: (tx, at) => [store.takeUseSends(tx, { now: at, until: LATER, limit: 10 }), store.listUseReportTimes(tx).then((all) => all.filter(({ nextAt }) => nextAt <= at))],
  },
  webhook_calls: { lists: ['webhookCalls'], tables: ['webhook_calls'], made: OPEN_AGAIN, find: (tx, at) => [store.takeWebhookCalls(tx, { now: at, until: LATER, atOnce: 10, limit: 10 })] },
}

describe('a list of what waits names an area whenever something can be taken there', () => {
  class Undo extends Error {}
  const isSomething = (found: unknown): boolean => (Array.isArray(found) ? found.length > 0 : Boolean(found))
  for (const kind of Object.keys(TAKEN))
    test(kind, async () => {
      const { tables, about = [null], made, find, lists } = TAKEN[kind]!
      const before = await rowsOfSales()
      if (made) await owner.unsafe(made[0])
      const times = new Set([Date.parse('2000-01-01'), Date.parse('2100-01-01')])
      for (const table of tables) {
        const rows = (await owner.unsafe(`select to_jsonb(x)::text as row from "${table}" x where area_id = 'sales'`)) as Array<{ row: string }>
        for (const [time] of rows.flatMap(({ row }) => [...row.matchAll(/\d{4}-\d\d-\d\dT[\d:.]+[+-]\d\d:\d\d/g)])) for (const more of [-1, 0, 1]) times.add(Date.parse(time) + more)
      }
      let isFound = false
      for (const one of about)
        for (const at of [...times].map((ms) => new Date(ms))) {
          let found: unknown[] = []
          const undone = t.store.inArea('sales', async (tx) => {
            for (const ask of find(tx, at, one)) found = [...found, await ask]
            throw new Undo()
          })
          await undone.catch((err: unknown) => {
            if (!(err instanceof Undo)) throw err
          })
          if (!found.some(isSomething)) continue
          isFound = true
          const said = await t.store.asAdministrator((tx) => store.areasWhereWaits(tx, { lists, areas: ['nowhere', 'sales'], now: at }))
          expect([at, one, said]).toEqual([at, one, ['sales']])
        }
      if (made) await owner.unsafe(made[1])
      expect(await rowsOfSales()).toEqual(before)
      // or this test says nothing
      expect(isFound).toBe(true)
    })

  test('the marks of the roles are those that an area has by itself, also while somebody is away', async () => {
    const days = (await owner.unsafe("select first_day::text as first, last_day::text as last from absences where area_id = 'sales'")) as Array<{ first: string; last: string }>
    // a day before, each end of it, and a day after: one of them is in the other day by the time zone of every area
    const times = [new Date('2000-01-01'), ...days.flatMap(({ first, last }) => [first, last]).flatMap((day) => [-36, 12, 36].map((hours) => new Date(Date.parse(day) + hours * 3_600_000)))]
    const marks = new Set<string | undefined>()
    for (const at of times) {
      const all = await t.store.asAdministrator((tx) => store.rolesMarks(tx, at))
      for (const area of ['sales', 'finance']) expect(all.get(area) ?? '').toBe(await t.store.inArea(area, (tx) => store.rolesMark(tx, at)))
      marks.add(all.get('sales'))
    }
    expect(marks).not.toContain(undefined)
    // while somebody is away the mark is another one, or this test says nothing
    expect(marks.size).toBeGreaterThan(1)
  })

  test('every list is there', () => {
    expect([...new Set(Object.values(TAKEN).flatMap(({ lists }) => lists))].toSorted()).toEqual(store.WAITING_LISTS.toSorted())
  })
})

describe('no function reaches a row of another area', () => {
  test('every function of the store has a line here', () => {
    const functions = Object.keys(store).filter((name) => !NO_QUERY.includes(name))
    expect(functions.sort()).toEqual([...Object.keys(ATTEMPTS), ...Object.keys(OVER_ALL_AREAS)].sort())
  })

  for (const [name, { call, answer }] of Object.entries(ATTEMPTS)) {
    test(name, async () => {
      const before = await rowsOfSales()
      class Undo extends Error {}
      let got: unknown
      await t.store
        .inArea('finance', async (tx) => {
          got = await call(tx, ids)
          throw new Undo()
        })
        .catch((err: unknown) => {
          if (!(err instanceof Undo)) got = err instanceof store.StoreError ? err.code : err
        })
      expect(got).toEqual(answer)
      // and once more so that what it writes stays: the rows of the other area are the same
      await t.store.inArea('finance', (tx) => call(tx, ids)).catch(() => {})
      expect(await rowsOfSales()).toEqual(before)
      await owner`update areas set event_count = 0, event_digest = null, settings_number = 0, settings_file = null where id = 'finance'`
      for (const table of ['start_list_lines', 'start_lists', 'change_notes', 'changes_to_read', 'changes_since', 'connection_days', 'connection_day_uses', 'outside_computer_acts', 'outside_computers', 'class_prints', 'class_changes', 'class_marks', 'case_classes', 'outside_sessions', 'knowledge_source_watches', 'person_requests', 'said_no_prints', 'said_no_marks', 'said_no', 'rule_finds', 'rule_measures', 'case_sets', 'memory_objections', 'agent_memory_sent', 'agent_memories', 'agent_memory_calls', 'agent_memory_looks', 'agent_memory_kind_jobs', 'guard_maps', 'guard_calls', 'guard_days', 'guard_day_finds', 'run_file_parts', 'run_files', 'workbench_parts', 'workbench_changes', 'workbench_repositories', 'workbenches', 'computers', 'asked_tests', 'run_questions', 'run_question_costs', 'alert_times', 'alert_secrets', 'alert_rounds', 'run_series', 'schedule_starts', 'event_arrivals', 'event_messages', 'event_secrets', 'legal_holds', 'agent_memory_deletions', 'model_levels', 'model_states', 'model_versions', 'model_tests', 'outside_domains', 'outside_rules', 'mail_design_choices', 'mail_fronts', 'area_setting_proposals', 'area_settings', 'knowledge_from_runs', 'knowledge_bases', 'search_shelves', 'files', 'chat_agents', 'run_views', 'run_looks', 'run_tags', 'run_uses', 'model_calls', 'run_facts', 'run_facts_left', 'file_links', 'worker_calls', 'workers', 'worker_offers', 'studio_days', 'studio_agent_days', 'studio_agents', 'proof_days', 'budget_areas', 'usage_days', 'usage_lines', 'usage_runs', 'usage_gone', 'usage_areas', 'budget_days', 'budget_runs', 'budget_extras', 'budget_marks', 'quality_agents', 'quality_scores', 'quality_runs', 'quality_day_scores', 'quality_days', 'quality_costs', 'quality_lots', 'quality_round_scores', 'quality_round_works', 'quality_round_judges', 'quality_rounds', 'quality_round_costs', 'quality_piece_scores', 'quality_pieces', 'quality_kind_day_scores', 'quality_kind_days', 'quality_kind_costs', 'run_marks', 'identities', 'event_counts', 'source_looks', 'entry_facts', 'entry_findings', 'tool_changes_of_choices', 'tool_changes', 'tool_looks', 'tool_versions', 'stopped_runs', 'event_waits', 'record_list_runs', 'record_lists', 'troubles', 'notices', 'hidden_values', 'case_signs', 'area_events', 'connections', 'secrets', 'entry_states', 'stops', 'triggers', 'area_roles', 'access_keys', 'active_releases', 'package_uses', 'run_releases', 'run_steps', 'runs', 'cases', 'releases']) await owner.unsafe(`delete from ${table} where area_id = 'finance'`)
    })
  }

  test('the calls of the open door above are real: in its own area the run of an agent of another kit is found', async () => {
    class Undo extends Error {}
    const grant = { package: 'refunds', agent: 'booker', workflow: 'refund' }
    await t.store
      .inArea('sales', async (tx) => {
        await store.addAccessKey(tx, { id: 'key-of-agent', name: 'n', hash: 'hash of the agent', start: 'nxd_', role: 'agent', agent: grant, by: 'maker', at, endsAt: new Date('2027-01-01') })
        const opened = await store.openDoorRun(tx, { ...grant, key: 'letter 1', runId: 'door-run', caseId: 'door-case', releaseId: ids.releaseId, accessKey: 'key-of-agent', at, deadlineAt: at })
        expect(opened).toMatchObject({ isNew: true, run: { runId: 'door-run', caseId: 'door-case', namedCase: true, isOpen: true } })
        expect(await store.openDoorRun(tx, { ...grant, key: 'letter 1', runId: 'other', caseId: 'other', releaseId: ids.releaseId, accessKey: 'key-of-agent', at, deadlineAt: at })).toMatchObject({ isNew: false, run: { runId: 'door-run' } })
        expect((await store.doorRun(tx, grant, 'door-run'))?.runId).toBe('door-run')
        expect((await store.doorRunById(tx, 'door-run'))?.runId).toBe('door-run')
        expect((await store.doorRunOfCase(tx, grant, 'letter 1'))?.runId).toBe('door-run')
        expect(await store.makersOfDoorRun(tx, 'door-run')).toEqual(['maker'])
        // a second key asks in the run, twice, and the key that began it once more: each key is kept once, and both makers are named
        const doorKeys = async (): Promise<unknown> => JSON.parse(((await sqlOf(tx)`select door_keys::text as keys from runs where id = 'door-run'`) as Array<{ keys: string }>)[0]!.keys)
        await store.addAccessKey(tx, { id: 'second-key-of-agent', name: 'n2', hash: 'hash of the second key', start: 'nxd_', role: 'agent', agent: grant, by: 'other-maker', at, endsAt: new Date('2027-01-01') })
        expect(await doorKeys()).toEqual(['key-of-agent'])
        for (const key of ['second-key-of-agent', 'key-of-agent', 'second-key-of-agent']) await store.noteDoorKey(tx, 'door-run', key)
        expect(await doorKeys()).toEqual(['key-of-agent', 'second-key-of-agent'])
        expect(await store.makersOfDoorRun(tx, 'door-run')).toEqual(['maker', 'other-maker'])
        // the maker of a key that was taken back is still somebody who asked
        expect(await store.revokeAccessKey(tx, 'second-key-of-agent', { by: 'maker', at })).toBeTruthy()
        expect(await store.makersOfDoorRun(tx, 'door-run')).toEqual(['maker', 'other-maker'])
        // a call of a third key into the open run says that the run does not name it yet, and a run of the Runtime itself keeps no key
        expect(await store.openDoorRun(tx, { ...grant, key: 'letter 1', runId: 'other', caseId: 'other', releaseId: ids.releaseId, accessKey: 'third-key', at, deadlineAt: at })).toMatchObject({ isNew: false, hasKey: false })
        await store.noteDoorKey(tx, 'door-run', 'third-key')
        expect(await doorKeys()).toEqual(['key-of-agent', 'second-key-of-agent', 'third-key'])
        for (const accessKey of ['key-of-agent', 'third-key']) {
          expect(await store.openDoorRun(tx, { ...grant, key: 'letter 1', runId: 'other', caseId: 'other', releaseId: ids.releaseId, accessKey, at, deadlineAt: at })).toMatchObject({ isNew: false, hasKey: true })
        }
        expect(await store.makersOfDoorRun(tx, 'door-run')).toEqual(['maker', 'other-maker'])
        expect(await store.makersOfDoorRun(tx, ids.runId)).toEqual([])
        expect(await store.listOverdueDoorRuns(tx, new Date('2030-01-01'))).toEqual([{ runId: 'door-run', agent: 'booker' }])
        // what the Console shows of it: which runs are its own, and how it used the door
        expect(await store.listDoorOfRuns(tx, ['door-run', ids.runId, 'no-such-run'])).toEqual([{ runId: 'door-run', agent: 'booker', namedCase: true }])
        expect(await store.listDoorOfRuns(tx, [])).toEqual([])
        expect(await store.openDoorRun(tx, { ...grant, key: null, runId: 'bare-run', caseId: 'bare-case', releaseId: ids.releaseId, accessKey: 'key-of-agent', at, deadlineAt: null })).toMatchObject({ isNew: true, run: { namedCase: false } })
        expect(await store.openDoorRun(tx, { ...grant, key: 'letter 2', runId: 'second-run', caseId: 'second-case', releaseId: ids.releaseId, accessKey: 'key-of-agent', at, deadlineAt: null })).toMatchObject({ isNew: true, run: { namedCase: true } })
        // three runs, and one of them is a call without a case
        expect(await store.countDoorUse(tx, { now: at, since: at })).toEqual([{ package: 'refunds', agent: 'booker', keys: 1, runs: 3, runsWithoutCase: 1 }])
        // a key that is over or revoked opens nothing, and runs from before the time asked for are not counted
        expect(await store.countDoorUse(tx, { now: new Date('2027-01-01'), since: new Date(at.getTime() + 1) })).toEqual([])
        expect(await store.revokeAccessKey(tx, 'key-of-agent', { by: 'maker', at })).toBeTruthy()
        expect(await store.countDoorUse(tx, { now: at, since: at })).toEqual([{ package: 'refunds', agent: 'booker', keys: 0, runs: 3, runsWithoutCase: 1 }])
        await store.addObservation(tx, { id: 'seen-by-door', runId: 'door-run', tool: { kind: 'read', id: 'get-invoice' }, input: {}, forPerson: null, at, version: null, digest: 'd', kept: { digest: 'd', size: 1, keyId: null, until: at } })
        expect(await store.listSeenByRun(tx, 'door-run', 10)).toEqual(['seen-by-door'])
        // the time to keep the answer is over: its digest still tells whether something has changed (#1488)
        expect(await store.forgetObservation(tx, 'seen-by-door', at)).toBe(true)
        expect(await store.listSeenByRun(tx, 'door-run', 10)).toEqual(['seen-by-door'])
        // the key of the case is free again, so another run can have it
        const later = new Date(at.getTime() + 1)
        expect(await store.findCase(tx, { package: 'refunds', workflow: 'refund', key: 'letter 1', at: later })).toMatchObject({ runId: 'door-run', isHeld: true })
        await store.letGoOfDoorCase(tx, 'door-run', at)
        expect(await store.findCase(tx, { package: 'refunds', workflow: 'refund', key: 'letter 1', at: later })).toMatchObject({ runId: 'door-run', isHeld: false })
        throw new Undo()
      })
      .catch((err: unknown) => {
        if (!(err instanceof Undo)) throw err
      })
  })

  test('the calls for an index of our own are real too: in their own area each of them finds what it names', async () => {
    await t.store.inArea('sales', async (tx) => {
      const row = { id: OWN_INDEX.id, state: 'ready', name: OWN_INDEX.name, wholeTo: 0 }
      expect([await store.listOwnIndexes(tx, 'rules'), await store.readyOwnIndex(tx, OWN_INDEX), await store.stateOfOwnIndex(tx, OWN_INDEX.id)]).toMatchObject([[row], row, 'ready'])
      expect([await store.takeOwnIndex(tx, OWN_INDEX.id, { holder: 'another', at, until: at }), await store.holdOwnIndex(tx, OWN_INDEX.id, WRITES, new Date('2030-01-01'))]).toEqual([null, true])
      expect([await store.sizeOfVectors(tx, OWN_INDEX), (await store.oneWritten(tx, OWN_INDEX))?.version, await store.countOwnIndex(tx, OWN_INDEX)]).toMatchObject([384, 1, { documents: 1, parts: 1 }])
      expect([(await store.documentsToWrite(tx, OWN_INDEX, 10)).map(({ document }) => document), await store.documentsToRemove(tx, OWN_INDEX, 10), (await store.documentsNotThere(tx, OWN_INDEX, 1, 10)).map(({ id }) => id)]).toEqual([[HANDBOOK], [{ document: GONE_DOCUMENT, numbers: [1], files: [] }], [HANDBOOK]])
      expect((await store.documentsThatFit(tx, { shelf: SHELF, edition: 1, among: [HANDBOOK] }, 10)).map(({ id }) => id)).toEqual([HANDBOOK])
    })
  })

  test('so are the calls for the customers that documents name', async () => {
    class Undo extends Error {}
    await t.store.inArea('sales', async (tx) => {
      const [kind, sure, asked] = [RECORD_KIND.id, ids.sureRecord, ids.askedRecord]
      const [{ inUse }] = (await sqlOf(tx)`select in_use as "inUse" from knowledge_bases where id = 'rules'`) as [{ inUse: number }]
      const { shelf } = ((await sqlOf(tx)`select shelf_id::text as shelf from knowledge_bases where id = 'rules'`) as Array<{ shelf: string }>)[0]!
      expect([(await store.getRecordKind(tx, 'rules', kind))?.thing, (await store.listRecordKinds(tx, 'rules')).map(({ id, documents }) => [id, documents]), await store.spacesOfBase(tx, 'rules')]).toEqual(['customer', [[kind, 2]], [{ space: SPACE, version: 1 }]])
      expect([(await store.recordsInDocuments(tx, [RULE], [SPACE])).map(({ id }) => id), (await store.askedNames(tx, 'rules', { readers: null, after: '0', limit: 10 })).map(({ id }) => id), (await store.getNamed(tx, 'rules', asked))?.id]).toEqual([[sure, asked], [asked], asked])
      expect([(await store.sureRecords(tx, kind, { after: '0', limit: 10, onlyDecided: false })).map(({ id }) => id), (await store.takeNamed(tx, { ...OLD_KEY, after: '0' })).map(({ id }) => id).filter((id) => id === sure || id === asked)]).toEqual([expect.arrayContaining([sure]), [sure, asked].sort((a, b) => Number(a) - Number(b))])
      expect((await store.documentsToMatch(tx, { shelf, version: inUse, since: null, after: '00000000-0000-0000-0000-000000000000', limit: 10, mostLetters: 1000 })).map(({ id }) => id)).toContain(RULE)
      expect((await store.documentsThatFit(tx, { shelf: SHELF, edition: 1, where: [{ field: '', is: 'about', values: [MARK], orEmpty: false }] }, 10)).map(({ id }) => id)).toEqual([HANDBOOK])
      await store.putNamed(tx, { id: sure, kind, space: SPACE, isSure: true, mark: 'd'.repeat(64), saidMark: 'd'.repeat(64), ciphertext: new Uint8Array([9]), keyId: 'k2' })
      expect([await store.holdRecordKind(tx, kind, COMPARES, at), await store.decideNamed(tx, asked, { mark: MARK, sealed: new Uint8Array([8]), keyId: 'k1', by: PERSON, at }), await store.lookAgain(tx, 'rules', kind, { at })]).toEqual([true, true, true])
      await store.dropNamed(tx, [sure])
      expect([(await store.recordsInDocuments(tx, [RULE], [SPACE])).map(({ id, decidedBy }) => [id, decidedBy]), await store.noteRecordKind(tx, kind, COMPARES, { space: SPACE, listMark: 'f'.repeat(64), version: 1, records: 1, at, nextAt: at })]).toEqual([[[asked, PERSON]], true])
      expect([(await store.askedNames(tx, 'rules', { readers: null, after: '0', limit: 10, decided: true })).map(({ id }) => id), await store.askNamedAgain(tx, asked), await store.recordsInDocuments(tx, [RULE], [SPACE])]).toEqual([[asked], true, []])
      await store.forgetRecords(tx, kind)
      expect(await store.removeRecordKind(tx, 'rules', kind)).toBeTrue()
      throw new Undo()
    }).catch((error: unknown) => { if (!(error instanceof Undo)) throw error })
  })

  test('so are the calls for a graph of the customer', async () => {
    class Undo extends Error {}
    await t.store.inArea('sales', async (tx) => {
      const [row, { thing, otherThing, fact }] = [{ id: FACT_GRAPH.id, state: 'ready', names: CALLED, key: FACT_GRAPH.key }, ids]
      expect([await store.listFactGraphs(tx, 'rules'), await store.getFactGraph(tx, FACT_GRAPH.id), await store.takeFactGraph(tx, FACT_GRAPH.id, { holder: 'another', at, until: at }), await store.holdFactGraph(tx, FACT_GRAPH.id, WRITES, new Date('2030-01-01'))]).toMatchObject([[row], row, null, 'ready'])
      expect([await store.countGraphItems(tx, FACT_GRAPH.id), await store.typesOfGraph(tx, FACT_GRAPH.id), await store.itemsBeside(tx, FACT_GRAPH.id, [thing]), (await store.graphItemsAfter(tx, FACT_GRAPH.id, 'thing', '0', 10)).map(({ id }) => id)]).toEqual([{ things: 2, facts: 1 }, ['Nx_IS_NEAR'], [fact], [thing, otherThing].sort((a, b) => Number(a) - Number(b))])
      expect([[...(await store.factsToWrite(tx, 'rules', [fact], ['near'])).keys()], [...(await store.thingsToWrite(tx, 'rules', [thing, otherThing], ['near'])).things.keys()].sort(), await store.countFactsToLie(tx, 'rules', ['near'])]).toEqual([[fact], [thing, otherThing].sort(), 1])
      expect([(await store.nextGraphChanges(tx, FACT_GRAPH.id, 10)).map(({ what, id }) => `${what} ${id}`), await store.countGraphChanges(tx, FACT_GRAPH.id)]).toEqual([[`fact ${fact}`], 1])
      expect([await store.countDifferences(tx, FACT_GRAPH.id), (await store.listDifferences(tx, FACT_GRAPH.id, { after: null, limit: 10 })).map(({ id, kind }) => [id, kind]), [...(await store.differencesOf(tx, FACT_GRAPH.id, 'fact', [fact])).keys()]]).toEqual([1, [[fact, 'gone']], [fact]])
      expect([(await store.namesTold(tx, READER, [thing, otherThing])).length, await store.namesToTry(tx, 'rules', 'part', 1), (await store.thingsNamed(tx, READER, 'part', ['p-20'])).get('p-20')]).toEqual([2, ['P 20'], thing])
      // nobody asks it while something waits or was changed there
      const asked = { base: 'rules', place: FACT_GRAPH.place, edition: 1, names: CALLED }
      expect(await store.readyFactGraph(tx, asked)).toBeNull()
      await store.noteGraphDone(tx, FACT_GRAPH.id, { written: [], removed: [{ what: 'fact', id: fact }], changes: (await store.nextGraphChanges(tx, FACT_GRAPH.id, 10)).flatMap(({ numbers }) => numbers), differences: [], next: [] }, at)
      expect(await store.readyFactGraph(tx, asked)).toMatchObject(row)
      expect(await store.findForgotten(tx, FACT_GRAPH, ['near'])).toBe(1)
      throw new Undo()
    }).catch((err: unknown) => {
      if (!(err instanceof Undo)) throw err
    })
  })

  test('so is the one for tests that have ended', async () => {
    expect(await t.store.inArea('sales', (tx) => store.endedAskedTests(tx, 10))).toMatchObject([{ package: ENDED_TESTS.package, testedVersion: '1.0.0', tests: 3, testsRight: 3 }])
  })

  test('the calls for websites are real too: in their own area each of them finds what it names', async () => {
    await t.store.inArea('sales', async (tx) => {
      expect([(await store.getSource(tx, WEBSITE))?.title, (await store.listSources(tx, 'rules')).map(({ kind }) => kind), (await store.getSourceOfMessage(tx, SITE_MESSAGE))?.id, (await store.basesOfConnection(tx, 'members')).map(({ id }) => id)]).toEqual(['Help', ['website', 'sharepoint'], WEBSITE, ['rules']])
      expect([(await store.takeDueSources(tx, new Date('2030-01-01'))).length, (await store.listOtherTimeZones(tx, 'UTC')).length, (await store.getOpenReading(tx, WEBSITE))?.number, (await store.listReadings(tx, WEBSITE)).map(({ state }) => state)]).toEqual([2, 2, 2, ['open', 'failed']])
      expect((await store.sourcesNow(tx, BASE)).find(({ source }) => source === WEBSITE)).toMatchObject({ asked: 1, known: 2, last: { number: 1 }, open: { number: 2 } })
      expect([(await store.pagesBesideBase(tx, BASE, { id: WEBSITE, changedAt: at })).length, (await store.nextPages(tx, WEBSITE, 2, 10)).map(({ address }) => address), (await store.listPages(tx, WEBSITE)).length, (await store.countPages(tx, WEBSITE)).groups]).toEqual([3, [NEXT_PAGE], 3, { new: 2, left_out: 1 }])
      expect(await store.holdReading(tx, READS, new Date('2030-01-01'))).toBe(true)
      expect((await store.getFile(tx, FILE.page))?.state).toBe('waiting')
    })
  })

  test('the calls for the notices of document systems are real too', async () => {
    await t.store.inArea('sales', async (tx) => {
      const { id: watch } = (await store.takeDueWatches(tx, at, LONG_AFTER, 10))[0]!
      expect(await store.newsIsDue(tx, LONG_AFTER)).toEqual({ tend: true, watch: true, look: true })
      expect(await store.watchOf(tx, WATCHED, at)).toBe(watch)
      expect(await store.getChannel(tx, CHANNEL.id)).toMatchObject({ id: CHANNEL.id, watch, system: 'sharepoint', there: 'theirs' })
      expect((await store.newsNow(tx, BASE.id)).find(({ source }) => source === PLACE)).toMatchObject({ watch: { state: 'arrive', taken: 1, refused: 0, repeated: 0 } })
      expect((await store.takeSourcesToTend(tx, at, LONG_AFTER, 10)).map(({ id }) => id)).toContain(PLACE)
      expect((await store.broughtByReadings(tx, BASE, PLACE, [1], null)).get(1)).toMatchObject({ number: 1, name: null })
      expect(await store.begunBefore(tx, WEBSITE, 2)).toEqual(at)
    })
  })

  test('the calls for document systems are real too: in their own area each of them finds what it names', async () => {
    await t.store.inArea('sales', async (tx) => {
      const later = new Date('2030-01-01')
      expect([await store.markerOfSource(tx, PLACE), await store.getListing(tx, PLACE, 1)]).toMatchObject([{ keyId: 'k1' }, { listing: LISTING, isListed: true, isFull: true }])
      expect((await store.takeMarkers(tx, { ...OLD_KEY, after: null })).map(({ source, number }) => [source, number])).toEqual([[PLACE, -1], [PLACE, 0], [PLACE, 1]])
      expect(await store.filesThere(tx, PLACE)).toEqual([{ address: NAMED_THERE, there: IN_PLACE }])
      expect(await store.filesToRead(tx, PLACE, 1, 10)).toEqual([{ address: NAMED_THERE, there: IN_PLACE, brought: null }])
      expect([await store.knownNodes(tx, PLACE, LISTING, ['page', 'none']), (await store.nodesToAsk(tx, PLACE, LISTING, 10)).map(({ id }) => id), (await store.lastKnownNodes(tx, PLACE, ['page'])).size]).toEqual([new Set(['page']), ['below', 'folder', 'page'], 1])
      expect([(await store.nodesBelow(tx, PLACE, LISTING, 'page')).map(({ id }) => id), await store.chosenPages(tx, PLACE, '', 10), await store.chosenAmong(tx, PLACE, ['page']), (await store.chosenNodes(tx, PLACE, '', 10)).map(({ id }) => id)]).toEqual([['below'], ['below', 'page'], new Set(['page']), ['below', 'page']])
      expect([(await store.nodeOf(tx, PLACE, 'below'))?.parentId, await store.addressesOfPages(tx, PLACE, ['PAGE'])]).toEqual(['page', new Map([['PAGE', 'https://acme.test/page']])])
      expect([(await store.foldersOfSource(tx, PLACE)).map(({ id }) => id), await store.foldersAmong(tx, PLACE, ['folder', 'page'])]).toEqual([['folder'], new Set(['folder'])])
      expect([await store.peopleKnownSince(tx, PLACE, ['person'], at), (await store.groupsNow(tx, PLACE, ['group'])).get('group')]).toEqual([new Set(['person']), { asOf: at, oldest: at, problems: [], hasPeople: true }])
      expect([(await store.filesToAskRights(tx, PLACE, 1, { from: later, isAll: true, after: 0, limit: 10 })).map(({ id }) => id), (await store.filesWithOldRights(tx, PLACE, later, 10)).map(({ id }) => id)]).toEqual([['file'], ['file']])
      expect([await store.takeOldRights(tx, later, later), await store.sourcesWithRights(tx, 'rules')]).toEqual([PLACE, [{ id: PLACE, title: 'Guides' }]])
      // by the address the person themselves, the group that they are in, and the set with that group
      expect(await store.readersThere(tx, [{ source: PLACE, digest: 'address' }], new Date(0))).toHaveLength(3)
      expect(await store.restsOf(tx, READS_PLACE)).toBe(0)
      expect(await store.holdReading(tx, READS_PLACE, later)).toBe(true)
    })
  })

  test('the calls above are real: in their own area the same ids are found', async () => {
    await t.store.inArea('sales', async (tx) => {
      expect((await store.getRun(tx, ids.runId))?.id).toBe(ids.runId)
      // one address of somebody with a role here, and of whoever is not asked about by name the domain
      expect([await store.whoIsOurs(tx, ['sam@example.com', 'mara@hill.test']), await store.whoIsOurs(tx, ['mara@hill.test'])]).toEqual([['sam@example.com'], ['@example.com']])
      expect((await store.askedOften(tx, { from: new Date(0), to: new Date('2030-01-01') })).rules).toMatchObject([{ package: 'refunds', rule: 'r', asked: 3, yes: 2, waiting: 1 }])
      const leftBy = [(await store.listActionsOfRun(tx, ids.runId)).actions.map(({ id }) => id), await store.runsWithSomethingLeft(tx, [ids.runId]), await store.isWorkTakenOn(tx, ids.runId), await store.countHalfDone(tx, { covers: 'run', target: ids.runId })]
      expect(leftBy).toEqual([['attempt'], new Set([ids.runId]), true, { runs: 1, begun: 1 }])
      expect([await store.isRunDeleted(tx, ids.runId), await store.isRunDeleted(tx, ids.goneId)]).toEqual([false, true])
      expect((await store.getRelease(tx, ids.releaseId))?.id).toBe(ids.releaseId)
      expect((await store.holdRelease(tx, ids.releaseId))?.id).toBe(ids.releaseId)
      expect([await store.wasPackageActive(tx, 'refunds'), await store.wasPackageActive(tx, 'other')]).toEqual([true, false])
      expect([await store.wasReleaseActive(tx, ids.releaseId), await store.releaseRevokedAt(tx, ids.releaseId)]).toEqual([true, at])
      expect([await store.whyRetired(tx, ids.otherReleaseId), await store.whyRetired(tx, ids.releaseId)]).toEqual(['It books twice.', null])
      expect((await store.listEndedStopsOfRelease(tx, ids.releaseId, at)).map(({ id }) => id)).toEqual(['over too'])
      const [step] = await store.listSteps(tx, ids.runId)
      expect(await store.getStep(tx, ids.runId, step!)).toEqual(step!)
      expect(await store.placesOfSteps(tx, ids.runId, [step!.step])).toMatchObject([{ step: step!.step }])
      expect(await store.listReleases(tx)).toHaveLength(2)
      expect(await store.listRunsDeletedBy(tx, 7)).toHaveLength(1)
      expect(await store.listCleanUps(tx)).toHaveLength(1)
      expect(await store.getTriggerEvent(tx, 'form', ['k'])).toEqual({ id: 'event-of-sales', digest: null, runId: ids.runId })
      expect(await store.listNamedStarts(tx, { workflow: 'refund' }, ['k'])).toMatchObject([{ triggerId: 'form', runId: ids.runId }])
      expect(await store.findTriggers(tx, { id: 'form' })).toMatchObject([{ id: 'form', releaseId: ids.releaseId }])
      expect(await store.listLines(tx)).toMatchObject([{ triggerId: HELD_START, waiting: 1, held: 1 }])
      const [held] = await store.listHeldSenders(tx)
      expect(held).toMatchObject({ triggerId: HELD_START, runs: 1 })
      expect([await store.listHeldOfSender(tx, held!, 10), await store.heldStartOf(tx, held!.runId)]).toEqual([[held!.runId], HELD_START])
      expect(await store.makerOfStart(tx, ids.runId)).toBe('p')
      expect((await store.findAttempt(tx, 'book-refund', 'key of sales'))?.id).toBe(ids.attemptId)
      expect(await store.listAttempts(tx, { list: 'loud' })).toHaveLength(1)
      expect(await store.listAttempts(tx, { list: 'run', runId: ids.runId })).toHaveLength(1)
      expect((await store.getCounter(tx, 'counter of sales'))?.reserved).toBe('5')
      expect([await store.hasCountedBudgetDays(tx), await store.listBudgetLines(tx), await store.listWaitingRuns(tx, [ids.runId]), await store.budgetWaitOf(tx, ids.runId)]).toEqual([true, [{ budget: 'each', subject: PERSON, waiting: 1, since: at }], [{ ...BUDGET_RUN, runId: ids.runId }], { budget: 'each', said: {}, askedAt: at, begunAt: null }])
      // the run waits before a call of a model, so nothing is set aside for it
      expect([await store.readBudgets(tx, [BUDGET_ASKED], at), await store.readBudgetSubjects(tx, { ...BUDGET_ASKED, what: 'runs' }, { limit: 10 })]).toEqual([[{ id: 'each', subject: PERSON, used: '0', guessed: '0', held: '0', working: 0, more: '3', hasLine: true }], [{ subject: PERSON, used: '1', of: 1 }]])
      expect([await store.judgingMoneySpent(tx, JUDGED, JUDGING.today), await store.listJudgingCosts(tx, { from: '2026-12-01', to: '2026-12-31' }), await store.listMarks(tx, [ids.runId])]).toMatchObject(['3', [{ usd: '3' }], [{ personId: PERSON, isGood: true }]])
      expect(await store.listOwnMarks(tx, PERSON, [ids.runId])).toEqual(new Map([[ids.runId, 'good']]))
      expect([await store.listQualityDays(tx, { from: '2026-12-01', to: '2026-12-31' }), await store.listJudgesOfDays(tx, JUDGED, { from: '2026-12-01', to: '2026-12-31' }), await store.listJudgedRuns(tx, { runId: ids.runId })]).toMatchObject([[{ judged: 1, waits: 1 }], [{ sum: 5 }], [{ state: 'waits', scores: [{ result: 5 }] }]])
      expect(await store.listVersionsOfDays(tx, JUDGED, { from: '2026-12-01', to: '2026-12-31' })).toMatchObject([{ judged: 1, critical: 0, sum: 5 }])
      expect(await store.listFoundByJudges(tx, { from: new Date(0), to: new Date('2100-01-01') })).toMatchObject([{ ...JUDGED, judge: 'judge:polite', severity: 'high', findings: 1 }, { ...JUDGED, judge: 'judge:polite', severity: 'low', findings: 1 }])
      expect([await store.putScore(tx, JUDGED_RUN(ids), SCORE, JUDGING), await store.putScore(tx, JUDGED_CALL(ids), SCORE, JUDGING), await store.takeWorkToJudge(tx, JUDGED, JUDGING)]).toMatchObject([true, true, null])
      const december = { from: '2026-12-01', to: '2026-12-31' }
      expect([await store.getRound(tx, JUDGING_ROUND), await store.listRounds(tx, { search: 'ROUND', maker: PERSON }), await store.listOpenRounds(tx, { at, limit: '1' }), await store.roundMoneySpent(tx, JUDGING.today)]).toMatchObject([{ name: 'Round of sales', waits: 1, judged: 0 }, [{ id: ENDED_ROUND }, { id: JUDGING_ROUND }], [{ id: JUDGING_ROUND }], '3'])
      expect([await store.getRecheck(tx, RECHECK), await store.listRechecks(tx), await store.listRecheckRuns(tx, RECHECK, { at }), await store.listRechecksOfRun(tx, ids.runId, at), await store.holdRecheckRuns(tx, RECHECK, [ids.runId])]).toMatchObject([{ name: 'Letters of sales', runs: 1 }, [{ id: RECHECK }], [{ run: ids.runId }], [{ name: 'Letters of sales' }], [{ run: ids.runId, outcome: null }]])
      expect([await store.holdRoundMoney(tx, ROUND_WORK(ids), { ...JUDGING, most: '1', limit: '5' }), await store.holdRoundMoney(tx, ROUND_WORK(ids), { ...JUDGING, most: '1', limit: '6' })]).toEqual([false, true])
      expect([await store.listRoundWorks(tx, ENDED_ROUND, { low: true }), await store.inBothRounds(tx, JUDGING_ROUND, ENDED_ROUND), await store.listKnownCosts(tx, [JUDGED], { from: new Date(0), most: 10 })]).toMatchObject([[{ runId: ids.runId, score: 2, scores: [{ result: 2 }] }], { works: 0 }, [{ judge: 'judge:refunds/polite', times: 2 }]])
      expect([await store.listSaidBeside(tx, ids.runId), await store.sampleOfAgents(tx, [JUDGED], december)]).toMatchObject([[{ about: 'call', result: 1 }, { about: 'call', result: 2 }, { round: ENDED_ROUND, result: 2 }], { judged: 1, sum: 5, judges: [{ judge: 'judge:polite', judged: 1 }] }])
      expect([await store.listJudgedAgents(tx, { package: JUDGED.package, runId: ids.runId, since: new Date('2026-12-04') }), await store.listJudgedAgents(tx, { package: JUDGED.package, runId: ids.goneId, since: new Date('2026-12-05') })]).toEqual([[{ judge: 'polite', agent: JUDGED.agent }], []])
      expect([await store.listKindDays(tx, december), await store.listJudgesOfTools(tx, JUDGED, december), await store.listReasons(tx, JUDGED, { ...december, kind: 'call' }), await store.listJudgingCostsOfKinds(tx, december)]).toMatchObject([[{ runs: 4, waits: 1 }], [{ low: 1 }], [{ result: 2, times: 1 }], [{ kind: 'call', usd: '2' }]])
      expect(await store.listJudgedPieces(tx, { runId: ids.runId })).toMatchObject([{ kind: 'call' }, { kind: 'call' }])
      expect([await store.hasBudgetExtra(tx, BUDGET_EXTRA.id), await store.listBudgetExtras(tx, [BUDGET_ASKED.window], at), await store.listBudgetMarks(tx, [BUDGET_ASKED.window])]).toMatchObject([true, [BUDGET_EXTRA], [BUDGET_MARK]])
      expect([(await store.getWorkbench(tx, ids.runId, WORKBENCH.step))?.title, await store.listOpenWorkbenches(tx), await store.allowedInRun(tx, ids.runId), await store.listParts(tx, { runId: ids.runId, step: WORKBENCH.step })])
        .toEqual(['Repair the files', [{ runId: ids.runId, step: 'repair' }], [{ from: 'npm', name: 'shop' }], [{ ...PART, number: 1 }]])
      const lists = [store.listWorkbenches(tx, ids.runId), store.listConnections(tx), store.listObservations(tx, ids.runId), store.readForOthers(tx, [ids.runId], null).then((found) => found.get(ids.runId)!), store.listEntryStates(tx, 'refunds'), store.listSourceLooks(tx), store.listEntryFacts(tx, ERP, [INVOICE]), store.listFindings(tx), store.listApprovedPages(tx), store.listSourceAnswers(tx), store.listReleasesInUse(tx), store.listNewestReleases(tx), store.listOpenStops(tx), store.listAreaPeople(tx), store.listAccessKeys(tx).then((keys) => keys.filter(({ role }) => role !== 'worker')), store.rolesOf(tx, PERSON), store.listIdentities(tx), store.listAccounts(tx, 'refunds'), store.namesOfAccount(tx, 'desk-of-agent'), store.listPersonAccess(tx, PERSON), store.listAccessQuestions(tx, ACCESS), store.listRecoveries(tx), store.listWaitingActions(tx), store.listNewestSettings(tx), store.listSettingChanges(tx, {}), store.listSettingProposals(tx), store.takeSealedSettings(tx, { ...OLD_KEY, after: 0 })]
      expect((await Promise.all(lists)).map((list) => list.length)).toEqual(lists.map(() => 1))
      expect([await store.listRunsOfList(tx, 1), await store.listLostRuns(tx), await store.listRunEvents(tx, ids.runId)].map((list) => list.length)).toEqual([2, 1, 5])
      expect((await store.readingsOf(tx, [{ id: FILE.given, caseId: ids.caseId }])).size).toBe(1)
      expect(await store.listAreaEvents(tx)).toHaveLength(4)
      expect([await store.countWorkOfParts(tx, ALL_WORK, at), await store.countOpenRunsOf(tx, [store.sha256('refunds 1.0.0')])]).toEqual([{ ...Object.fromEntries(ALL_WORK.map((what) => [what, 1])), sources: 2 } as never, 2])
      expect([await store.listTakenByNobody(tx), await store.addressesOfLeft(tx, ['lee@example.com', 'sam@example.com']), await store.listFindingsTold(tx), await store.listNoticeReaders(tx, ['approval'])])
        .toEqual([new Set([ALERT.id]), new Set(['lee@example.com']), [{ owner: FINDING.owner, messageId: 'there' }], new Map([['approval', [PERSON, GONE]]])])
      expect(await store.listUnsentEvents(tx, 'record')).toHaveLength(9)
      expect(await store.listEventCounts(tx)).toEqual([COUNT])
      expect([await store.listAskedRuns(tx, ids.runId, 'read/credit-check.expert/1'), await store.askedFor(tx, OF_OTHERS), await store.getOthersOfRun(tx, OF_OTHERS), await store.getRunsAbove(tx, OF_OTHERS), await store.packagesOfRuns(tx, [OF_OTHERS])]).toMatchObject([
        [{ runId: OF_OTHERS }], 'read/credit-check.expert/1', { uses: [{ package: 'credit-check' }], calledBy: { package: 'refunds', agent: 'reader' } }, { callers: ['credit-check', 'refunds'] }, new Map([[OF_OTHERS, 'credit-check']]),
      ])
      expect([await store.listRunReleases(tx, ids.runId), await store.listPackagesUsing(tx, ids.releaseId), await store.listReleasesToUse(tx, ['refunds']), await store.listPackageUses(tx, { of: ids.releaseId })].map((list) => list.length)).toEqual([1, 1, 1, 1])
      expect([await store.findSeriesOf(tx, REPEAT), (await store.holdSeries(tx, ids.runId))?.state, await store.listSeriesToMove(tx, at, 10), (await store.listSeries(tx, { open: { triggerId: 'daily' } })).map(({ id, tries }) => [id, tries.map(({ runId }) => runId)])]).toEqual([
        ids.runId, 'waits', { ended: [], due: [ids.runId] }, [[ids.runId, [ids.runId, REPEAT]]],
      ])
      expect([(await store.listTriesToTell(tx, new Date('2000-01-01'))).map(({ run, of }) => [run, of]), (await store.getRunFailure(tx, ids.runId))?.places.length]).toEqual([[[ids.runId, 1]], 1])
      expect([await store.listRepeatsOf(tx, ids.runId), await store.listSameWork(tx, ids.runId), await store.listSameWork(tx, REPEAT), await store.listBelow(tx, [REPEAT]), await store.repeatsOfRuns(tx, [ids.runId])]).toEqual([
        [REPEAT], [ids.runId, REPEAT], [REPEAT, ids.runId], [REPEAT, ids.runId, OF_OTHERS], new Map([[ids.runId, REPEAT]]),
      ])
      expect([(await store.listStarters(tx, REPEAT)).map(({ runId }) => runId), await store.startOfRun(tx, ids.runId), (await store.listRestsOfSteps(tx, ids.runId)).rests.size]).toEqual([[REPEAT, ids.runId], { triggerId: 'form', forPerson: null, accessKey: 'key-of-sales', content: null, happenedAt: null, letterBefore: null }, 0])
      expect([(await store.listEventAddresses(tx)).map(({ id }) => id), (await store.holdEventAddresses(tx, 'all')).map(({ id }) => id), (await store.listEventSecrets(tx, 'form', at)).length, (await store.listEventSecretTimes(tx, at)).length, await store.nextEventSecret(tx, 'form')]).toEqual([['form'], ['form'], 1, 1, 2])
      expect([(await store.takeEventSecrets(tx, { keys: ['k'], limit: 10, after: null })).length, (await store.takeEventMessageKeys(tx, { keys: ['k'], limit: 10, after: '' })).length, (await store.getEventMessage(tx, 'message-of-sales'))?.size]).toEqual([1, 1, 1])
      expect((await store.pageEventMessages(tx, null, 10)).map(({ id, address, arrival }) => [id, address, arrival])).toEqual([['message-of-sales', 'form', 'arrival-of-sales']])
      expect([(await store.listEventArrivals(tx, 'form', {})).map(({ times, run }) => [times, run?.workflow]), (await store.getEventArrival(tx, 'form', 'arrival-of-sales'))?.eventId, (await store.countEventArrivals(tx, ['form'], new Date('2000-01-01'))).get('form')?.came]).toEqual([[[1, 'refund']], 'e-1', 1])
      expect((await store.listRunsByCase(tx, { caseId: ids.caseId })).map(({ runId }) => runId)).toEqual([ids.runId, OF_OTHERS, REPEAT])
      expect([await store.countRuns(tx), new Set((await store.listHeldValues(tx, ids.runId)).map((one) => one.in)), (await store.listHeldEvents(tx)).length, (await store.listHeldNotes(tx)).length]).toEqual([10, new Set(['action', 'answer', 'approval', 'document', 'file', 'question', 'read', 'run', 'step', 'tag', 'wait']), 1, 1])
      expect([await store.hasAlertWork(tx), (await store.listAlertTimesNow(tx)).map(({ id }) => id).toSorted(), await store.wasAlertOver(tx, { ...ALERT, alert: 'over-there' }, new Date('2020-01-01'))]).toEqual([true, [ALERT.id, 'near-there'], true])
      expect([(await store.listToldAlerts(tx, { id: ALERT.id })).map(({ takenBy, messages }) => [takenBy, messages.length]), [...(await store.listLastAlerts(tx)).keys()].toSorted(), (await store.listAlertMessages(tx, [ALERT.id])).length]).toEqual([
        [[GONE, 1]], [ALERT.alert, 'over-there'], 1])
      expect([(await store.listRunQuestions(tx, ASKED_RUNS)).map(({ id, ciphertext }) => [id, ciphertext]), await store.questionCostOf(tx, ASKED_RUNS.day), await store.translationCostOf(tx, ASKED_RUNS.day), (await store.groupsOfRuns(tx, {}, 'workflow')).length > 0, (await store.topRuns(tx, {}, 'dearest', 10)).length > 0]).toEqual([
        [[ASKED_RUNS.id, SEALED.ciphertext]], { usd: '1', calls: 1 }, { usd: '1', calls: 1 }, true, true])
      expect([(await store.readTimesOfRun(tx, ids.runId))?.events.map(({ type }) => type), (await store.timesOfModels(tx, { days: 90, now: at })).map(({ model, calls }) => [model, calls])]).toEqual([['model.called'], [['big', 1], ['big', 1]]])
      expect([await store.nextAlertSecret(tx, ALERT_SECRET.alert, ALERT_SECRET.way), (await store.getAlertSecrets(tx, ALERT_SECRET.alert, ALERT_SECRET.way, at)).length, await store.listAlertSecrets(tx, at)]).toMatchObject([2, 1, [{ ...ALERT_SECRET, changedBy: PERSON }]])
      expect([(await store.sumCostSince(tx, { package: 'refunds', agent: 'refund-agent' }, '2026-12-04')), (await store.listWaitingApprovals(tx)).length, (await store.listLateSchedules(tx, new Date('2100-01-01'))).map(({ id }) => id)]).toEqual(['3', 1, ['daily']])
      const talk = { id: TALK.id, personId: PERSON, turns: 2 }
      expect([await store.listChatAgents(tx), await store.listConversations(tx, { personId: PERSON }), [await store.getConversation(tx, TALK.id)], [await store.holdConversation(tx, TALK.id)]]).toMatchObject([[{ agent: 'refund-agent', releaseId: ids.releaseId }], [{ ...talk, isAtWork: true }], [talk], [talk]])
      expect(await store.talkersOfRuns(tx, [ids.runId])).toEqual(new Map([[ids.runId, PERSON]]))
      expect([await store.findConversationOfRun(tx, ids.runId), await store.findBegun(tx, PERSON, ['begun']), await store.findBegun(tx, 'p', ['begun'])]).toEqual([{ id: TALK.id, personId: PERSON, state: 'open', channel: 'slack' }, TALK.id, null])
      expect([(await store.listTurns(tx, TALK.id, {})).map(({ number }) => number), (await store.getTurn(tx, TALK.id, { number: 1 }))?.runId, await store.listOpenRunsOfCase(tx, ids.caseId)]).toEqual([[1, 2], ids.runId, [{ runId: ids.runId, parentRunId: null }]])
      expect([(await store.listSummaries(tx, TALK.id)).length, (await store.listSummariesOfRun(tx, ids.runId)).length, (await store.listSheets(tx, TALK.id)).length, (await store.getSheet(tx, TALK.id, 1))?.version, (await store.listSheetsOfRun(tx, ids.runId)).length, (await store.newestSummary(tx, TALK.id, false))?.number, await store.countTurns(tx, TALK.id), await store.isNothingLeft(tx, TALK.id), await store.listConversationsWithOldTurns(tx, new Date('2030-01-01')), await store.listKeptObservations(tx, ['seen'])]).toEqual([1, 1, 1, 1, 1, 1, { count: 2, first: 1 }, false, [TALK.id], ['seen']])
      expect([await store.getCaseTest(tx, CASE_TEST), (await store.listCaseTests(tx, {})).length, (await store.listCaseTests(tx, { isAlone: true })).length, await store.countCaseTests(tx)]).toMatchObject([{ madeBy: PERSON }, 6, 3, { draft: 1, asked: 1, agreed: 1, sent: 0 }])
      expect([(await store.listStartLists(tx)).map(({ state, counts }) => [state, counts.not_begun]).sort(), (await store.getStartList(tx, START_LISTS.held))?.why, (await store.listStartLines(tx, START_LISTS.going, {})).map(({ line, run }) => [line, run]), (await store.startListsOfRun(tx, ids.runId)).length])
        .toEqual([[['going', 1], ['held', 1]], 'person', [[2, null], [3, ids.runId]], 2])
      expect([(await store.lookAtStartList(tx, START_LISTS.going, { most: 5, inARow: 10, since: new Date(0) })).next, await store.listOldStartLists(tx, new Date('2100-01-01')), (await store.takeStartListKeys(tx, { keys: ['k'], after: null, limit: 10 })).length]).toEqual([[{ line: 2, input: new Uint8Array([1]) }], [], 2])
      expect([(await store.pageStartLineTexts(tx, null, 10)).map(({ list, line, name }) => [list, line, name]), (await store.getStartLineText(tx, { list: START_LISTS.going, line: 2 }))?.input, await store.emptyStartLine(tx, { list: START_LISTS.held, line: 2 })])
        .toEqual([[[START_LISTS.going, 2, 'Theirs'], [START_LISTS.held, 2, 'Theirs']], new Uint8Array([1]), true])
      expect([(await store.takeStartList(tx, { program: 'p', at: LATER, until: LATER }))?.id, await store.endStartLine(tx, START_LISTS.going, 2, { state: 'refused', reason: 'input_wrong', at }), await store.endStartList(tx, START_LISTS.held, { why: 'stopped', by: PERSON, at })]).toEqual([START_LISTS.going, true, 0])
      expect([(await store.listCaseSets(tx)).map(({ state }) => state).sort(), (await store.getCaseSet(tx, SETS.draft.set))?.counts.made, (await store.listCaseSetRuns(tx, SETS.asked.set)).map(({ test }) => test), await store.listLooked(tx, SETS.asked.set)]).toEqual([['agreed', 'asked', 'draft', 'making'], 1, [SETS.asked.test], [{ person: PERSON, test: SETS.asked.test }]])
      expect([(await store.listWrongGroups(tx, WRONG, 10)).map(({ id, cases }) => [id, cases]), (await store.listWrongWaiting(tx, WRONG, { but: [], limit: 10 })).map(({ id }) => id), (await store.countWrong(tx, WRONG)).waiting, (await store.listGroupNames(tx, 'refunds', 10)).length]).toEqual([[[WRONG_GROUP, 1]], [WRONG_WAITS], 1, 2])
      const ofRun = [store.listApprovalsOfRun(tx, ids.runId), store.listDecisionsOfRun(tx, ids.runId), store.listQuestionsOfRun(tx, ids.runId), store.listKeptChangesOfRun(tx, ids.runId)]
      expect((await Promise.all(ofRun)).map((list) => list.length > 0)).toEqual([true, true, true, true])
      expect((await store.statesOfActs(tx, [ids.attemptId, 'approval', 'x'])).map(({ state }) => state).sort()).toEqual(['open', 'sent'])
      // the first one waits for a person, so it holds up nothing; the second one has not begun
      expect([await store.listTurnTools(tx, [ids.runId]), await store.listTurnApprovals(tx, [ids.runId])].map((list) => list.length)).toEqual([2, 3])
      expect([(await store.listTurnQuestions(tx, [ids.runId])).map(({ id }) => id), (await store.listVotes(tx, ['given'])).map(({ approvalId, person }) => [approvalId, person]), await store.findTurnTool(tx, TALK.id, ids.attemptId)]).toMatchObject([['question'], [['given', PERSON]], { id: ids.attemptId, runId: ids.runId, tool: { kind: 'action' } }])
      expect([(await store.listHiddenValues(tx, 'case-of-sales')).length, (await store.listFilesOfCase(tx, ids.caseId)).length]).toEqual([1, 1])
      expect(await store.readAreaStanding(tx, new Date(at.getTime() + 60_000))).toEqual({
        runs: { running: 2 }, approvals: { waiting: 1, oldest: 60 }, questions: { waiting: 1, oldest: 60 }, unknownActions: { open: 0, oldest: null }, troubles: { 'mail.not_reached': 1, 'model.gone': 1 }, scheduleLate: 60, sinceWatch: 60,
      })
      expect(await store.findReleasesOf(tx, [store.sha256('refunds 1.0.0'), store.sha256('refunds 2.0.0'), 'x'])).toHaveLength(2)
      expect(await store.countOpenWork(tx)).toEqual({ runs: 2, waiting: 0, onTheirWay: 1, unknown: 0 })
      const ofChannels = [store.listChannels(tx), store.listLinksOfGone(tx), store.listWhoIsWho(tx, { kinds: ['teams'], personId: GONE }), store.takeChannelTexts(tx, { ...OLD_KEY, after: { what: 'channel_message', id: '' } })]
      expect((await Promise.all(ofChannels)).map((list) => list.length)).toEqual([1, 1, 1, 2])
      expect([(await store.getCard(tx, CARD.id))?.personId, await store.countCardsSince(tx, 'sam-there', new Date(0)), await store.listInChat(tx, GONE, ['approval']), (await store.takeCard(tx, new Date('2030-01-01'), new Date('2030-01-02')))?.id]).toEqual([GONE, 1, new Set(['approval']), CARD.id])
      expect([(await store.listChannelSecrets(tx)).length, (await store.takeChannelSecrets(tx, { ...OLD_KEY, after: null })).length, (await store.getChannelSecret(tx, 'teams', 'secret'))?.keyId, (await store.getAsked(tx, 'asked-event'))?.turn, (await store.listAskedOf(tx, THERE)).length, (await store.getChannelMessage(tx, 'answer'))?.isOver]).toEqual([1, 1, 'k1', '1', 1, false])
      expect([(await store.getChannelOffer(tx, { tokenHash: 'offer of sales' }, at))?.id, (await store.getChannelTalk(tx, THERE))?.conversation, (await store.findHeldEvent(tx, THERE))?.id]).toEqual(['offer', TALK.id, 'held-event'])
      expect(await store.hasGoneOnFrom(tx, 'try-of-sales', 'try-before-of-sales')).toBe(true)
      expect([(await store.getLegalHold(tx, { kind: 'memory', target: 'memory-of-sales' }))?.id, await store.listHeldMemory(tx, 'memory-of-sales')]).toEqual(['hold-of-sales', [1]])
      expect((await store.listOpenMemoryDeletions(tx)).map(({ id }) => id)).toEqual(['deletion-of-sales'])
      expect((await store.listMemoriesAbout(tx, [{ field: 'customer', subject: 'c-1', anyCase: true }])).length).toBe(1)
      expect(await store.getMemoryService(tx)).toMatchObject({ id: SERVICE, kind: 'mem0', setting: 1, space: 'space-of-sales', state: 'used', entries: 1, awaySince: null })
      expect([await store.outsideOfMemory(tx, SERVICE, CARRIED.memory), await store.knownMemoryOutside(tx, SERVICE), await store.memoryByOutside(tx, SERVICE, ['there-of-sales'], { now: at })]).toEqual([[{ number: 1, state: 'there', there: 'there-of-sales', version: 1, seenAt: at }], 'there-of-sales', [{ ...CARRIED, there: 'there-of-sales' }]])
      expect([await store.livingOutside(tx, SERVICE, [CARRIED]), await store.aboutOfMemory(tx, CARRIED.memory), await store.countLeftOutside(tx, SERVICE)]).toEqual([[CARRIED], 'customer:C-1', 1])
      expect([await store.findTalkOutside(tx, TALK.id), await store.countTalksOutside(tx, SERVICE), await store.hasTalksOutside(tx, SERVICE), await store.lostTalksOutside(tx, SERVICE, [{ conversation: TALK.id, part: 1 }])]).toMatchObject([{ ...COPY, service: SERVICE, state: 'waits' }, { there: 0, waits: 1, goes: 0 }, true, { lost: [], isLater: false }])
      expect([[...(await store.listHeardNames(tx, TALK.id))], (await store.listHeard(tx, TALK.id)).length, (await store.getTalkToCarry(tx, TALK.id, { said: [], answers: [] }))?.agent]).toEqual([['heard-of-sales'], 1, 'refund-agent'])
      const ofSales = { ...EVERY_AGENT, memories: ['memory-of-sales'] }
      expect([(await store.getMemoryProposal(tx, PROPOSAL.id))?.text, (await store.listMemoryProposals(tx, ofSales, { now: at, limit: 10 })).length, await store.countMemoryProposals(tx, ofSales, at), await store.listProposingAgents(tx, at), [...(await store.memoryProposalsOf(tx, ids.runId, ['propose/1'])).values()], (await store.readMemoryProposals(tx, 'memory-of-sales', at)).waiting.length])
        .toEqual([PROPOSAL.text, 1, 1, [{ package: 'refunds', agent: 'reader' }], [PROPOSAL.id], 1])
      const ofProgram = ASKED_BY_PROGRAM.memory
      expect([(await store.readSent(tx, [SENT.digest])).get(SENT.digest)?.entry?.number, (await store.readVersions(tx, [{ memory: ofProgram, number: 1, version: 1 }])).length, await store.sentAs(tx, { memory: ofProgram, number: 1 }), [...(await store.sentKeys(tx, [{ memory: ofProgram, number: 1 }, { memory: ofProgram, number: 2 }]))], (await store.findProgramMemories(tx, [CUSTOMER])).map(({ id }) => id)])
        .toEqual([1, 1, { digest: SENT.digest, source: 'CRM', key: 'crm-1' }, [[`${ofProgram} 1`, 'crm-1']], [ofProgram]])
      expect([(await store.sameHiddenOwner(tx, { id: ofProgram, field: '@customer', subject: 'C-1' })).length, (await store.readProgramProposals(tx, [ASKED_BY_PROGRAM.digest], at)).length, (await store.listMemoryEntriesFor(tx, { from: 'programs', limit: 10 }, at)).map(({ key }) => key), await store.listMemorySources(tx)])
        .toEqual([1, 1, ['crm-1'], ['CRM']])
      expect((await store.countMemoryKinds(tx, { from: 'programs' }, at)).reduce((sum, { entries }) => sum + entries, 0)).toBe(1)
      expect([(await store.getObjection(tx, PERSON))?.at, await store.objectedAmong(tx, [CUSTOMER])]).toEqual([at, new Set([0])])
      expect([await store.countMemoryCalls(tx, [new Date(0)]), (await store.listMemoryCalls(tx, {}, { since: new Date(0), after: null, limit: 10 })).map(({ runId, entries }) => [runId, entries]), (await store.readEntriesOfCalls(tx, [[READ.memory, READ.number, 1]], at)).length])
        .toEqual([[{ after: 1, package: null, agent: null, did: 'read', calls: 1, entries: 1 }, { after: null, package: 'refunds', agent: 'reader', did: 'read', calls: 1, entries: 1 }], [[ids.runId, [[READ.memory, READ.number, 1]]]], 1])
      expect([(await store.getMemoryLook(tx))?.step, await store.countPairsToAsk(tx, at), (await store.listPairsToAsk(tx, { look: 5, most: 10, now: at })).map(({ id }) => id), (await store.listMemoriesOfAll(tx, ['customer'])).length > 1, (await store.readEntriesToCompare(tx, [READ.memory], 'm', at)).map(({ isCompared, vector }) => [isCompared, vector !== null])])
        .toEqual(['compare', 1, [FOUND_PAIR], true, [[true, true], [false, false], [false, false]]])
      expect([(await store.countMemoryFindings(tx, { now: at })).old > 0, (await store.listMemoryFindings(tx, { what: 'old', limit: 10, now: at })).some(({ id }) => id === FOUND_OLD), (await store.getMemoryFinding(tx, FOUND_OLD, { now: at }))?.one, (await store.listMemoriesToCompare(tx, { after: null, most: 10, now: at })).some(({ id }) => id === READ.memory)])
        .toEqual([true, true, { ...UNREAD, version: 1 }, true])
      expect([await store.holdMemoryLook(tx, NIGHT, LOOKING, new Date('2030-01-01')), await store.holdLookMoney(tx, NIGHT, LOOKING, '0.01', 1)]).toEqual([true, true])
      expect([(await store.getKindJob(tx))?.entries, await store.holdKindJob(tx, SORTING, SORTER, new Date('2030-01-01')), await store.holdKindMoney(tx, SORTING, SORTER, '0.01'), (await store.countWithoutKind(tx, at)) > 2, (await store.listWithoutKind(tx, { most: 100, now: at })).some(({ memory, number }) => memory === READ.memory && number === READ.number)])
        .toEqual([3, true, true, true, true])
      const read = { ...EVERY_AGENT, model: 'm', most: 10, now: at }
      expect([(await store.vectorsOfMemory(tx, READ.memory, 'm')).length, (await store.countMemoryRead(tx, 'm', EVERY_AGENT, at)).read, (await store.readMemoryVectors(tx, { ...read, after: null })).length]).toEqual([1, 1, 1])
      expect([(await store.memoryWithWords(tx, { ...read, asked: ["'paper'"] })).map(({ number }) => number), (await store.readMemoryEntries(tx, [READ, UNREAD], at)).length]).toEqual([[1, 2], 2])
      if (HAS_VECTOR) for (const entries of [10, 100_000]) expect((await store.nearestMemory(tx, { ...read, vector: VECTOR, entries })).map(({ number }) => number)).toEqual([1])
      expect((await store.takeMemoryWithoutVector(tx, 'm', { most: 10, now: at, until: new Date('2030-01-01') })).map(({ number }) => number)).toEqual([2])
      expect(await store.takeMemoryWithoutVector(tx, 'm', { most: 10, now: at, until: at })).toEqual([])
      await store.letGoMemory(tx, [WITHOUT_VECTOR])
      expect((await store.takeMemoryWithoutVector(tx, 'm', { most: 10, now: at, until: at })).length).toBe(1)
      expect((await store.takeMemoryWithoutWords(tx, 10)).filter(({ memory }) => memory === READ.memory).map(({ number }) => number)).toEqual([3])
      const outside = [store.listOutside(tx, 'question', 'question'), store.listOutsideDue(tx, at), store.listOutsideMails(tx, ['jonas']), store.listOutsideDomains(tx), store.takeOutsideLinks(tx, { ...OLD_KEY, after: '' })]
      expect((await Promise.all(outside)).map((list) => list.length)).toEqual([1, 1, 1, 1, 1])
      expect([await store.packageBehind(tx, ids.runId), await store.isOfArea(tx, 'SAM@example.com', []), await store.isOfArea(tx, 'lee@example.com', []), await store.isOfArea(tx, 'lee@example.com', [GONE])]).toEqual(['refunds', true, false, true])
      expect([(await store.getOutsideDomain(tx, 'partner.test'))?.packages, (await store.getOutsideRules(tx))?.kinds]).toEqual([['refunds'], ['amount']])
      expect([(await store.getMailDesignChoice(tx))?.design, (await store.listMailFronts(tx)).map(({ address }) => address), await store.isMailFront(tx, IN_FRONT)]).toEqual(['suppliers', [IN_FRONT], true])
      const ofPrograms = [store.listWebhooks(tx, at), store.listWebhooksThatHear(tx), store.listWebhookSecrets(tx, HOOK.id, at), store.takeWebhookSecrets(tx, { ...OLD_KEY, after: null }), store.listRunWebhooks(tx, [ids.runId]), store.listWebhookCalls(tx, { runId: ids.runId })]
      expect((await Promise.all(ofPrograms)).map((list) => list.length)).toEqual([2, 1, 1, 2, 1, 2])
      expect([(await store.listRunNews(tx, { after: 0, limit: 10, filter: { withTries: true } })).news.length, (await store.listRunsWithNews(tx, 0, 10)).runs, (await store.listRunsOfNews(tx, [ids.runId])).length, (await store.getNewsState(tx))?.last]).toEqual([1, [ids.runId], 1, 1])
      expect(await store.numberNews(tx, 10)).toEqual([{ runId: ids.runId, number: 2, type: 'run.finished', at, digest: 'b', result: 'done' }])
      // nothing leaves while the area waits for its operators
      expect(await store.takeWebhookCalls(tx, { now: at, until: new Date('2030-01-02'), atOnce: 10, limit: 10 })).toEqual([])
      expect(await store.takeOutsideMail(tx, at, new Date('2030-01-02'))).toBeNull()
      await sqlOf(tx)`update recoveries set opened_at = ${at}, opened_by = 'p', look_until = ${at}`
      // as long as it waits, no list is over because nobody said a word
      expect(await store.listOldStartLists(tx, new Date('2100-01-01'))).toEqual([START_LISTS.going])
      expect((await store.takeWebhookCalls(tx, { now: at, until: new Date('2030-01-02'), atOnce: 10, limit: 10 })).map(({ id, address }) => [id, address])).toEqual([[WAITING_CALL.id, HOOK.address]])
      expect(await store.takeOutsideMail(tx, at, new Date('2030-01-02'))).toMatchObject({ id: OUTSIDE_MAIL, tries: 1 })
      expect(await store.hurryOutsideMails(tx, at, at)).toBe(1)
      await store.noteOutsideWord(tx, { id: 'jonas', runId: ids.runId }, { said: 'no', answer: { inline: 'theirs' } })
      expect(await store.listOutsideWords(tx, 'question', 'question', ids.runId)).toMatchObject([{ id: 'jonas', said: 'no', answer: { inline: 'theirs' } }])
      expect(await Promise.all((['files', 'releases', 'runs'] as const).map(async (of) => (await store.listNamedObjects(tx, { of, after: '' }, 20)).named.length))).toEqual([10, 2, 2])
      expect(await store.countKeyUses(tx)).toEqual([{ keyId: 'k', use: 'class_print', count: 1 }, { keyId: 'k', use: 'event_message', count: 1 }, { keyId: 'k', use: 'secret', count: 1 }, { keyId: 'k', use: 'start_list', count: 1 }, { keyId: 'k1', use: 'account', count: 3 }, { keyId: 'k1', use: 'channel_text', count: 5 }, { keyId: 'k1', use: 'connection_check', count: 1 }, { keyId: 'k1', use: 'document_record', count: 3 }, { keyId: 'k1', use: 'file', count: 11 }, { keyId: 'k1', use: 'guard_map', count: 1 }, { keyId: 'k1', use: 'hidden_value', count: 1 }, { keyId: 'k1', use: 'outside_link', count: 1 }, { keyId: 'k1', use: 'person_request', count: 3 }, { keyId: 'k1', use: 'run_file', count: 1 }, { keyId: 'k1', use: 'run_question', count: 1 }, { keyId: 'k1', use: 'secret', count: 9 }, { keyId: 'k1', use: 'setting', count: 1 }, { keyId: 'k1', use: 'source_marker', count: 3 }, { keyId: 'k1', use: 'worker_call', count: 5 }])
      expect(await store.readStudioArea(tx)).toEqual({ open: 2, active: [{ package: 'refunds', version: '1.0.0', digest: expect.any(String) }], troubles: { 'mail.not_reached': 1, 'model.gone': 1 } })
      expect(await store.countCallsAtWork(tx, ids.runId)).toEqual({ calls: 1, unsaid: 1 })
      // nobody but a person can look at this server, so its age says nothing
      await store.putConnection(tx, { name: 'service-desk', kind: 'mcp', settings: { sign_in: { person: { client_id: 'x' } } }, secret: 'desk-key', by: 'p', at })
      expect((await store.readAreaStanding(tx, at)).sinceWatch).toBeNull()
      expect((await store.getHiddenValues(tx, 'case-of-sales', [{ kind: 'card', number: 1 }])).map((x) => x.tag)).toEqual(['ccccc'])
      expect((await store.listTriggers(tx)).map((x) => x.id)).toEqual(['daily', 'form', 'tasks'])
      expect((await store.listLettersLike(tx, ['print'], { since: new Date('2000-01-01'), at })).map(({ beside, way, number }) => [beside, way, number])).toEqual([[['beside'], 'way', 0]])
      expect(await store.listThanks(tx)).toEqual([{ triggerId: 'form', letters: 1, lastAt: at }])
      expect(await store.listAppStarts(tx)).toEqual([{ triggerId: 'tasks', since: at, askedUntil: at, nextAt: at, askedAt: null, eventAt: null, failed: 0, problem: null }])
      const operator = { personId: PERSON, who: ['operator'] }
      expect((await store.listInbox(tx, operator)).map((x) => x.id)).toEqual(['approval', 'question'])
      expect(await store.countInbox(tx, operator)).toBe(2)
      expect((await store.listDue(tx, at)).map((x) => x.id)).toEqual(['approval', 'question'])
      expect(await store.listSignalsDue(tx)).toEqual([{ kind: 'approval', id: 'given' }])
      expect(await store.nextOfInbox(tx)).toEqual({ at, signalDue: true })
      expect((await store.listDecisions(tx, 'given')).map((x) => x.person)).toEqual([PERSON])
      expect((await store.getApproval(tx, 'used'))?.state).toBe('used')
      const [file] = await store.listQuestionFiles(tx, 'question')
      expect(await store.getQuestionFile(tx, file!.id)).toMatchObject({ ...file, runId: ids.runId, caseId: ids.caseId })
      expect([(await store.getFile(tx, FILE.coming))?.state, (await store.getFiles(tx, [FILE.waiting, FILE.ready, FILE.gone])).size, await store.listGoneFiles(tx), (await store.takeFileKeys(tx, { ...OLD_KEY, after: '' })).length]).toEqual(['coming', 2, [FILE.gone, FILE.scan], 10])
      expect([await store.listFilesOfRuns(tx, [ids.runId]), await store.listFilesBehind(tx, ids.runId), await store.listGivenFilesOfCase(tx, ids.caseId)].map((list) => list.map(({ id }) => id))).toEqual([[FILE.given, FILE.older, FILE.made, FILE.letter, FILE.nextLetter], [FILE.given, FILE.older, FILE.made, FILE.letter, FILE.nextLetter], [FILE.given, FILE.made, FILE.nextLetter]])
      expect(await store.findCameFile(tx, { runId: ids.runId, ...CAME })).toBe(FILE.given)
      expect([(await store.listMadeFiles(tx, [ids.runId])).map(({ id }) => id), await store.replacedBy(tx, { id: FILE.made, runId: ids.runId }), await store.countMadeFiles(tx, { runId: ids.runId, step: 'read' })]).toEqual([[FILE.made, FILE.nextLetter], FILE.older, 1])
      const letter = { caseId: ids.caseId, name: 'letter.docx' }
      expect((await store.listDrawn(tx, { runId: ids.runId, ...DRAWN })).map(({ id, drawn }) => [id, drawn?.model])).toEqual([[FILE.nextLetter, 'made-up']])
      expect([(await store.lastWritten(tx, letter))?.id, (await store.listWritten(tx, letter)).map(({ id, version, newer, template }) => [id, version, newer, template])]).toEqual([FILE.nextLetter, [[FILE.letter, 1, FILE.nextLetter, 'claim.docx'], [FILE.nextLetter, 2, null, 'claim.docx']]])
      expect([await store.receiptOfProgram(tx, { runId: ids.runId, requestKey: 'program' }), (await store.placesOfMadeFiles(tx, [{ id: FILE.made, caseId: ids.caseId }])).get(FILE.made)]).toEqual(['kept-1', [{ runId: ids.runId, number: expect.any(Number) }]])
      expect(await store.listEventsOfFamily(tx, ids.runId, ['code.kept'])).toMatchObject({ events: [{ type: 'code.kept', runId: ids.runId, caseId: ids.caseId }], firstRunIds: [ids.runId] })
      expect((await store.listReadPages(tx, FILE.given)).map(({ page, state, content, version }) => [page, state, content, version])).toEqual([[1, 'reading', null, 1], [2, 'read', new Uint8Array([3]), 1]])
      expect((await store.listPagePieces(tx, FILE.given)).map(({ page, state, content, version, costUsd }) => [page, state, content, version, costUsd])).toEqual([[1, 'reading', null, 1, '0'], [2, 'read', new Uint8Array([4]), 2, '0.2']])
      expect(await store.pageMoneyOf(tx, '2026-12-05')).toEqual({ usd: '0.5', pages: 1 })
      expect(await store.listReadingTests(tx, 10)).toMatchObject([{ id: READING_TEST.id, state: 'running', done: 0, costUsd: '0' }])
      expect(await store.listAskedWithFile(tx, { id: FILE.given, runId: ids.runId }, at)).toContainEqual({ role: 'operator', standIn: null, isStandInAsked: false, neverBy: [] })
      expect((await store.listApprovalsWithFile(tx, { id: FILE.given, runId: ids.runId }, ['approver'])).length).toBeGreaterThan(0)
      expect((await store.getPersonAccess(tx, 'service-desk', PERSON))?.sealed).toEqual(SEALED)
      expect(await store.listAreaAccess(tx)).toMatchObject([{ connection: ACCESS.connection, state: 'ready', agreedBy: PERSON }])
      expect((await store.getAreaAccess(tx, ACCESS.connection))?.sealed).toEqual(SEALED)
      expect(await store.listConnectionLooks(tx)).toEqual([LOOK])
      expect(await store.listConnectionUses(tx)).toEqual(new Map([[LOOK.connection, at]]))
      expect(await store.lockAnswersSeen(tx, SEEN, at)).toEqual({ fields: { iban: { came: 3 } }, works: { came: 4 }, told: 'works' })
      expect(await store.listConnectionTests(tx)).toEqual([{ connection: TESTED.connection, of: 'theirs', test: TESTED.test, by: null, at, goodAt: null, refusedSince: at }])
      expect(await store.countConnectionWaits(tx)).toEqual(new Map([[WANTED.connection, 1]]))
      // one is at work on the check of the connection, and the calls above reach it here
      expect([await store.getConnectionCheck(tx, CHECK.connection), await store.isConnectionCheckAtWork(tx, CHECK.connection, at), await store.beginConnectionCheck(tx, CHECK), (await store.takeEncryptedChecks(tx, { ...OLD_KEY, after: null })).length]).toMatchObject([{ ...CHECK, state: 'open', takes: 1 }, true, false, 1])
      expect(await store.saveConnectionCheck(tx, CHECKER, { report: { a: 1 }, question: { number: 1 }, ...SEALED }, at)).toEqual({ isStopAsked: false, answer: null })
      expect([await store.answerConnectionCheck(tx, CHECK.connection, CHECK.id, { question: 1, does: true }), await store.stopConnectionCheck(tx, CHECK.connection, CHECK.id)]).toEqual([true, true])
      expect(await store.holdConnectionCheck(tx, CHECK.connection)).toMatchObject({ isStopAsked: true, report: { a: 1 }, answer: { question: 1, does: true } })
      expect(await store.endConnectionCheck(tx, CHECKER, { state: 'done', why: null, report: { a: 2 }, ...SEALED, isTried: true }, at)).toBe(true)
      expect([await store.listConnectionsTried(tx), await store.cleanUpConnectionCheck(tx, CHECK.connection, CHECK.id)]).toEqual([[{ connection: CHECK.connection, of: 'theirs', at }], true])
      expect(await store.takeConnectionCheck(tx, CHECK.connection, 'another', { now: at, until: new Date('2029-01-01') })).toMatchObject({ state: 'leaving', takes: 1, endedAt: null, triedAt: at })
      expect([await store.getConnectionProof(tx, PROOF), await store.isConnectionProofAtWork(tx, PROOF.name, at), await store.beginConnectionProof(tx, PROOF)]).toMatchObject([{ ...PROOF, state: 'open', takes: 1, made: [] }, true, false])
      expect(await store.saveConnectionProof(tx, PROVER, { report: { a: 1 }, made: ['nexgile_check_1'] }, at)).toEqual({ isStopAsked: false })
      expect([await store.stopConnectionProof(tx, PROOF, PROOF.id), await store.holdConnectionProof(tx, PROOF)]).toMatchObject([true, { isStopAsked: true, report: { a: 1 }, made: ['nexgile_check_1'] }])
      expect(await store.endConnectionProof(tx, PROVER, { state: 'done', why: null, report: { a: 2 }, made: ['nexgile_check_1'], isTried: true }, at)).toBe(true)
      expect([await store.listConnectionProofsTried(tx), await store.cleanUpConnectionProof(tx, PROOF, PROOF.id)]).toEqual([[{ kind: PROOF.kind, name: PROOF.name, of: 'theirs', at }], true])
      expect(await store.takeConnectionProof(tx, PROOF, 'another', { now: at, until: new Date('2029-01-01') })).toMatchObject({ state: 'leaving', takes: 1, endedAt: null, triedAt: at, made: ['nexgile_check_1'] })
      expect(await store.countPersonAccess(tx)).toEqual(new Map([['service-desk', 2]]))
      expect([await store.listAskedRounds(tx, { ...ASKS, runId: ids.runId }), await store.getAskedWork(tx, 'asked-read')]).toEqual([[{ round: 1, asks: ROUND }], { ...ASKS, runId: ids.runId }])
      expect(await store.listAccessQuestionsOfGone(tx)).toEqual([])
      expect(await store.deleteAccessOfGone(tx)).toEqual([{ connection: 'service-desk', personId: GONE }])
      expect((await store.takeNotices(tx, at, at, new Date('2030-01-01')))?.notices).toHaveLength(1)
      expect(await store.listNotReached(tx, 'approval')).toEqual([{ person: GONE, name: 'Lee', because: 'refused' }])
      expect(await store.hurryNotices(tx, at, at)).toBe(1)
      expect((await store.listSecrets(tx)).map((x) => x.name)).toEqual(['desk-key', 'free-key', 'kept:shop-key:0123456789abcdef', 'named:shop-key', 'next:shop-key']) // gitleaks:allow: a test value, not a secret (OPS-05)
      expect(await store.listNamedSecrets(tx)).toEqual(new Map([['shop-key', { name: 'shop-key', usedAt: at, keepHours: 24, looks: { of: '1.1' }, home: '["shop.example.com"]' }]]))
      expect(await store.listKeptKeys(tx, 'shop-key')).toEqual([{ id: '0123456789abcdef', ciphertext: new Uint8Array([3]), keyId: 'k1', by: 'p', at }])
      expect((await store.getSecret(tx, 'named:shop-key'))?.old).toBeNull()
      expect(await store.listWorkers(tx, { since: at, now: at })).toMatchObject([{ name: 'w', functions: [TAX] }])
      expect(await store.listOffered(tx, { ...TAX, connection: 'prices' }, { since: at, now: at })).toMatchObject([TAX])
      expect(await store.workerKeyHolds(tx, WORKER_KEY, at)).toBe(true)
      expect((await store.listWaiting(tx, 'waiting', { connection: 'prices', functions: [TAX], now: at, after: null, limit: 10 })).map(({ id }) => id)).toEqual(['open-call'])
      expect(await store.listWaitingFor(tx)).toMatchObject([{ name: 'computeTax', count: 2 }])
      expect([await store.inputOfCall(tx, 'open-call'), await store.endOfCall(tx, 'ended-call'), await store.runToTell(tx, 'ended-call')]).toMatchObject([SEALED, { state: 'done', output: SEALED }, ids.runId])
      expect(await store.holdCall(tx, TICKET, WORKER_KEY, at)).toMatchObject({ id: 'begun-call', isNew: false })
      expect([await store.keepCallSecrets(tx, { id: 'given-call', ticket: 'ticket' }, SEALED), await store.secretsOfCall(tx, { id: 'given-call', ticket: 'ticket' }), await store.callOfQuestion(tx, ids.runId, 'open-call')]).toEqual([true, SEALED, 'open-call'])
      expect(await store.returnCall(tx, TICKET, WORKER_KEY, 0)).toMatchObject({ kind: 'began' })
      expect(await store.endCall(tx, TICKET, WORKER_KEY, { at, error: NOBODY })).toEqual({ isNew: true })
      expect([await store.takeCallBack(tx, { id: 'given-call', ticket: 'ticket' }), await store.awaitSignal(tx, 'given-call'), await store.inviteRun(tx, 'wanted-call', at)]).toEqual([true, true, true])
      expect(await store.takeUnanswered(tx, new Date('2030-01-01'), at)).toMatchObject([{ name: 'computeTax', runs: 1 }])
      expect(await store.withdrawCall(tx, 'open-call', { at, error: NOBODY, alsoBegun: true })).toBe(true)
      expect(await store.runsForTalksOf(tx, { runIds: [ids.runId], personId: PERSON })).toEqual(new Set())
      await store.answerTurn(tx, { runId: ids.runId, answered: new Uint8Array([2]), tokens: 1, at })
      expect([await store.runsForTalksOf(tx, { runIds: [ids.runId], personId: PERSON }), await store.runsForTalksOf(tx, { runIds: [ids.runId], personId: GONE })]).toEqual([new Set([ids.runId]), new Set()])
    })
  })

  test('the one question for all areas finds what waits in sales, in each list, and nothing where nothing is', async () => {
    // what the rows above do not have, or no more after the tests before: a document that is read again, a run that hears of its documents, a card that is looked at
    await owner`update channel_cards set look_at = ${at} where area_id = 'sales'`
    await owner`update search_documents set reading = -1 where area_id = 'sales' and shelf_id in (select shelf_id from knowledge_bases where area_id = 'sales')`
    await owner`insert into knowledge_from_runs (area_id, run_id, step, case_id, work_id, base_id, package, workflow, documents, made_at, result, ended_at, signal_due) values ('sales', ${ids.runId}, 'keep-it', ${ids.caseId}, ${ids.runId}, 'handbook', 'refunds', 'check', '[]', ${at}, 'gone', ${at}, true)`
    const found: Record<string, string[]> = {}
    for (const list of store.WAITING_LISTS) found[list] = await t.store.asAdministrator((tx) => store.areasWhereWaits(tx, { lists: [list], areas: ['nowhere', 'sales'], now: new Date('2030-01-01') }))
    expect(found).toEqual(Object.fromEntries(store.WAITING_LISTS.map((list) => [list, ['sales']])))
  })

  test('PostgreSQL holds it, not only our conditions: a query without an area finds nothing', async () => {
    const count = async (area: string | null) =>
      owner.begin(async (tx) => {
        await tx`select set_config('role', ${store.PROGRAM_ROLE}, true)`
        if (area !== null) await tx`select set_config('agent_runtime.area_id', ${area}, true)`
        const [row] = await tx`select (select count(*)::int from runs) as runs, (select count(*)::int from areas) as areas`
        return row
      })
    expect(await count(null)).toEqual({ runs: 0, areas: 0 })
    expect(await count('')).toEqual({ runs: 0, areas: 0 })
    expect(await count('finance')).toEqual({ runs: 0, areas: 1 })
    expect(await count('sales')).toEqual({ runs: 10, areas: 1 })
    // writing into another area
    const insert = owner.begin(async (tx) => {
      await tx`select set_config('role', ${store.PROGRAM_ROLE}, true), set_config('agent_runtime.area_id', 'finance', true)`
      await tx`insert into connections (area_id, name, kind, changed_by, changed_at) values ('sales', 'x', 'openapi', 'p', now())`
    })
    await expect(insert).rejects.toThrow('row-level security')
    await insert.catch(() => {})
  })

  test('a program works on when a newer version adds a column to each table: the statements that it has prepared give the same as before', async () => {
    // one connection, so that every statement is prepared where it runs the second time
    const older = await store.openStore({ url: t.ownerUrl, objects: new store.FolderObjects(t.folder), allowOwner: true, connections: 1 })
    class Undo extends Error {}
    const answers = async (): Promise<Record<string, unknown>> => {
      const all: Record<string, unknown> = {}
      for (const area of ['finance', 'sales'])
        for (const [name, { call }] of Object.entries(ATTEMPTS))
          await older
            .inArea(area, async (tx) => {
              all[`${area}: ${name}`] = await call(tx, ids)
              throw new Undo()
            })
            .catch((err: unknown) => {
              if (!(err instanceof Undo)) all[`${area}: ${name}`] = err instanceof Error ? err.message : err
            })
      return all
    }
    const tables = ((await owner`select c.relname as name from pg_class c where c.relkind in ('r', 'p') and not c.relispartition and c.relnamespace = 'public'::regnamespace order by 1`) as Array<{ name: string }>).map(({ name }) => name)
    const change = async (what: (table: string) => string) => {
      for (const table of tables) await owner.unsafe(what(table))
    }
    try {
      const before = await answers()
      await change((table) => `alter table "${table}" add column added_later text not null default 'x'`)
      // the one that is there to see it
      expect(before['sales: hasNewerColumns']).toBe(false)
      expect(await answers()).toEqual({ ...before, 'sales: hasNewerColumns': true })
    } finally {
      await change((table) => `alter table "${table}" drop column if exists added_later`)
      await older.close()
    }
  }, 60_000)

  test('an id of an area is a plain word, so that no area is all of them', async () => {
    for (const area of ['*', '', 'Finance', 'a b', '../x', "x' or '1'='1", 'x'.repeat(64)]) await expect(t.store.inArea(area, (tx) => store.getArea(tx))).rejects.toThrow('id of an area')
    expect(await t.store.inArea('nowhere', (tx) => store.getArea(tx))).toBeNull()
  })
})

describe('no query is made from a text', () => {
  const files = [...new Glob('*.ts').scanSync(FOLDER)].sort()

  test('the store sends only templates, and nobody outside gets the tag', () => {
    expect(files).toContain('runs.ts')
    for (const file of files) {
      const text = readFileSync(join(FOLDER, file), 'utf8')
      // the one text that is sent: the database has written it itself, with the names of its own tables, and the people are a value of it
      const sent = file === 'forget-people.ts' ? text.replace('tx.unsafe(look, [JSON.stringify([...left])])', '') : text
      expect([file, /\.unsafe\(|\.file\(\s*['"`]|\bsql\s*\(\s*['"`]/.test(sent)]).toEqual([file, false])
      // a statement that was prepared with a `*` fails for good when a migration adds a column, in the middle of an upgrade
      expect([file, text.match(/returning\s+(?:\w+\.)?\*|`\s*select\s+(?:[^()`]*?,\s*)?(?:\w+\.)?\*/g)]).toEqual([file, null])
    }
    expect(Object.keys(store)).not.toContain('sqlOf')
    // the rest of the Runtime uses the functions of the store: `internal.ts` has one kind of reader
    const readers = [...new Glob('**/*.ts').scanSync(join(FOLDER, '..'))].map((file) => file.replaceAll('\\', '/')).filter((file) => /['"][^'"]*store\/internal(?:\.ts)?['"]/.test(readFileSync(join(FOLDER, '..', file), 'utf8')))
    expect(readers).toEqual([])
  })

  test('every function takes the transaction of its area first', () => {
    // `own-connections.ts` and `letters.ts` ask for no row: they run before there is an area. `ear.ts` and `bell.ts` only listen, and `vector-indexes.ts`, `build-indexes.ts`, `count-tables.ts` and `letters.ts` belong to the migration. `delete-area.ts`, `hand-over.ts` and `forget-people.ts` have the login of the owner, and the commands `areas` and `recovery` alone call them. `knowledge-rows.ts`, `order.ts`, `titled.ts` and `vectors.ts` have parts of queries and no whole one, and `away.ts` has what `absences.ts` and `admin.ts` share, and `area-events.ts` is what `appendAreaEvent` and `appendAreaEventIn` share
    for (const file of files.filter((name) => !['index.ts', 'open.ts', 'viewer.ts', 'own-connections.ts', 'letters.ts', 'vector-indexes.ts', 'build-indexes.ts', 'count-tables.ts', 'delete-area.ts', 'hand-over.ts', 'forget-people.ts', 'ear.ts', 'bell.ts', 'internal.ts', 'inbox-for.ts', 'errors.ts', 'objects.ts', 'buckets.ts', 'whole-room.ts', 'away.ts', 'values.ts', 'saveable.ts', 'knowledge-rows.ts', 'order.ts', 'titled.ts', 'vectors.ts', 'area-events.ts', 'program-grant.ts'].includes(name))) {
      const text = readFileSync(join(FOLDER, file), 'utf8')
      const heads = [...text.matchAll(/^export (?:async )?function (\w+)(?:<[^(]*>)?\(\s*([^),]*)/gm)]
      expect([file, heads.length > 0]).toEqual([file, true])
      // `readAsSet` makes no query: it opens the transaction of the one area that it is given, twice when the settings were old, and hands it on
      for (const [, name, first] of heads) expect([file, name, first]).toEqual([file, name!, SEES_ALL.includes(file) ? 'tx: AdminTx' : name === 'readAsSet' ? 'store: Pick<Store' : 'tx: AreaTx'])
    }
    for (const file of ['knowledge-rows.ts', 'order.ts', 'titled.ts']) expect([file, readFileSync(join(FOLDER, file), 'utf8').includes('sqlOf')]).toEqual([file, false])
  })

  test('a value stays a value, whatever it holds', async () => {
    const nasty = `x'; drop table runs; -- "$1" \\ ${'$'}{1}`
    const found = await t.store.inArea('sales', async (tx) => {
      await store.takeCase(tx, { package: nasty, workflow: nasty, key: nasty, caseId: 'nasty', runId: nasty, until: at, at })
      return [await store.getCase(tx, 'nasty'), await store.listRuns(tx, { package: nasty })]
    })
    expect(found).toEqual([{ id: 'nasty', package: nasty, workflow: nasty, key: nasty, runId: nasty, isTry: false, keyUntil: at, createdAt: at }, []])
  })
})

/**
 * The functions that may read very many rows of an area, and why it does not matter. Every other one costs the same after 20,000 runs as in a
 * new area: each step of a run, each action and each page calls some of them (#1479).
 */
const READS_MANY: Record<string, string> = {
  readAreaStanding: 'counts what is open, once for each look of the monitoring',
  readStudioArea: 'counts the open runs, once for each message to Studio',
  readWaitingForPeople: 'counts what waits for people, every five minutes for Studio',
  countStoppedRuns: 'counts the open runs that a new stop meets',
  countOpenWork: 'an operator checks what came back from a backup',
  listRunsOfEngine: 'as countOpenWork, page by page',
  startOfOldestRun: 'asks the open runs for the oldest one, once an hour',
  countRuns: 'an administrator looks for the cases of a person, and hears how far it is',
  countKeyUses: 'an administrator asks whether an old key is still needed',
  findCaseWithKey: 'a program meets a key for the first time, once',
  takeCaseKeys: 'an administrator has everything encrypted anew, page by page',
  hurryNotices: 'the emails of the last days, once at the start of a program',
  askedOften: 'counts what every rule has asked in the last weeks, when somebody opens that page',
  listInbox: 'puts everything that is open for a person in its order',
  countInbox: 'as listInbox',
  listOpenAsked: 'looks at everything that is open, once after somebody got a role or lost one',
  whoHasNotHeard: 'as listOpenAsked',
  listAgentActions: 'the page of one agent, over the actions of the last days',
  countDoorUse: 'the page of the outside agents',
  listReleases: 'counts the open runs of each release, for the page of the releases',
  countOpenRunsOfWorkflows: 'as listReleases',
  deleteRelease: 'an administrator deletes a release, which no run may have',
  deleteOldNotices: 'cleaning up, once an hour',
  takeOldRuns: 'cleaning up: of the runs that are old enough to go, none may in this history, so it looks at each',
  listLostRuns: 'the check of the whole record',
  listRunsOfList: 'gives all runs of a list, which here are 20,000',
  // one short row for each run of the asked time, which on the page are seven days. A million runs take less than 0.8 seconds (#2047)
  findRuns: 'the page of the runs: from the newest run on, until 50 are found that fit',
  numbersOfRuns: 'as findRuns: its charts add up all runs of the asked time',
  moreNumbersOfRuns: 'as numbersOfRuns, for the other numbers above the runs',
  findRunRows: 'as findRuns by time, and as numbersOfRuns when the rows go by a number',
  countRunsOutsideTalks: 'as numbersOfRuns, once for the first page of the conversations',
  groupsOfRuns: 'as numbersOfRuns, for a question about them',
  chooseRunsToJudge: 'as numbersOfRuns: draws a lot for each run that fits, once when somebody asks for a round and once when it begins',
  countRunsSince: 'the support looks through a door that an administrator opened: counts the runs of the last day',
  usesOfRuns: 'as groupsOfRuns',
  topRuns: 'as groupsOfRuns: the slowest or the dearest of them all',
  sumRunUses: 'as numbersOfRuns, when somebody opens the numbers by tool and by model',
  listRunChoices: 'as numbersOfRuns: what there is to choose from in the filter',
  takeSample: 'draws a lot for every run of a day, once a day for each agent that is judged. 100,000 runs take about a second',
  takeCalls: 'as takeSample, for the calls of tools in the runs of the day',
  countQueuedRuns: 'asks the open runs which of them wait, for an alert that asks for it',
  listSlowRuns: 'as countQueuedRuns: how long the open runs work',
  countRunsOfAgents: 'the form that says which work is judged: counts the runs of a week, for what it is going to cost',
}

test('no function reads a whole table after 20,000 runs, but for those that are named with their reason', async () => {
  await addHistory(owner, { area: 'finance', release: await addTestRelease(t.store, 'finance', '20.0.0'), runs: 20_000 })
  const soFar = async () => {
    const rows = (await owner`
      select relname as name, seq_tup_read::float8 as n from pg_stat_user_tables union all select relname || ' by ' || indexrelname, idx_tup_read::float8 from pg_stat_user_indexes`) as Array<{ name: string; n: number }>
    return new Map(rows.map(({ name, n }) => [name, n]))
  }
  class Undo extends Error {}
  const many: Record<string, string[]> = {}
  const readBy = async (call: (tx: AreaTx, ids: Ids) => Promise<unknown>): Promise<string[]> => {
    const before = await soFar()
    await t.store
      .inArea('finance', async (tx) => {
        await call(tx, ids)
        // this connection hands in its numbers with the end of the transaction, and not some time later
        await sqlOf(tx)`select pg_stat_force_next_flush()`
        throw new Undo()
      })
      // one that is refused, because a row that it names is in the other area, has read nothing
      .catch((err: unknown) => {
        if (!(err instanceof Undo || err instanceof store.StoreError)) throw err
      })
    return [...(await soFar())].filter(([table, n]) => n - (before.get(table) ?? 0) > 500).map(([table]) => table)
  }
  for (const [name, { call }] of Object.entries(ATTEMPTS)) {
    let read = await readBy(call)
    // with the first work of a connection comes what the set-up of these tests had read on it. Whoever reads many rows does so each time
    if (read.length > 0 && !(name in READS_MANY)) read = await readBy(call)
    if (read.length > 0) many[name] = read
  }
  expect(Object.fromEntries(Object.entries(many).filter(([name]) => !(name in READS_MANY)))).toEqual({})
  // and none is named that does not need it any more, except the three for which PostgreSQL 18 alone has a shorter way
  const [{ version }] = (await owner`select current_setting('server_version_num')::int / 10000 as version`) as [{ version: number }]
  expect(Object.keys(READS_MANY).filter((name) => !(name in many))).toEqual(version === 18 ? ['takeSample', 'takeCalls', 'countRunsOfAgents'] : [])
}, 120_000)
