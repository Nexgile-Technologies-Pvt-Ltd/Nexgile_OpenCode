/**
 * Which fields the records of the company have in its systems, for whoever builds an agent in Studio (CNX-8, docs/agents/connect-studio.md). Studio
 * has no way to a system of a customer, so it orders three things here: the kinds of records, the fields of one of them, and what the company has set
 * up there that an input names, such as its projects and the states of one (CNX-7).
 *
 * Only a ready connection of an area for tests that signs in by itself is asked: what a person may see is nobody else's to know. It needs no
 * `test: true`, because no record is read and nothing is written: the names, the kinds, the lengths and the choices of the fields and the names of
 * what is set up there leave this network, and nothing else. Whether they may is what `fields` in `studio.orders` decides.
 */
import { APPS } from '@nexgile/agent-connectors/all'
import { type Connectors, systemWithFields } from '@nexgile/agent-runtime/connectors'
import { OrderFailed, OrderLeft, type OrderRunner } from '@nexgile/agent-runtime/studio-link'
import { startOf } from '@nexgile/agent-spec/cut'
import { type CompanyChoices, type CompanyField, type CompanyFields, type CompanyKinds, FIELDS_LIMITS as L, STUDIO_LINK_LIMITS, type SystemWithFields } from '@nexgile/agent-spec/studio-link'
import type { ConnectionsNow } from './connectors-part.ts'
import type { Log } from './log.ts'
import type { Settings } from './settings.ts'

export interface StudioFieldsOptions {
  settings: Pick<Settings, 'areas'>
  /** With those that an administrator has saved on a page. */
  now: Pick<ConnectionsNow, 'of'>
  connectors: Pick<Connectors, 'kindsOf' | 'fieldsOf' | 'choicesOf'>
  log: Log
}

/** The ready connections of an area for tests that can say which fields the company has, or what there is to choose from. */
export const systemsForStudio = (now: Pick<ConnectionsNow, 'of'>, area: Pick<Settings['areas'][number], 'id' | 'forTests'>): SystemWithFields[] =>
  area.forTests ? now.of(area.id).all.flatMap(({ name, kind, settings }) => { const known = kind === 'app' ? systemWithFields(settings) : null; return known === null ? [] : [{ connection: name, ...known }] }) : []

export function createStudioFields({ settings, now, connectors, log }: StudioFieldsOptions): OrderRunner<'fields'> {
  return async ({ order: { id, area, connection, work }, stopped, closing, leaving }) => {
    const over = AbortSignal.any([stopped, closing, leaving])
    const known = systemsForStudio(now, settings.areas.find((one) => one.id === area)!).find((one) => one.connection === connection)
    if (!known) {
      const row = now.of(area).all.find(({ name }) => name === connection)
      throw new OrderFailed('could_not_run', !row ? `The area "${area}" has no connection "${connection}".`
        : row.kind !== 'app' ? `The connection "${connection}" of the area "${area}" is no ready connection, so nobody can say which fields its system has.`
        : `Nobody can say which fields the connection "${connection}" of the area "${area}" has: each person signs in for themselves, or its records have the same fields in every company.`)
    }
    const asked = work.do === 'kinds' ? connectors.kindsOf(area, connection, null, over)
      : work.do === 'choices' ? connectors.choicesOf(area, connection, null, work, over)
      : connectors.fieldsOf(area, connection, null, work.kind, over)
    const answer = await asked.catch((error: unknown) => {
      if (over.aborted) throw new OrderLeft('The question about the fields was stopped, or this program ends.')
      throw error
    })
    // the order goes to the next program, or to nobody
    if (over.aborted) throw new OrderLeft('The question about the fields was stopped, or this program ends.')
    if (!answer.ok) throw new OrderFailed('could_not_run', upTo(answer.message, STUDIO_LINK_LIMITS.messageChars))
    const system = APPS[known.app]!.name
    const found = work.do === 'choices' ? choicesFor(system, work, answer.found as Choices) : 'fields' in answer.found ? fieldsFor(system, answer.found) : kindsFor(system, answer.found as Kinds)
    log.info('studio_fields', { order: id, area, connection, work: work.do, ...('kinds' in found ? { kinds: found.kinds.length + found.more } : 'choices' in found ? { of: found.of, choices: found.choices.length + found.more } : { fields: found.fields.length + found.more }) })
    return found
  }
}
type Kinds = Extract<Awaited<ReturnType<Connectors['kindsOf']>>, { ok: true }>['found']
type Choices = Extract<Awaited<ReturnType<Connectors['choicesOf']>>, { ok: true }>['found']
type Kind = Extract<Awaited<ReturnType<Connectors['fieldsOf']>>, { ok: true }>['found']

const upTo = (text: string, most: number): string => (text.length <= most ? text : `${startOf(text, most - 1)}…`)
/** As one line: a name comes from outside. */
const named = (text: string, orElse: string): string => upTo(text.replaceAll(/\s+/gu, ' ').trim() || orElse, L.name)
const isName = (text: string): boolean => text !== '' && text.length <= L.name

export function kindsFor(system: string, all: Kinds): CompanyKinds {
  // nobody can ask for one whose name is cut
  const kinds = all.filter(({ kind }) => isName(kind)).map(({ kind, title }) => ({ kind, title: named(title, kind) }))
  return { system, kinds: kinds.slice(0, L.kinds), more: Math.max(0, kinds.length - L.kinds) }
}

/** Word by word what Studio may hear, so that nothing else goes with it when a field gets something new. */
export function fieldsFor(system: string, { kind, title, fields: all }: Kind): CompanyFields {
  let room: number = L.allChoices
  const possible = all.filter(({ name }) => isName(name))
  const fields = possible.slice(0, L.fields).map(({ name, title: called, type, choices, to, most, isNeeded, isFixed, about }): CompanyField => {
    const whole = choices?.filter(({ value }) => value !== '' && value.length <= L.value)
    const some = whole?.slice(0, Math.min(L.choices, room))
    room -= some?.length ?? 0
    return {
      name, title: named(called, name), type,
      ...(some && { choices: some.map(({ value, title: words }) => ({ value, title: named(words, upTo(value, L.name)) })) }),
      ...(some && some.length < choices!.length && { hasMoreChoices: true as const }),
      ...(to && to.length > 0 && { to: to.slice(0, L.to).map((one) => named(one.kind, one.kind)) }),
      ...(most !== undefined && { most }), ...(isNeeded && { isNeeded }), ...(isFixed && { isFixed }),
      ...(about !== undefined && about.trim() !== '' && { about: upTo(about.trim(), L.about) }),
    }
  })
  return { system, kind, title: named(title, kind), fields, more: possible.length - fields.length }
}

export function choicesFor(system: string, { of, within }: Pick<CompanyChoices, 'of' | 'within'>, all: Choices): CompanyChoices {
  // a package cannot hold a longer one, and a cut one names something else
  const choices = all.filter(({ value }) => value !== '' && value.length <= L.value)
    .map(({ value, title, about }) => ({ value, title: named(title, upTo(value, L.name)), ...(about !== undefined && about.trim() !== '' && { about: upTo(about.replaceAll(/\s+/gu, ' ').trim(), L.about) }) }))
  return { system, of, within, choices: choices.slice(0, L.listed), more: Math.max(0, choices.length - L.listed) }
}
