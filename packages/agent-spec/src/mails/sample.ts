/** An email of the package with values that are made up, for the preview in Studio: whoever writes the words sees what somebody will read. */
import { checkPlace, placesOfAction, placesOfWorkflow, type Place } from '../places/index.ts'
import { evaluate, type CheckedTemplate, type ExprType, type ExprTypes, type ExprValues, type Json } from '../expr/index.ts'
import { needsApproval } from '../schema/actions.ts'
import type { AskMail, MailKind, MailLanguage, Outside } from '../schema/asks.ts'
import type { AgentPackage } from '../schema/package.ts'
import { durationMs, type AnswerClock } from '../schema/values.ts'
import type { Step } from '../schema/workflows.ts'
import { answerTimes, USUAL_WEEK } from '../work-times/index.ts'
import { AROUND, untilWords, type Around } from './around.ts'
import { deadlineFor, languagesOf, mailKindOf, sayValue, wordsFor, type Reader, type WordsOf } from './index.ts'

/** The approval of an action, or a question: the path of its step in the file of the workflow. */
export type WhereWords = { action: string } | { workflow: string; step: ReadonlyArray<string | number> }

export interface SampleMail {
  /** The one that the words are in, and all that the package has. */
  language: MailLanguage
  languages: MailLanguage[]
  subject: string
  text: string
  /** The lines below the text. */
  facts: Array<{ label: string; value: string }>
  /**
   * What stands around the words for the first of those outside, and how many more are asked. `open` stands on the button, and `no` on the link below
   * it, if there is one. Null: only people of the area are asked.
   */
  outside: (Pick<Around, 'open' | 'program'> & { to: string; more: number; greeting: string; no: string | null; only: string; /** As it stands below the button where the Runtime names nobody who reads answers. */ reply: string }) | null
  /** The values in it that a package has to name and an area has to allow, as they stand in the words. */
  needs: Array<{ kind: MailKind; isNamed: boolean; values: string[] }>
}

type Entries = Pick<AgentPackage, 'agents' | 'workflows' | 'reads' | 'rules' | 'actions' | 'objects'>
interface Asking {
  of: WordsOf
  mail?: AskMail
  outside?: Outside
  /** When nobody can answer any more. */
  deadline: string
  give_up?: string
  clock?: AnswerClock
  places: Place[]
  timeZone?: string
}

function askingOf(all: Entries, where: WhereWords): Asking | null {
  if ('action' in where) {
    const action = Object.hasOwn(all.actions, where.action) ? all.actions[where.action]! : null
    if (!action || !needsApproval(action.approval)) return null
    return { ...action.approval, of: { action }, places: placesOfAction(action, all).filter(({ path }) => path[0] === 'approval').map((place) => ({ ...place, path: place.path.slice(1) })) }
  }
  const workflow = Object.hasOwn(all.workflows, where.workflow) ? all.workflows[where.workflow]! : null
  if (!workflow) return null
  const step = where.step.reduce<unknown>((value, name) => (value as Record<string | number, unknown> | undefined)?.[name], workflow) as Step | undefined
  if (step?.kind !== 'ask') return null
  const isInside = ({ path }: Place) => where.step.every((name, index) => path[index] === name)
  return { ...step, of: { workflow }, timeZone: workflow.time_zone, places: placesOfWorkflow(workflow, all).filter(isInside).map((place) => ({ ...place, path: place.path.slice(where.step.length) })) }
}

const DAY_MS = 86_400_000
/** What nobody could take for a true value: a text is the name of its field in brackets. */
function sampleOf(type: ExprType, name: string, now: Date): Json {
  switch (type.kind) {
    case 'text': return type.oneOf?.[0] ?? `[${name.replaceAll('_', ' ')}]`
    case 'whole': return 12
    case 'decimal': case 'money': return '1234.50'
    case 'boolean': return true
    case 'date': return new Date(now.getTime() + 7 * DAY_MS).toISOString().slice(0, 10)
    case 'time': return now.toISOString()
    case 'list': return [sampleOf(type.of, name, now)]
    case 'object': {
      const fields = Object.fromEntries(Object.entries(type.fields).map(([field, { type: of }]) => [field, sampleOf(of, field, now)]))
      for (const { type: of } of Object.values(type.fields)) if (of.kind === 'money' && of.currencyField !== undefined) fields[of.currencyField] = 'EUR'
      return fields
    }
    case 'unknown': return null
  }
}
function samplesFor({ input, output, steps, item }: ExprTypes, now: Date, timeZone: string): ExprValues {
  return {
    ...(input && { input: sampleOf(input, 'input', now) }), ...(output && { output: sampleOf(output, 'output', now) }), ...(item && { item: sampleOf(item, 'item', now), index: 0 }),
    steps: Object.fromEntries(Object.entries(steps ?? {}).map(([id, { type }]) => [id, { output: sampleOf(type, id, now) }])),
    run: { id: 'run-1', caseId: 'case-1', startedAt: now.toISOString(), timeZone, person: { id: 'person-1', name: '[name of the person]', email: '[email address of the person]' } },
  }
}

/** The words with made-up values. A part that has none, such as a mistake of its own, stands as it is written. */
function fill({ parts }: CheckedTemplate, values: ExprValues, reader: Reader): string {
  return parts.map((part) => {
    if (typeof part === 'string') return part
    const result = evaluate(part, values)
    return result.ok && result.value !== null ? sayValue(result, reader) : part.text
  }).join('')
}

/**
 * The email for somebody who reads `wanted`. Null: the package has no words for an email here. `timeZone` is for an approval, which has none
 * of its own.
 */
export function sampleMail(all: Entries, where: WhereWords, wanted: string | null, { now, timeZone: zone }: { now: Date; timeZone: string }): SampleMail | null {
  const asking = askingOf(all, where)
  if (!asking?.mail) return null
  const { language } = wordsFor(asking.mail, wanted)
  const { of, mail, outside, deadline, give_up, clock, places, timeZone = zone } = asking
  const reader: Reader = { language, timeZone }
  // when people of an area work, only that area knows: here it is a usual week
  const after = (ms: number) => answerTimes(clock, { week: USUAL_WEEK, timeZone }).later(now, ms)
  const deadlineMs = durationMs(deadline)!
  // as the Runtime says it to people outside, whose time can end before the deadline of the question
  const saidMs = outside?.end === undefined ? deadlineMs : Math.min(deadlineMs, durationMs(outside.end)!)
  const found = new Map<MailKind, Set<string>>()
  const say = (at: string): string | null => {
    const place = places.find(({ path }) => path.join('.') === at)
    if (place?.form !== 'template') return null
    const { checked, references } = checkPlace(place)
    if (at.startsWith('mail.')) {
      for (const reference of references) {
        const kind = mailKindOf(all, of, reference)
        if (kind !== null) found.set(kind, (found.get(kind) ?? new Set()).add(reference.text))
      }
    }
    return checked?.form === 'template' ? fill(checked.checked, { ...samplesFor(place.types, now, timeZone), deadline: deadlineFor(after(saidMs), reader) }, reader) : place.text
  }
  const [subject, text] = [say(`mail.texts.${language}.subject`)!, say(`mail.texts.${language}.text`)!]
  const own = mail!.texts[language]!
  const facts = (own.facts ?? []).map(({ label }, index) => ({ label, value: say(`mail.texts.${language}.facts.${index}.value`)! }))
  const { greeting, open, only, program, reply } = AROUND[language]
  // the link ends with the time of those outside, and never later than the last moment for an answer of anybody
  const lastMs = give_up === undefined ? 2 * deadlineMs : durationMs(give_up)!
  const until = after(outside?.end === undefined ? lastMs : Math.min(lastMs, durationMs(outside.end)!))
  return {
    language, languages: languagesOf(mail!), subject, text, facts,
    outside: outside ? {
      to: say('outside.people.0.email')!, more: outside.people.length - 1, greeting: greeting(say('outside.people.0.name')),
      open: own.button ?? open, no: own.no ?? null, only: only(untilWords(until, language, timeZone)), reply: reply(null, true), program,
    } : null,
    needs: [...found].map(([kind, values]) => ({ kind, isNamed: mail!.allow?.includes(kind) ?? false, values: [...values] })),
  }
}
