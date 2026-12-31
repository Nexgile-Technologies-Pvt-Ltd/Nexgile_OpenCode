/** What there is to choose from, so that nobody has to know a number of HubSpot. */
import type { Json, JsonObject } from '../../json.ts'
import { inAnswer, isText } from '../common.ts'
import type { Choice, ChoiceReader, PrepareParts } from '../index.ts'
import { quantityFrom } from '../money.ts'
import { formsOf } from './around.ts'
import { FIELDS, objectOf } from './kinds.ts'
import { campaigns } from './marketing.ts'
import { taxRates, templatesOf } from './offers.ts'
import { inOrder, pipelinesOf } from './setup.ts'
import { QUESTION } from './shared.ts'

const MOST = 500
const LISTS_AT_ONCE = 100
const silent = (parts: Pick<PrepareParts, 'ask'>): Pick<PrepareParts, 'ask' | 'note'> => ({ ...parts, note: () => undefined })

async function lists({ ask }: Pick<PrepareParts, 'ask'>): Promise<Choice[]> {
  const found: Choice[] = []
  for (let offset = 0; found.length < MOST;) {
    const { value } = await ask({ method: 'POST', path: '/crm/lists/2026-09/search', body: { processingTypes: ['MANUAL', 'DYNAMIC', 'SNAPSHOT'], additionalProperties: ['hs_list_size'], offset: '${input.offset}', count: LISTS_AT_ONCE, listIds: [] } }, { offset } as JsonObject, QUESTION)
    const { lists: some, hasMore, offset: next } = value as unknown as { lists: Array<{ listId: string; name: string; additionalProperties?: Record<string, string> }>; hasMore: boolean; offset: number }
    found.push(...some.map(({ listId, name, additionalProperties: more }) => ({ value: String(inAnswer(listId, 'the number of a list')), title: name ?? String(listId), ...(more?.hs_list_size && { about: `${more.hs_list_size} records` }) })))
    if (!hasMore || some.length === 0) break
    offset = next > offset ? next : offset + some.length
  }
  return found
}
/** Contacts, companies, deals and tickets first, and then the company's own. */
const kinds: ChoiceReader = async (parts) => (await FIELDS.kinds!(parts)).map(({ kind, title }) => ({ value: kind, title }))
const pipelines: ChoiceReader = async ({ within, ...parts }) => (await pipelinesOf(parts, objectOf(within.kind as Json))).map(({ id, label }) => ({ value: id, title: label }))
const stages: ChoiceReader = async ({ within, ...parts }) => (await pipelinesOf(parts, objectOf(within.kind as Json))).filter(({ id }) => within.pipeline === undefined || id === within.pipeline)
  .flatMap(({ label: about, stages: its }) => inOrder(its).map(({ id, label }) => ({ value: id, title: label, about })))

export const CHOICES: Readonly<Record<string, ChoiceReader>> = {
  kind: kinds, pipeline: pipelines, stage: stages, list: lists,
  form: async (parts) => (await formsOf(parts, MOST)).map(({ id, name }) => ({ value: id, title: name })),
  campaign: async (parts) => (await campaigns(parts, { sort: '-createdAt' }, MOST)).map(({ id, properties }) => ({ value: id, title: properties.hs_name ?? id })),
  'quote-template': async (parts) => (await templatesOf(silent(parts), MOST)).map(({ id, properties }) => ({ value: id, title: properties.hs_name ?? id })),
  'tax-rate': async (parts) => (await taxRates(parts)).filter(({ id, name, active }) => active && isText(name) && (id ?? null) !== null).map(({ id, name, percentageRate }) => ({ value: String(id), title: `${name} (${quantityFrom(percentageRate) ?? '0'} %)` })),
}
