/**
 * The gateway in the program: the only way to a business system, with its ledger, and the part that looks after calls whose
 * process stopped. It goes on with them at the start of the program and every minute.
 *
 * Several Runtimes decide about the same calls and limits, so they take the time from their database (#1459).
 */
import { pause } from '@nexgile/agent-runtime/clock'
import { StoredTalks } from '@nexgile/agent-runtime/connectors/a2a'
import type { CompanyChecks } from '@nexgile/agent-runtime/company-checks'
import type { ContentChecks, Observations, Questions, Stops } from '@nexgile/agent-runtime/contracts'
import { createDocumentReader } from '@nexgile/agent-runtime/documents'
import { StoredCameAlong } from '@nexgile/agent-runtime/files'
import { HowToReach } from '@nexgile/agent-runtime/how-to-reach'
import { LettersThatWait, type LettersThatWaitParts } from '@nexgile/agent-runtime/letters-that-wait'
import { AsItArrives, attemptEvents, DaysThatMove, ChangesBack, Gateway, KeptBefore, StoredAnswers, StoredAsksBack, StoredFacts, StoredSignIns, StoredUses, UnfinishedTexts, ValuesOfPapers, type GatewayParts } from '@nexgile/agent-runtime/gateway'
import { StoredPages } from '@nexgile/agent-runtime/knowledge'
import { PostgresLedger, sweepArea } from '@nexgile/agent-runtime/ledger'
import { FileLinks, type PostgresApprovals, StoredCaseFiles, StoredFilesToSend } from '@nexgile/agent-runtime/people'
import { createPolicyDecider } from '@nexgile/agent-runtime/policy'
import type { StoredRunRecord } from '@nexgile/agent-runtime/record'
import { getRecovery, listAreas, type Store } from '@nexgile/agent-runtime/store'
import { callsOfSchedules } from '@nexgile/agent-runtime/triggers'
import { StoredRights } from '@nexgile/agent-runtime/teams'
import { hasFeature } from './features.ts'
import { type FileDesk, fileLinksAt } from './files-part.ts'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import { createDeathsLook } from './person-requests-part.ts'
import type { Settings } from './settings.ts'
import type { SharedTime } from './shared-time.ts'

const SWEEP_EVERY_MS = 60_000
/** Compares two numbers of this machine, and asks nobody. */
const JUMP_EVERY_MS = 250

export interface GatewayInProgram {
  gateway: Gateway
  facts: StoredFacts
  ledger: PostgresLedger
  /** The files of a case, for a worker that asks for them, and what keeps those that it hands over. */
  filesToSend: StoredFilesToSend
  /** What agents read, and what questions about the tables in files are answered from. */
  caseFiles: StoredCaseFiles
  fileLinks: FileLinks
  cameAlong: Required<NonNullable<GatewayParts['cameAlong']>>
  part: Part
}

interface Base {
  settings: Pick<Settings, 'address' | 'areas' | 'encryptionKeys' | 'development'>
  store: Store
  releases: GatewayParts['packages']
  record: StoredRunRecord
  approvals: PostgresApprovals
  content: ContentChecks
  companyChecks: Pick<CompanyChecks, 'beside'>
  stops: Stops
  observations: Observations
  saidAmounts: GatewayParts['saidAmounts']
  recipients: GatewayParts['recipients']
  /** Says whether an action may make a telephone ring at this hour. */
  nightRest: NonNullable<GatewayParts['nightRest']>
  telephones: GatewayParts['telephones']
  /** Nothing for a test of a package, which comes out the same in every area, and for recorded runs. */
  realPeople: GatewayParts['realPeople']
  theirLanguage: GatewayParts['theirLanguage']
  /** Finds the days and numbers that an agent took one way out of a text where they can be read two ways. */
  taken: NonNullable<GatewayParts['taken']>
  several: NonNullable<GatewayParts['several']>
  ofOthers: NonNullable<GatewayParts['ofOthers']>
  forColleagues: NonNullable<GatewayParts['forColleagues']>
  rightAmounts: NonNullable<GatewayParts['rightAmounts']>
  promised: NonNullable<GatewayParts['promised']>
  confirmed: NonNullable<GatewayParts['confirmed']>
  grants: NonNullable<GatewayParts['grants']>
  theirWord: NonNullable<GatewayParts['theirWord']>
  howItStands: NonNullable<GatewayParts['howItStands']>
  notAttached: NonNullable<GatewayParts['notAttached']>
  speaksFor: NonNullable<GatewayParts['speaksFor']>
  whichDay: NonNullable<GatewayParts['whichDay']>
  cameIn: NonNullable<GatewayParts['cameIn']>
  appointments: NonNullable<GatewayParts['appointments']>
  nobodyReads: NonNullable<GatewayParts['nobodyReads']>
  passedOn: NonNullable<GatewayParts['passedOn']>
  saidNo: GatewayParts['saidNo']
  messagesToOne: GatewayParts['messagesToOne']
  belowEmails: GatewayParts['belowEmails']
  connectors: GatewayParts['connectors']
  trySystems: GatewayParts['trySystems']
  aroundCalls?: GatewayParts['aroundCalls']
  /** Where a system reaches this program, for links to files. Not given: at its address in the settings. */
  addressNow?: () => string
  personAccess: GatewayParts['personAccess']
  questions: Pick<Questions, 'ask'> & LettersThatWaitParts['questions']
  ownData: NonNullable<GatewayParts['ownData']>
  promises: NonNullable<GatewayParts['promises']>
  lettersOut: NonNullable<GatewayParts['lettersOut']>
  dangers: NonNullable<GatewayParts['dangers']>
  wanted: NonNullable<GatewayParts['wanted']>
  repairs: NonNullable<GatewayParts['repairs']>
  operators: GatewayParts['operators']
  whyNotApp?: GatewayParts['whyNotApp']
  whyNotTo: NonNullable<GatewayParts['whyNotTo']>
  classes: NonNullable<GatewayParts['classes']>
  documents?: GatewayParts['documents']
  files: FileDesk
  /** Knows who has proven what, of the people without an account. */
  visitors: NonNullable<GatewayParts['visitors']>
  /** It replays recorded runs, and nothing else. */
  isReplay: boolean
  log: Log
  time: SharedTime
}

export async function createGateway({ settings, store, releases, record, approvals, content, companyChecks, stops, observations, saidAmounts, recipients, theirLanguage, nightRest, telephones, realPeople, taken, several, ofOthers, forColleagues, rightAmounts, promised, whichDay, cameIn, appointments, nobodyReads, passedOn, confirmed, grants, theirWord, howItStands, notAttached, speaksFor, saidNo, messagesToOne, belowEmails, connectors, trySystems, aroundCalls, addressNow, personAccess, questions, ownData, promises, lettersOut, dangers, wanted, repairs, operators, whyNotApp, whyNotTo, classes, documents, files, visitors, isReplay, log, time }: Base): Promise<GatewayInProgram> {
  const closing = new AbortController()
  const { clock } = time
  const facts = new StoredFacts(store, { isForTests: (areaId) => settings.areas.some(({ id, forTests }) => id === areaId && forTests), isReplay })
  const ledger = new PostgresLedger({ store, now: () => clock.now(), onChange: attemptEvents(record, store), keys: settings.encryptionKeys })
  const caseFiles = new StoredCaseFiles({ store, keys: settings.encryptionKeys, pictures: files, locked: { openWithOwn: (area, file) => files.locked.openWithOwn(area, file), ask: (scope, file) => files.passwordQuestions.ask(scope, file), open: (...given) => files.locked.open(...given) }, reader: createDocumentReader({ office: files.office }) })
  const filesToSend = new StoredFilesToSend({ store, keys: settings.encryptionKeys, texts: caseFiles, rulesFor: files.rulesForSystems, toOutside: files.rulesForOutside })
  const fileLinks = new FileLinks({ store, clock, whyNotTo, keys: settings.encryptionKeys, record, stops, files: filesToSend, minutesOf: files.linkMinutesOf, addressOf: fileLinksAt(addressNow ?? (() => `${settings.address.origin}${settings.address.path}`)) })
  const came = cameAlong({ store, files, record, clock })
  const answers = new StoredAnswers({ store, clock, log })
  const gateway = new Gateway({ answers, visitors, packages: releases, caseFiles, policy: companyChecks.beside(createPolicyDecider({ packages: releases, clock })), facts, stops, observations, ownData, promises, lettersOut, dangers, wanted, saidAmounts, recipients, nightRest, ...(telephones && { telephones }), ...(realPeople && { realPeople }), deaths: createDeathsLook({ settings, store, clock, content, observations }), taken, unfinished: new UnfinishedTexts(store), moving: new DaysThatMove({ store, keys: settings.encryptionKeys }), papers: new ValuesOfPapers({ files: caseFiles, observations, store }), theirLanguage, changesBack: new ChangesBack({ store, keys: settings.encryptionKeys }), keptBefore: new KeptBefore({ store, keys: settings.encryptionKeys, clock }), several, ofOthers, forColleagues, rightAmounts, arrives: new AsItArrives({ store, keys: settings.encryptionKeys }), promised, confirmed, grants, theirWord, howItStands, notAttached, speaksFor, ...(saidAmounts && { howToReach: new HowToReach({ store, keys: settings.encryptionKeys, content, said: saidAmounts, files: caseFiles }), lettersThatWait: new LettersThatWait({ store, keys: settings.encryptionKeys, content, said: saidAmounts, approvals, questions }) }), whichDay, cameIn, appointments, nobodyReads, passedOn, saidNo, messagesToOne, belowEmails, connectors, trySystems, aroundCalls, signIns: new StoredSignIns({ store, clock, log, repairs }), uses: new StoredUses({ store, clock, log }), personAccess, asksBack: new StoredAsksBack({ store, questions, clock }), tasks: new StoredTalks({ store, clock }), repairs, cameAlong: came, calls: callsOfSchedules(store), filesToSend, fileLinks, operators, ...(whyNotApp && { whyNotApp }), whyNotTo, mayAskAcross: (area) => hasFeature(settings, area, 'across'), classes, content, approvals, ledger, record, rights: new StoredRights({ store, clock }), pages: new StoredPages({ store, clock }), ...(documents && { documents }), isTest: settings.development !== null, clock, log }, { closing: closing.signal })
  return { gateway, facts, ledger, filesToSend, caseFiles, fileLinks, cameAlong: came, part: gatewayPart({ gateway, answers, ledger, store, log, time }, closing) }
}

/** What comes with the answer of an agent of another platform is looked at like every other file, and an area without files gets none. */
function cameAlong(options: ConstructorParameters<typeof StoredCameAlong>[0] & { files: FileDesk }): Required<NonNullable<GatewayParts['cameAlong']>> {
  const stored = new StoredCameAlong(options)
  const isOff = { why: 'Files are switched off in this area.' }
  return {
    keep: async (scope, from, files, signal) => (options.files.isOn(scope.areaId) ? stored.keep(scope, from, files, signal) : files.map(() => isOff)),
    take: async (areaId, ...file) => (options.files.isOn(areaId) ? stored.take(areaId, ...file) : isOff),
    mostIn: (areaId) => stored.mostIn(areaId),
  }
}

interface Sweeping {
  gateway: Gateway
  answers: StoredAnswers
  ledger: PostgresLedger
  store: Store
  log: Log
  time: SharedTime
}

function gatewayPart({ gateway, answers, ledger, store, log, time: { clock, measure, measureAfterJump } }: Sweeping, closing: AbortController): Part {
  const stopped = new AbortController()
  let loop = Promise.resolve()
  let jumps: ReturnType<typeof setInterval> | undefined

  const sweep = async (): Promise<void> => {
    // also the closed areas: a call that left is looked after in each of them
    for (const { id } of await store.asAdministrator((tx) => listAreas(tx), 'ledger.areas')) {
      if (stopped.signal.aborted) return
      // what goes wrong in one area does not stop the others
      try {
        const isRestored = (await store.inArea(id, (tx) => getRecovery(tx), 'ledger.recovery')) !== null
        const done = await sweepArea(ledger, id, (attempt) => gateway.toolsOf(attempt), {
          clock,
          isRestored,
          signal: stopped.signal,
          onFailure: (attempt, err) => log.warn('action_not_looked_after', { area: id, attempt, ...errorWords(err) }),
        })
        if (Object.values(done).some((count) => count > 0)) log.info('actions_looked_after', { area: id, ...done })
        if (done.contradicted > 0) log.warn('an_action_ended_otherwise', { area: id, actions: done.contradicted })
      } catch (err) {
        log.warn('actions_not_looked_after', { area: id, ...errorWords(err) })
      }
    }
  }

  const run = async (): Promise<void> => {
    while (!stopped.signal.aborted) {
      await sweep().catch((err: unknown) => log.warn('actions_not_looked_after', errorWords(err)))
      await pause(clock, SWEEP_EVERY_MS, stopped.signal).catch(() => {})
      if (!stopped.signal.aborted) await measure()
    }
  }

  return {
    name: 'gateway',
    async start() {
      loop = run()
      jumps = setInterval(() => void measureAfterJump(), JUMP_EVERY_MS)
    },
    async stop(deadline) {
      stopped.abort()
      clearInterval(jumps)
      // steps that are at work may still need it, and a call that is out gets its answer
      const over = new AbortController()
      await Promise.race([Promise.all([loop, gateway.idle()]), clock.waitUntil(deadline, over.signal).catch(() => {})])
      over.abort()
      closing.abort(new Error('the program ends'))
      await answers.write()
    },
  }
}
