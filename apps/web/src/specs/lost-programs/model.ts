/**
 * DBR-10: programs whose source is lost, as data for the page: the words of what is still to be looked at, how a session with the
 * agent ended, what a form says about what was typed, and the words of a refused change.
 */
import { LOST_PROGRAM_LIMITS as L, type AddProgramScreenBody, type LostProgram, type ProgramFieldKind, type ProgramScreenJson, type ProgramSession, type ProgramSessionError, type WantedThingJson } from '@nexgile/platform-client'
import { limitName, leadName, programKey } from '@nexgile/spec-model/program-screens'
import { formatNumber } from '../../format'
import { codeOf, detailsOf, invalidFields, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { agentRunProblem, usd, type AgentRunProblem } from '../tests/agent-run'

export interface Words {
  key: string
  values?: Record<string, string | number>
}
export type LostProblem = SpecsProblem & Pick<AgentRunProblem, 'network' | 'setupAi'> & { /** What the page shows is no longer what is there: it reads again. */ stale?: boolean }

export const FIELD_KIND_KEYS = {
  text: 'specs.lostPrograms.kind.text',
  number: 'specs.lostPrograms.kind.number',
  date: 'specs.lostPrograms.kind.date',
  choice: 'specs.lostPrograms.kind.choice',
  yes_no: 'specs.lostPrograms.kind.yesNo',
  file: 'specs.lostPrograms.kind.file',
  other: 'specs.lostPrograms.kind.other',
} as const satisfies Record<ProgramFieldKind, string>

// ── refused changes ─────────────────────────────────────────────────────────

const REFUSED: Readonly<Record<string, LostProblem>> = {
  name_taken: { key: 'specs.lostPrograms.errors.nameTaken' },
  screen_name_taken: { key: 'specs.lostPrograms.errors.screenNameTaken' },
  production_address: { key: 'specs.lostPrograms.errors.production', stale: true },
  not_a_test_system: { key: 'specs.lostPrograms.errors.notATest' },
  session_running: { key: 'specs.lostPrograms.errors.running', stale: true },
  screen_empty: { key: 'specs.lostPrograms.errors.empty' },
  nothing_new: { key: 'specs.lostPrograms.errors.nothingNew', stale: true },
  document_locked: { key: 'specs.lostPrograms.errors.locked' },
  document_changed: { key: 'specs.lostPrograms.errors.documentChanged' },
}
const AT_LIMIT: Readonly<Record<string, readonly [key: string, max: number]>> = {
  lost_programs: ['specs.lostPrograms.errors.tooManyPrograms', L.programs],
  lost_program_screens: ['specs.lostPrograms.errors.tooManyScreens', L.screens],
  lost_program_tries: ['specs.lostPrograms.errors.tooManyTries', L.tries],
  lost_program_notes: ['specs.lostPrograms.errors.tooManyNotes', L.notes],
}

export function lostProblem(error: unknown): LostProblem {
  const code = codeOf(error)
  const reason = reasonOf(error)
  if (code === 'conflict' && reason && Object.hasOwn(REFUSED, reason)) return REFUSED[reason]!
  if (code === 'version_conflict') return { key: 'specs.lostPrograms.errors.changed', stale: true }
  if (code === 'limit_reached') {
    const at = AT_LIMIT[String(detailsOf(error).limit)]
    if (at) return { key: at[0], values: { max: formatNumber(at[1]) } }
  }
  if (code === 'feature_disabled') {
    return { key: detailsOf(error).flag === 'specs.tests_agent' ? 'specs.lostPrograms.errors.agentOff' : 'specs.lostPrograms.errors.off', stale: true }
  }
  if (code === 'host_not_allowed' || code === 'agent_not_ready') return agentRunProblem(error)
  if (code === 'invalid_agent_run') return { key: 'specs.lostPrograms.errors.address' }
  if (code === 'not_found') return { key: 'specs.lostPrograms.errors.gone', stale: true, gone: true }
  if (code === 'validation_failed') {
    const [field] = invalidFields(error)
    if (field === 'testAddress' || field === 'production') return { key: 'specs.lostPrograms.errors.address' }
  }
  return specsProblem(error)
}

// ── what is still to be looked at ───────────────────────────────────────────

/** What an entry of the list asks for; `screen`, the name of the screen that it is about. */
export function wantedWords(w: WantedThingJson, screen: string): Words {
  const values = { name: w.name ?? '', button: w.button ?? '', screen }
  switch (w.kind) {
    case 'start':
      return { key: 'specs.lostPrograms.wanted.start' }
    case 'screen':
      return { key: 'specs.lostPrograms.wanted.screen', values }
    case 'leads':
      // here the entry is about the button itself, so its name is the button's
      return { key: 'specs.lostPrograms.wanted.leads', values: { ...values, button: w.name ?? '' } }
    case 'limit':
      return { key: w.missing === 'taken' ? 'specs.lostPrograms.wanted.limitTaken' : w.missing === 'refused' ? 'specs.lostPrograms.wanted.limitRefused' : w.missing === 'larger' ? 'specs.lostPrograms.wanted.limitLarger' : 'specs.lostPrograms.wanted.limitBoth', values }
    case 'empty':
      return { key: 'specs.lostPrograms.wanted.empty', values }
    case 'picture':
      return { key: 'specs.lostPrograms.wanted.picture', values }
  }
}
export const WANTED_ACTION_KEYS = {
  start: 'specs.lostPrograms.screen.add',
  screen: 'specs.lostPrograms.wanted.addScreen',
  leads: 'specs.lostPrograms.wanted.sayWhere',
  limit: 'specs.lostPrograms.try.add',
  empty: 'specs.lostPrograms.try.add',
  picture: 'specs.lostPrograms.picture.add',
} as const satisfies Record<WantedThingJson['kind'], string>

// ── the session ─────────────────────────────────────────────────────────────

export const sessionLive = (s: Pick<ProgramSession, 'status'> | null | undefined): boolean => s?.status === 'queued' || s?.status === 'running'
/** The page reads again while something still changes without an event of the project. */
export const readsAgain = (p: Pick<LostProgram, 'session' | 'screens'>): boolean => sessionLive(p.session) || p.screens.some((s) => s.checking)

const END_KEYS = {
  stopped: 'specs.lostPrograms.session.stopped',
  feature_disabled: 'specs.lostPrograms.session.off',
  project_read_only: 'specs.lostPrograms.session.readOnly',
  production_address: 'specs.lostPrograms.session.production',
  program_changed: 'specs.lostPrograms.session.changed',
  time_limit: 'specs.lostPrograms.session.time',
  cost_limit: 'specs.lostPrograms.session.cost',
  agent_not_ready: 'specs.lostPrograms.session.notReady',
  not_allowed: 'specs.lostPrograms.session.notAllowed',
  runner_unavailable: 'specs.lostPrograms.session.unavailable',
  running_limit: 'specs.lostPrograms.session.runningLimit',
  runner_time_limit: 'specs.lostPrograms.session.runnerTimeLimit',
  plan_limit: 'specs.lostPrograms.session.planLimit',
  budget_ended: 'specs.agent.errors.budgetEnded',
  runner_old: 'specs.lostPrograms.session.old',
  turn_failed: 'specs.lostPrograms.session.failed',
  lost: 'specs.lostPrograms.session.lost',
} as const satisfies Record<ProgramSessionError, string>

/** Where the agent is, or how its last time ended. */
export function sessionWords(s: ProgramSession): Words {
  if (s.status === 'queued') return { key: 'specs.lostPrograms.session.queued' }
  if (s.status === 'running') return { key: 'specs.lostPrograms.session.running' }
  if (s.status === 'done') return { key: 'specs.lostPrograms.session.done' }
  if ((s.error ?? 'stopped') === 'stopped' && s.stoppedBy?.name) return { key: 'specs.lostPrograms.session.stoppedBy', values: { name: s.stoppedBy.name } }
  return { key: END_KEYS[s.error ?? 'stopped'], values: { max: usd(s.maxCostUsd) } }
}

// ── a screen ────────────────────────────────────────────────────────────────

export type Mark = 'missing' | 'new' | null
/** Whether something on a screen came since a person accepted it, or was named by the agent and not found on a page. */
export function marksOf(screen: Pick<ProgramScreenJson, 'missing' | 'added'>) {
  const missing = new Set(screen.missing.map(programKey))
  const added = new Set(screen.added.map(programKey))
  const of = (claim: string): Mark => (missing.has(programKey(claim)) ? 'missing' : added.has(programKey(claim)) ? 'new' : null)
  return { of, limit: (name: string, maxLength: number) => of(limitName({ name, maxLength })), leads: (name: string, leadsTo: string) => of(leadName({ name, leadsTo })) }
}

// ── the form of a screen ────────────────────────────────────────────────────

export interface FieldRow {
  id: number
  name: string
  kind: ProgramFieldKind
  maxLength: string
  /** One a line. */
  options: string
}
export interface ButtonRow {
  id: number
  name: string
  leadsTo: string
}
export interface MessageRow {
  id: number
  text: string
  when: string
}
export interface ScreenForm {
  name: string
  place: string
  fields: FieldRow[]
  buttons: ButtonRow[]
  messages: MessageRow[]
}

export const emptyField = (id: number): FieldRow => ({ id, name: '', kind: 'text', maxLength: '', options: '' })
export const emptyButton = (id: number): ButtonRow => ({ id, name: '', leadsTo: '' })
export const emptyMessage = (id: number): MessageRow => ({ id, text: '', when: '' })

export const screenForm = (s: Pick<ProgramScreenJson, 'name' | 'place' | 'fields' | 'buttons' | 'messages'> | null, name = ''): ScreenForm => ({
  name: s?.name ?? name,
  place: s?.place ?? '',
  fields: (s?.fields ?? []).map((f, id) => ({ id, name: f.name, kind: f.kind, maxLength: f.maxLength === null ? '' : String(f.maxLength), options: f.options.join('\n') })),
  buttons: (s?.buttons ?? []).map((b, id) => ({ id, name: b.name, leadsTo: b.leadsTo ?? '' })),
  messages: (s?.messages ?? []).map((m, id) => ({ id, text: m.text, when: m.when ?? '' })),
})

const lines = (text: string): string[] => [...new Map(text.split('\n').map((l) => l.trim()).filter((l) => l !== '').map((l) => [programKey(l), l])).values()]
// a row that nobody wrote into is left out
const fieldUsed = (f: FieldRow) => f.name.trim() !== '' || f.maxLength.trim() !== '' || (f.kind === 'choice' && f.options.trim() !== '')
const buttonUsed = (b: ButtonRow) => b.name.trim() !== '' || b.leadsTo.trim() !== ''
const messageUsed = (m: MessageRow) => m.text.trim() !== '' || m.when.trim() !== ''
/** Only text and numbers are limited by how many characters go in. */
export const hasLength = (kind: ProgramFieldKind): boolean => kind === 'text' || kind === 'number' || kind === 'other'

const long = (text: string, max: number): Words | null => (text.trim().length > max ? { key: 'specs.lostPrograms.form.tooLong', values: { max: formatNumber(max) } } : null)
const named = (text: string, max: number, missing: string): Words | null => (text.trim() === '' ? { key: missing } : long(text, max))

/** What is wrong with the form, by the place it is said at: `name`, `field-<id>-name`, `button-<id>-name`. */
export function screenFaults(form: ScreenForm): Map<string, Words> {
  const faults = new Map<string, Words>()
  const say = (at: string, fault: Words | null) => {
    if (fault && !faults.has(at)) faults.set(at, fault)
  }
  const twice = <T extends { id: number }>(rows: readonly T[], of: (row: T) => string, at: (row: T) => string) => {
    const seen = new Set<string>()
    for (const row of rows) {
      const key = programKey(of(row))
      if (key !== '' && seen.has(key)) say(at(row), { key: 'specs.lostPrograms.form.twice' })
      seen.add(key)
    }
  }
  say('name', named(form.name, L.nameChars, 'specs.lostPrograms.screen.nameMissing'))
  say('place', long(form.place, L.addressChars))
  const fields = form.fields.filter(fieldUsed)
  for (const f of fields) {
    say(`field-${f.id}-name`, named(f.name, L.nameChars, 'specs.lostPrograms.form.nameMissing'))
    const n = f.maxLength.trim()
    if (hasLength(f.kind) && n !== '' && !(/^\d{1,8}$/.test(n) && Number(n) >= 1 && Number(n) <= L.maxLength)) say(`field-${f.id}-maxLength`, { key: 'specs.lostPrograms.form.numberWrong', values: { max: formatNumber(L.maxLength) } })
    if (f.kind === 'choice') {
      const options = lines(f.options)
      if (options.length > L.options) say(`field-${f.id}-options`, { key: 'specs.lostPrograms.form.tooMany', values: { max: formatNumber(L.options) } })
      for (const o of options) say(`field-${f.id}-options`, long(o, L.nameChars))
    }
  }
  twice(fields, (f) => f.name, (f) => `field-${f.id}-name`)
  const buttons = form.buttons.filter(buttonUsed)
  for (const b of buttons) {
    say(`button-${b.id}-name`, named(b.name, L.nameChars, 'specs.lostPrograms.form.nameMissing'))
    say(`button-${b.id}-leadsTo`, long(b.leadsTo, L.nameChars))
  }
  twice(buttons, (b) => b.name, (b) => `button-${b.id}-name`)
  const messages = form.messages.filter(messageUsed)
  for (const m of messages) {
    say(`message-${m.id}-text`, named(m.text, L.textChars, 'specs.lostPrograms.form.messageMissing'))
    say(`message-${m.id}-when`, long(m.when, L.textChars))
  }
  twice(messages, (m) => m.text, (m) => `message-${m.id}-text`)
  return faults
}

export const screenBody = (form: ScreenForm): AddProgramScreenBody => ({
  name: form.name.trim(),
  place: form.place.trim() || null,
  fields: form.fields.filter(fieldUsed).map((f) => ({ name: f.name.trim(), kind: f.kind, maxLength: hasLength(f.kind) && f.maxLength.trim() !== '' ? Number(f.maxLength) : null, options: f.kind === 'choice' ? lines(f.options) : [] })),
  buttons: form.buttons.filter(buttonUsed).map((b) => ({ name: b.name.trim(), leadsTo: b.leadsTo.trim() || null })),
  messages: form.messages.filter(messageUsed).map((m) => ({ text: m.text.trim(), when: m.when.trim() || null })),
})

// ── the form of a program ───────────────────────────────────────────────────

export interface ProgramForm {
  name: string
  about: string
  testAddress: string
  isTest: boolean
  /** One address a line. */
  production: string
}
export const programForm = (p: LostProgram | null): ProgramForm => ({ name: p?.name ?? '', about: p?.about ?? '', testAddress: p?.testAddress ?? '', isTest: p?.test != null, production: p?.production.join('\n') ?? '' })

export function programFaults(form: ProgramForm): Map<keyof ProgramForm, Words> {
  const faults = new Map<keyof ProgramForm, Words>()
  const name = named(form.name, L.nameChars, 'specs.lostPrograms.program.nameMissing')
  if (name) faults.set('name', name)
  const about = long(form.about, L.aboutChars)
  if (about) faults.set('about', about)
  const address = long(form.testAddress, L.addressChars)
  if (address) faults.set('testAddress', address)
  if (form.testAddress.trim() !== '' && !form.isTest) faults.set('isTest', { key: 'specs.lostPrograms.program.isTestMissing' })
  const production = lines(form.production)
  if (production.length > L.production) faults.set('production', { key: 'specs.lostPrograms.form.tooMany', values: { max: formatNumber(L.production) } })
  else for (const p of production) if (p.length > L.addressChars) faults.set('production', { key: 'specs.lostPrograms.form.tooLong', values: { max: formatNumber(L.addressChars) } })
  return faults
}
export const programBody = (form: ProgramForm) => ({ name: form.name.trim(), about: form.about.trim() || null, testAddress: form.testAddress.trim() || null, isTest: form.isTest, production: lines(form.production) })

/** The place of the form that a refused program is about. */
export function programProblemField(error: unknown): keyof ProgramForm | null {
  const reason = reasonOf(error)
  if (reason === 'name_taken') return 'name'
  if (reason === 'production_address') return 'testAddress'
  if (reason === 'not_a_test_system') return 'isTest'
  const [field] = invalidFields(error)
  return field === 'testAddress' || field === 'production' || field === 'name' || field === 'about' ? field : null
}
