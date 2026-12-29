/** What the pages of the inbox say about an approval, in the words of the person. */
import { titleOfApprovalIn } from '@nexgile/agent-spec/own-questions'
import { calculate, type Money, moneyIn } from '@nexgile/agent-spec/values'
import type { Answer } from '../api/client.ts'
import { kindName } from '../files/words.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { nameIn } from '../runs/types.ts'
import { sizeOf } from '../ui/size.ts'
import { visible } from '../ui/outside.ts'

export type Approval = Answer<'approvals.get'>
export type Question = Answer<'questions.get'>
export type Now = Answer<'approvals.now'>
export type NowChange = Now['changes'][number]
export type PackageNames = Approval['names']
export type Unknown = Answer<'unknown_results.get'>
export type Entry = Answer<'inbox.list'>['entries'][number]
type Limit = Approval['limits'][number]

const ROLES: Record<string, TextKey> = { builder: 'role.builder', approver: 'role.approver', operator: 'role.operator', auditor: 'role.auditor', administrator: 'role.administrator' }

/** A role of the Runtime by its name, and one of a package, such as `finance-lead`, read as words. */
export function roleName({ t }: Texts, role: string): string {
  // what somebody wants for themselves alone asks them, and no role (#2104). A stand-in reads this sentence
  if (role.startsWith('person:')) return t('inbox.role.person')
  const id = role.replace(/^role:/, '')
  return t('runs.quoted', { text: Object.hasOwn(ROLES, id) ? t(ROLES[id]!) : id.replaceAll('-', ' ') })
}

/** `Book the refund: EUR 800.00`: what stands on the button, and in every list. */
export const deedOf = ({ t, language }: Texts, { title, amount }: { title: string; amount: Money | null }): string => {
  const name = visible(titleOfApprovalIn(language, title))
  return amount ? t('inbox.deed', { title: name, amount: moneyIn(language, amount) }) : name
}

export const toolName = ({ tools }: PackageNames, kind: string, id: string): string => visible(nameIn(tools, `${kind}:${id}`) ?? id)

/** `given by Mia`, `made by a program of the agent "analyst"`, `written by the agent "clerk"`, `made by a model for the agent "clerk", and marked as such`, `written by the workflow from the template "claim.docx"`. `agentOf`: how an agent is called, where its title is known. */
export const fromWhom = ({ t }: Pick<Texts, 't'>, { givenBy, madeBy, version }: Pick<Approval['files'][number], 'givenBy' | 'madeBy' | 'version'>, agentOf: (id: string) => string = (id) => t('runs.quoted', { text: visible(id) })): string => {
  if (madeBy === null) return t('inbox.files.by', { who: visible(givenBy ?? '') || t('inbox.somebody') })
  const { agent, template, drawn } = madeBy
  // a copy of the server from before says nothing of pictures while the installation is updated
  if (drawn && agent !== null) return t('inbox.files.drawnFor', { agent: agentOf(agent) })
  // only what the Runtime has written has a version. What a program of the agent has made has none
  if (agent !== null && version === null) return t('inbox.files.madeBy', { agent: agentOf(agent) })
  const who = agent === null ? t('inbox.files.written') : t('inbox.files.writtenBy', { agent: agentOf(agent) })
  return template === null ? who : t('inbox.files.writtenFrom', { who, template: t('runs.quoted', { text: visible(template) }) })
}

/** What files stand above them: those with which the run began, or also some that an agent or the workflow has made. */
export const titleOfFiles = ({ t }: Pick<Texts, 't'>, files: Approval['files']): string => t(files.some(({ madeBy }) => madeBy !== null) ? 'inbox.files.ofCase' : 'inbox.files')

/** `PDF · 1.8 MB · given by Mia · nobody looked for viruses in it`: what a person knows of a file before opening it. */
export const aboutFile = ({ t, language }: Texts, { type, size, lookedBy, ...from }: Approval['files'][number], agents: PackageNames['agents'] = {}): string =>
  [
    kindName(t, type),
    sizeOf(language, size),
    fromWhom({ t }, from, (id) => t('runs.quoted', { text: visible(nameIn(agents, id) ?? id) })),
    lookedBy === null ? t('inbox.files.notLooked') : t('inbox.files.clean', { program: visible(lookedBy) }),
  ].join(' · ')

/** `action:book-refund`, `rule:who-approves`, `computer:fetch`, `content-check`, `calculation-check`, `documents-check`, `taken-back-check`, `company-check`: who wanted that a person looks. */
export function askerOf({ t }: Texts, askedBy: string, names: PackageNames): string {
  if (askedBy === 'content-check') return t('inbox.why.content')
  if (askedBy === 'documents-check') return t('inbox.why.documents')
  if (askedBy === 'taken-back-check') return t('inbox.why.takenBack')
  if (askedBy === 'calculation-check') return t('inbox.why.calculated')
  if (askedBy === 'company-check') return t('inbox.why.company')
  const [kind = '', id = ''] = askedBy.split(/:(.*)/s)
  if (kind === 'computer') return t('inbox.why.computer')
  if (kind === 'action') return t('inbox.why.action', { action: toolName(names, 'action', id) })
  return t('inbox.why.rule', { rule: visible(nameIn(names.rules, id || kind)?.title ?? (id || kind)) })
}

export interface LimitWords {
  /** `At most EUR 5,000.00 a day, for this agent` */
  limit: string
  /** Before the action, and after it. */
  left: string
  after: string
  /** The limit does not leave what the action takes. */
  isShort: boolean
}


export function limitWords({ t, language }: Texts, { name, per, max, takes, left, currency }: Limit): LimitWords {
  const amount = (value: string): string => (currency === null ? t('inbox.limit.times', { count: Number(value) }) : moneyIn(language, { value, currency }))
  // `refunds/book-refund/0/agent:refunder`
  const scope = (/\/(agent|workflow|person|area):/.exec(name)?.[1] ?? 'other') as 'agent' | 'workflow' | 'person' | 'area' | 'other'
  const after = calculate(left, '-', takes)
  const isShort = after?.startsWith('-') ?? false
  return { limit: t('inbox.limit', { max: amount(max), window: t(`inbox.limit.per.${per}` as TextKey), scope: t(`inbox.limit.for.${scope}`) }), left: amount(left), after: after === null || isShort ? '' : amount(after), isShort }
}

/** Every reason of the Runtime for a no, and why somebody may not decide (`INBOX_REFUSALS` in `@nexgile/agent-runtime/people`). */
export const problemText = ({ t }: Texts, code: string): string => t(`inbox.problem.${code}` as TextKey)

/** Why what a person sent was not taken. The area, or a check of the company, can have words of its own for them. Of a stop, the Runtime says who made it. */
export function refusedText(texts: Texts, problem: { code: string; message?: string | undefined; say?: string | undefined } | null | undefined): string {
  if (!problem) return problemText(texts, 'answer_refused')
  if (problem.say !== undefined) return visible(problem.say)
  return problem.code === 'stopped' && problem.message !== undefined ? `${problemText(texts, problem.code)} ${visible(problem.message)}` : problemText(texts, problem.code)
}
