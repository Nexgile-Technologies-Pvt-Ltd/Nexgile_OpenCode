/**
 * How bad it is that a rule found something, in one word that lists and programs can sort by (GRD-6, docs/agents/checks-for-programs.md). It says nothing about
 * what follows: that is the word of the rule. A subject that can hurt has levels of its own, and they are the first three words here.
 */
export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const
export type Severity = (typeof SEVERITIES)[number]

const VALUES: Readonly<Record<string, Severity>> = {
  secret: 'critical', card: 'high', iban: 'high', us_ssn: 'high', tax_id: 'high', national_id: 'high', health_id: 'high', passport: 'high', driving_licence: 'high', bank_code: 'high',
  name: 'medium', address: 'medium', email: 'medium', phone: 'medium', birth_date: 'medium', user_name: 'medium', location: 'medium', number_plate: 'medium', ip_address: 'low', mac_address: 'low',
}
const MARKS: Readonly<Record<string, Severity>> = { speaks_to_model: 'high', unseen_text: 'high', coded_part: 'medium', foreign_sign: 'medium', topic: 'medium', invisible_characters: 'low' }
const THEN: Readonly<Record<string, Severity>> = { note: 'low', hide: 'medium', approval: 'medium', ask: 'high', refuse: 'high' }

export const severerOf = (a: Severity, b: Severity): Severity => (SEVERITIES.indexOf(a) >= SEVERITIES.indexOf(b) ? a : b)
/** Of a kind of value. One that is not known here, because a newer program found it, counts by what follows. */
export const severityOfValue = (kind: string, then: string): Severity => VALUES[kind] ?? severityOfRule(then)
export const severityOfMark = (mark: string): Severity => MARKS[mark] ?? 'medium'
export const severityOfHarm = (level: string): Severity => (SEVERITIES as readonly string[]).includes(level) ? (level as Severity) : 'high'
/** Of a rule that somebody has written, and that has no severity of its own. */
export const severityOfRule = (then: string): Severity => THEN[then] ?? 'medium'
