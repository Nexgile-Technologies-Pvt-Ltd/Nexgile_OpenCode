/** Customers, orders and products of the company map in a knowledge base (USE-11, docs/agents/knowledge-facts.md, "Things of the company map"): what the page says of them. Pure. */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import type { PillTone } from '../ui/Pill.tsx'

export type MapView = Answer<'knowledge_records.view'>
export type MapThing = MapView['kinds'][number]
export type NamesPage = Answer<'knowledge_records.names'>
export type OpenName = NamesPage['names'][number]
type Problem = NonNullable<MapThing['problem']>

const PROBLEMS: Record<Problem, TextKey> = {
  away: 'bases.map.problem.away', too_much: 'bases.map.problem.tooMuch', stopped: 'bases.map.problem.stopped', off: 'bases.map.problem.off', no_person: 'bases.map.problem.person', no_rights: 'bases.map.problem.rights',
  not_connected: 'bases.map.problem.account', no_access: 'bases.map.problem.access', no_connection: 'bases.map.problem.connection', no_thing: 'bases.map.problem.thing', no_package: 'bases.map.problem.package',
}
/** Somebody else can go on with their rights. For the others, something has to be set up again first, or it goes on by itself. */
const WITH_OTHER_RIGHTS: readonly Problem[] = ['no_person', 'no_rights', 'not_connected']

/** As the map calls it. A package that has it no more leaves only its technical name. */
export const thingTitle = ({ title, thing }: Pick<MapThing, 'title' | 'thing'>): string => visible(title ?? thing)

export function standOf({ t }: Pick<Texts, 't'>, { problem, isComparing }: Pick<MapThing, 'problem' | 'isComparing'>): { tone: PillTone; text: string } {
  return problem !== null ? { tone: 'bad', text: t('bases.map.stands') } : isComparing ? { tone: 'info', text: t('bases.map.comparing') } : { tone: 'good', text: t('bases.map.compared') }
}

/** Why nobody compares now, and who can do something about it. */
export function whyNot({ t }: Pick<Texts, 't'>, { problem }: Pick<MapThing, 'problem'>, may: Pick<MapView['may'], 'set'>): string | null {
  if (problem === null) return null
  return WITH_OTHER_RIGHTS.includes(problem) ? `${t(PROBLEMS[problem])} ${t(may.set ? 'bases.map.problem.yours' : 'bases.map.problem.theirs')}` : t(PROBLEMS[problem])
}

/** `C-004711 · Nordwerk Handels GmbH, Hamburg`. Of a record whose number agents may not show, the name and the town alone. */
export function recordText({ t }: Pick<Texts, 't'>, { key, name, town }: OpenName['mayBe'][number]): string {
  const words = (all: ReadonlyArray<string | null>, between: string) => all.flatMap((one) => (one === null || one.trim() === '' ? [] : [visible(one)])).join(between)
  const said = words([key, words([name, town], ', ')], ' · ')
  return said === '' ? t('bases.map.names.unnamed') : said
}
