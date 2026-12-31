/**
 * What a Runtime tells about the settings, the people and the keys of an area (GRD-1), for the rules that no text and no person can answer: one
 * number for each, never a name and never a value that is secret. The words go over the link and stand in reports, so they never change.
 */

/** So many days without a visit, and a role or a key counts as one that nobody uses. PCI DSS says 90 (8.2.6). */
export const UNUSED_DAYS = 90

/**
 * Where somebody repairs it: a field of the settings file, or a page of the Console. The value `null` stands for "without end", such as a record that
 * stays for ever, or a session without a time for doing nothing.
 */
export const AREA_FACTS = {
  /** For so many days the record of a run stays. */
  record_days: { file: 'areas.<area>.recordDays' },
  /** After so many hours everybody signs in again, whatever they do. */
  session_hours: { file: 'signIn.sessionHours' },
  /** After so many minutes in which somebody did nothing they sign in again. */
  idle_minutes: { file: 'signIn.idleMinutes' },
  /** Lines to the outside, to the database and to people that are not encrypted. */
  plain_lines: { file: 'address, database.url, objects, mail, telemetry' },
  /** So old is the key that encrypts what is new. */
  key_age_days: { file: 'encryptionKeys' },
  /** So old is the oldest password or key of a system that somebody has typed in on a page. */
  secret_age_days: { page: 'connections' },
  /** The longest life of an access key that still works, from the day on which it was made to its end. */
  access_key_days: { page: 'access' },
  /** Access keys that still work, and that nobody has used for `UNUSED_DAYS`. */
  unused_keys: { page: 'access' },
  /** People with a role in the area who have not signed in for `UNUSED_DAYS`. */
  unused_people: { page: 'access' },
  /** For so many days somebody with a role in the area has not signed in, or does not have the role for longer: the longest time of all of them. */
  people_away_days: { page: 'access' },
  /** People who are administrators of the area. */
  administrators: { page: 'access' },
  /** People who check, as auditors, and who also act, as administrators, operators or builders. */
  mixed_duties: { page: 'access' },
  /** 1: the signed lists of the record are copied to a place that the administrator of the database cannot change. */
  record_copies: { file: 'record.copies' },
  /** 1: every new event of the record goes to a system of the company. */
  record_stream: { file: 'telemetry.record' },
  /** Alerts that are on, each with somebody who hears it. */
  alerts_on: { page: 'alerts' },
  /** Limits for what is used. */
  budgets_on: { page: 'limits' },
  /** 1: files come in, and no virus scanner looks at them. */
  files_unscanned: { file: 'areas.<area>.files' },
  /** 1: the Runtime may call the hosts of its settings alone. */
  network_limited: { file: 'network.only' },
  /** Requests of people about their own data that nobody has answered in the time that their law gives. */
  requests_late: { page: 'requests' },
  /** Rules for classes of information, such as PROTECTED, that hold in the area. */
  class_rules: { file: 'areas.<area>.content.classes' },
  /** The clock of the program and the clock of the database are so many seconds apart. */
  clock_off_seconds: { machine: true },
} as const satisfies Record<string, { file: string } | { page: string } | { machine: true }>
export type AreaFactId = keyof typeof AREA_FACTS
export const AREA_FACT_IDS = Object.keys(AREA_FACTS) as AreaFactId[]
export const isAreaFactId = (id: string): id is AreaFactId => Object.hasOwn(AREA_FACTS, id)

/** What a rule asks of a number: at least so much, or at most. */
export type Bound = { least: number } | { most: number }
export const isLeast = (bound: Bound): bound is { least: number } => 'least' in bound
export const numberOf = (bound: Bound): number => (isLeast(bound) ? bound.least : bound.most)
export const withNumber = (bound: Bound, value: number): Bound => (isLeast(bound) ? { least: value } : { most: value })

/** Whether a number is as a rule wants it. `null` is without end: long enough for everything, and never short enough. */
export const isWithin = (bound: Bound, value: number | null): boolean => (isLeast(bound) ? value === null || value >= bound.least : value !== null && value <= bound.most)
/** The one of two that holds when both are asked for. */
export const stricterBound = (a: Bound, b: Bound): Bound => withNumber(a, isLeast(a) ? Math.max(numberOf(a), numberOf(b)) : Math.min(numberOf(a), numberOf(b)))
