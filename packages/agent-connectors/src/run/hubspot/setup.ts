/**
 * How the company has set up its records: the fields of a kind, and the stages through which a deal or a ticket goes.
 *
 * - https://developers.hubspot.com/docs/api-reference/latest/crm/properties/guide
 * - https://developers.hubspot.com/docs/api-reference/latest/crm/pipelines/guide
 *
 * Everybody there works with it, so a person says yes before each change. A field is known by its name for programs, which nobody can change: a new
 * one is found by it when an answer was lost.
 */
import { BadInput, ChangedThere } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { attemptAt, CLOCKS_MS, filled, inAnswer, isText } from '../common.ts'
import type { AppFunction } from '../index.ts'
import { quantityFrom } from '../money.ts'
import { kindOfProperty, objectOf, propertiesOf, type Property } from './kinds.ts'
import { type Asks, HUBSPOT_MARK, listOf, textOr } from './shared.ts'
import { percentOf } from './sums.ts'

const FIELDS = '/crm/properties/2026-09'
const PIPELINES = '/crm/pipelines/2026-09'

// ── Fields ────────────────────────────────────────────────────────────────────────────────────

/** Our words, with the type and the way to fill it in. */
const TYPES: Readonly<Record<string, readonly [type: string, fieldType: string]>> = {
  text: ['string', 'text'], long_text: ['string', 'textarea'], number: ['number', 'number'], yes_no: ['bool', 'booleancheckbox'], day: ['date', 'date'], time: ['datetime', 'date'],
  phone: ['string', 'phonenumber'], file: ['string', 'file'], choice: ['enumeration', 'select'], one_of: ['enumeration', 'radio'], choices: ['enumeration', 'checkbox'],
}
const typeOf = (one: Property): string => Object.entries(TYPES).find(([, [type, fieldType]]) => type === one.type && fieldType === one.fieldType)?.[0] ?? ({ text: 'text', decimal: 'number', boolean: 'yes_no', date: 'day', 'date-time': 'time', choice: 'choice', choices: 'choices' } as Record<string, string>)[kindOfProperty(one)] ?? 'other'
const fieldFrom = (one: Property): JsonObject => ({
  field: one.name, title: one.label, type: typeOf(one), group: textOr(one.groupName), about: textOr(one.description), isOwn: one.hubspotDefined !== true, isUnique: one.hasUniqueValue === true,
  isFixed: one.calculated === true || one.modificationMetadata?.readOnlyValue === true, choices: (one.options ?? []).map(({ value, label, hidden }) => ({ value, title: label, isHidden: hidden === true })),
})
const listFields: AppFunction = async (parts) => {
  const { input } = parts
  const words = isText(input.words) ? input.words.trim().toLowerCase().split(/\s+/) : []
  const all = await propertiesOf(parts, objectOf(input.object))
  return { fields: all.filter((one) => (input.onlyOwn !== true || one.hubspotDefined !== true) && words.every((word) => `${one.name} ${one.label} ${one.description ?? ''}`.toLowerCase().includes(word))).map(fieldFrom) }
}

/** A name for programs from what people read: "Größe (cm)" becomes "groesse_cm". */
export function nameFor(title: string): string {
  const plain = title.toLowerCase().replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue').replaceAll('ß', 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 100)
  return /^\d/.test(plain) ? `n_${plain}` : plain
}
interface Option { label: string; value: string; displayOrder: number; hidden: boolean; description?: string }
function optionsFrom(given: Json | undefined, after: readonly Option[] = []): Option[] {
  const all = [...after]
  for (const { value, title } of listOf<{ value?: string; title: string }>(given)) {
    const its = value?.trim() || title.trim()
    if (its.includes(';')) throw new BadInput(`The value of the choice "${title}" may have no ";" in it: HubSpot writes it between two choices.`)
    if (all.some((one) => one.value === its)) throw new BadInput(`The choice "${its}" stands there twice.`)
    all.push({ label: title.trim(), value: its, displayOrder: all.length, hidden: false })
  }
  return all
}
const fieldOf = async ({ ask }: Asks, object: string, field: string): Promise<Property | null> => {
  const { status, value } = await ask({ method: 'GET', path: `${FIELDS}/{object}/{field}` }, { object, field }, { takes: [404] })
  return status === 404 || (value as unknown as Property).archived === true ? null : (value as unknown as Property)
}
/** Each field stands in a group. Without one, the group in which HubSpot has its own first ones. */
async function groupFor({ ask }: Asks, object: string, asked: Json | undefined): Promise<string> {
  const { value } = await ask({ method: 'GET', path: `${FIELDS}/{object}/groups` }, { object })
  const all = (value as unknown as { results: Array<{ name: string; label: string; displayOrder?: number; archived?: boolean }> }).results.filter(({ archived }) => archived !== true)
  const found = isText(asked) ? all.find(({ name, label }) => name === asked.trim() || label?.toLowerCase() === asked.trim().toLowerCase()) : (all.find(({ name }) => /^[a-z_]*information$/.test(name)) ?? all[0])
  if (!found) throw new BadInput(isText(asked) ? `HubSpot has no group "${asked}" of fields here. There ${all.length === 1 ? 'is' : 'are'} ${all.flatMap(({ label }) => (isText(label) ? [`"${label}"`] : [])).slice(0, 10).join(', ')}.` : 'HubSpot has no group of fields for this kind of record.')
  return inAnswer(found.name, 'the name of the group')
}
const makeField: AppFunction = async (parts) => {
  const { input, ask } = parts
  const object = objectOf(input.object)
  const title = String(input.title).trim()
  const name = isText(input.field) ? input.field.trim() : nameFor(title)
  if (!/^[a-z][a-z0-9_]{0,99}$/.test(name)) throw new BadInput('The name of a field has small letters from a to z, digits and "_", and begins with a letter: "machine_number".')
  if (!/^[a-z][a-z0-9_]{0,99}$/.test(name)) throw new BadInput('The name for programs ("field") has small letters, digits and "_" only, and begins with a letter.')
  const kind = String(input.type ?? 'text')
  const hasChoices = kind === 'choice' || kind === 'choices' || kind === 'one_of'
  const options = optionsFrom(input.choices)
  if (hasChoices && options.length === 0) throw new BadInput('Say in "choices" what somebody can choose.')
  if (!hasChoices && options.length > 0) throw new BadInput(`A field of the type "${kind}" has no choices.`)
  if (input.isUnique === true && !['text', 'number', 'phone'].includes(kind)) throw new BadInput('Only a text or a number can be there once only.')
  if (await fieldOf(parts, object, name)) throw new BadInput(`There is a field "${name}" already. Change it, or give the new one another name in "field".`)
  const group = await groupFor(parts, object, input.group)
  const [type, fieldType] = TYPES[kind]!
  const { value } = await ask({ method: 'POST', path: `${FIELDS}/{object}`, body: '${input.property}' }, {
    object, property: { name, label: title, type, fieldType, groupName: group, formField: true, ...(isText(input.about) && { description: input.about }), ...(input.isUnique === true && { hasUniqueValue: true }), ...(kind === 'yes_no' ? { options: [{ label: 'Yes', value: 'true', displayOrder: 0, hidden: false }, { label: 'No', value: 'false', displayOrder: 1, hidden: false }] } : options.length > 0 && { options: options as unknown as Json }) },
  })
  return fieldFrom(value as unknown as Property)
}
/** Ours is the one with this name that is younger than the attempt. */
const madeField: AppFunction = async (parts) => {
  const { input, run } = parts
  const found = await fieldOf(parts, objectOf(input.object), isText(input.field) ? input.field.trim() : nameFor(String(input.title)))
  return { found: found && found.label === String(input.title).trim() && Date.parse(found.createdAt ?? '') >= Date.parse(attemptAt(run)) - CLOCKS_MS ? [fieldFrom(found)] : [] }
}
/** What the change makes of the field that is there. */
function changesFor(there: Property, input: JsonObject): JsonObject {
  const before = (there.options ?? []).map(({ label, value, displayOrder = 0, hidden = false, description }): Option => ({ label, value, displayOrder, hidden, ...(description && { description }) }))
  const [hide, show] = [new Set(listOf<string>(input.hideChoices)), new Set(listOf<string>(input.showChoices))]
  const names = new Map(listOf<{ value: string; title: string }>(input.renameChoices).map(({ value, title }) => [value, title.trim()]))
  const unknown = [...hide, ...show, ...names.keys()].find((one) => !before.some(({ value }) => value === one))
  if (unknown !== undefined) throw new BadInput(`"${there.name}" has no choice "${unknown}".`)
  const isAboutChoices = hide.size + show.size + names.size + listOf(input.addChoices).length > 0
  if (isAboutChoices && there.type !== 'enumeration') throw new BadInput(`"${there.name}" has no choices.`)
  // what is there already is no new choice: a call that comes a second time finds its own
  const added = listOf<{ value?: string; title: string }>(input.addChoices).filter(({ value, title }) => !before.some((one) => one.value === (value?.trim() || title.trim()) && one.label === title.trim()))
  const options = optionsFrom(added as unknown as Json, before.map((one) => ({ ...one, label: names.get(one.value) ?? one.label, hidden: hide.has(one.value) || (one.hidden && !show.has(one.value)) })))
  return { ...(isText(input.title) && { label: input.title.trim() }), ...(input.about !== undefined && { description: input.about ?? '' }), ...(isAboutChoices && { options: options as unknown as Json }) }
}
/** A company needs the field with our mark, and fields of HubSpot itself keep their shape. */
async function fieldToChange(parts: Asks, input: JsonObject): Promise<{ object: string; there: Property }> {
  const [object, name] = [objectOf(input.object), String(input.field).trim()]
  const there = await fieldOf(parts, object, name)
  if (!there) throw new BadInput(`"${object}" has no field "${name}". "list-fields" says which there are.`)
  if (name === HUBSPOT_MARK) throw new BadInput(`"${HUBSPOT_MARK}" keeps the agents from making something twice. An administrator of HubSpot changes it.`)
  if (there.hubspotDefined === true && there.modificationMetadata?.readOnlyDefinition === true) throw new BadInput(`"${there.label}" belongs to HubSpot itself, and nobody can change it.`)
  return { object, there }
}
const changeField: AppFunction = async (parts) => {
  const { input, ask, turn } = parts
  // all choices stand in the request, so two who add one at the same time would take that of the other away
  await turn(`field ${String(input.object)} ${String(input.field)}`)
  const { object, there } = await fieldToChange(parts, input)
  const changes = changesFor(there, input)
  if (Object.keys(changes).length === 0) throw new BadInput('Say what to change: the input has nothing beside the field.')
  const name = inAnswer(there.name, 'the name of the field')
  const again = await fieldOf(parts, object, name)
  if (JSON.stringify(again?.options ?? []) !== JSON.stringify(there.options ?? [])) throw new ChangedThere('Somebody is changing the choices of this field at the moment. Look at it again.')
  const { value } = await ask({ method: 'PATCH', path: `${FIELDS}/{object}/{field}`, body: '${input.changes}' }, { object, field: name, changes })
  return fieldFrom(value as unknown as Property)
}
const changedField: AppFunction = async (parts) => {
  const { there } = await fieldToChange(parts, parts.input)
  const wanted = changesFor(there, parts.input)
  const isSo = (wanted.label === undefined || wanted.label === there.label) && (wanted.description === undefined || wanted.description === (there.description ?? '')) &&
    (wanted.options === undefined || JSON.stringify((wanted.options as unknown as Option[]).map(({ label, value, hidden }) => [label, value, hidden])) === JSON.stringify((there.options ?? []).map(({ label, value, hidden = false }) => [label, value, hidden])))
  return { found: isSo ? [fieldFrom(there)] : [] }
}
const deleteField: AppFunction = async (parts) => {
  const { object, there } = await fieldToChange(parts, parts.input)
  if (there.hubspotDefined === true) throw new BadInput(`"${there.label}" belongs to HubSpot itself. Nobody can delete it.`)
  const field = inAnswer(there.name, 'the name of the field')
  await parts.ask({ method: 'DELETE', path: `${FIELDS}/{object}/{field}` }, { object, field })
  return { field }
}
const deletedField: AppFunction = async (parts) => {
  const name = String(parts.input.field).trim()
  return { found: (await fieldOf(parts, objectOf(parts.input.object), name)) === null ? [{ field: name }] : [] }
}

// ── Pipelines ─────────────────────────────────────────────────────────────────────────────────

interface Stage { id: string; label: string; displayOrder?: number; archived?: boolean; createdAt?: string; metadata?: { isClosed?: string; probability?: string; ticketState?: string } }
interface Pipeline { id: string; label: string; displayOrder?: number; archived?: boolean; stages: Stage[] }
export const inOrder = <T extends { displayOrder?: number; archived?: boolean }>(all: readonly T[]): T[] => all.filter(({ archived }) => archived !== true).sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
const isClosed = ({ metadata = {} }: Stage): boolean => metadata.isClosed === 'true' || metadata.ticketState === 'CLOSED' || metadata.probability === '0.0' || metadata.probability === '1.0'
/** "0.6" is how likely a deal is won. People say 60 percent. */
const percentIn = ({ metadata = {} }: Stage): string | null => (metadata.probability === undefined ? null : quantityFrom(Math.round(Number(metadata.probability) * 1_000) / 10))
const stageFrom = (pipeline: string, one: Stage): JsonObject => ({ pipeline, stage: one.id, title: one.label, isClosed: isClosed(one), percent: percentIn(one) })
export async function pipelinesOf({ ask }: Asks, object: string): Promise<Pipeline[]> {
  const { value } = await ask({ method: 'GET', path: `${PIPELINES}/{object}` }, { object })
  return inOrder((value as unknown as { results: Pipeline[] }).results)
}
const listPipelines: AppFunction = async (parts) =>
  ({ pipelines: (await pipelinesOf(parts, objectOf(parts.input.object))).map((one) => ({ pipeline: one.id, title: one.label, stages: inOrder(one.stages).map((stage) => { const { pipeline: _, ...its } = stageFrom(one.id, stage); return its }) })) })
async function pipelineIn(parts: Asks, input: JsonObject): Promise<{ object: string; pipeline: Pipeline }> {
  const object = objectOf(input.object)
  const all = await pipelinesOf(parts, object)
  const pipeline = isText(input.pipeline) ? all.find(({ id }) => id === input.pipeline) : all.length === 1 ? all[0] : undefined
  if (!pipeline) throw new BadInput(`${isText(input.pipeline) ? `HubSpot has no pipeline "${input.pipeline}" for ${object}` : 'Say in "pipeline" which one'}. There ${all.length === 1 ? 'is' : 'are'} ${all.flatMap(({ id, label }) => filled`"${label}" (${id})` ?? []).join(', ')}.`)
  return { object, pipeline }
}
function metadataFor(object: string, { percent, isClosed: closed }: JsonObject, isNew: boolean): JsonObject | undefined {
  if (object === 'deals') {
    if (closed !== undefined) throw new BadInput('A stage of deals is closed at 0 and at 100 percent. Say "percent".')
    if (percent === undefined && isNew) throw new BadInput('Say in "percent" how likely a deal of this stage is won.')
    return percent === undefined ? undefined : { probability: (Number(percentOf(percent, 'percent')) / 100).toFixed(3).replace(/(\.\d+?)0+$/, '$1') }
  }
  if (percent !== undefined) throw new BadInput('Only a stage of deals has a "percent".')
  if (object === 'tickets') return closed === undefined && !isNew ? undefined : { ticketState: closed === true ? 'CLOSED' : 'OPEN' }
  if (closed !== undefined) throw new BadInput('Only a stage of tickets says by itself whether it is closed.')
  return isNew ? {} : undefined
}
/** Its place behind another one, and those that have to move for it. Without one, it comes last. `null` as `after`: it comes first. */
function placeFor(stages: readonly Stage[], after: Json | undefined): { order: number; moved: Stage[] } {
  const all = inOrder(stages)
  const at = after === null ? 0 : after === undefined ? all.length : all.findIndex(({ id }) => id === after) + 1
  if (isText(after) && at === 0) throw new BadInput(`This pipeline has no stage "${after}".`)
  const before = at === 0 ? -1 : (all[at - 1]!.displayOrder ?? at - 1)
  const next = all[at]?.displayOrder
  if (next === undefined || next > before + 1) return { order: before + 1, moved: [] }
  // no room between the two: everything behind moves by one, the last one first, so that no two have the same place
  return { order: before + 1, moved: all.slice(at).reverse() }
}
const STAGE = `${PIPELINES}/{object}/{pipeline}/stages/{stage}`
const move = async ({ ask }: Asks, object: string, pipeline: string, stages: readonly Stage[]): Promise<void> => {
  for (const { id, displayOrder = 0 } of stages) await ask({ method: 'PATCH', path: STAGE, body: { displayOrder: '${input.order}' } }, { object, pipeline, stage: inAnswer(id, 'the number of a stage'), order: displayOrder + 1 }, { prepares: true })
}
const makeStage: AppFunction = async (parts) => {
  const { input, ask, turn } = parts
  await turn(`pipeline ${String(input.object)} ${String(input.pipeline ?? '')}`)
  const { object, pipeline } = await pipelineIn(parts, input)
  const title = String(input.title).trim()
  if (inOrder(pipeline.stages).some(({ label }) => label.toLowerCase() === title.toLowerCase())) throw new BadInput(`"${pipeline.label}" has a stage "${title}" already.`)
  const metadata = metadataFor(object, input, true)!
  const { order, moved } = placeFor(pipeline.stages, input.after)
  await move(parts, object, pipeline.id, moved)
  const { value } = await ask({ method: 'POST', path: `${PIPELINES}/{object}/{pipeline}/stages`, body: { label: '${input.title}', displayOrder: '${input.order}', metadata: '${input.metadata}' } }, { object, pipeline: pipeline.id, title, order, metadata })
  return stageFrom(pipeline.id, value as unknown as Stage)
}
const madeStage: AppFunction = async (parts) => {
  const { input, run } = parts
  const { pipeline } = await pipelineIn(parts, input)
  const found = inOrder(pipeline.stages).find(({ label, createdAt }) => label === String(input.title).trim() && Date.parse(createdAt ?? '') >= Date.parse(attemptAt(run)) - CLOCKS_MS)
  return { found: found ? [stageFrom(pipeline.id, found)] : [] }
}
const stageIn = async (parts: Asks, input: JsonObject): Promise<{ object: string; pipeline: Pipeline; stage: Stage }> => {
  const { object, pipeline } = await pipelineIn(parts, input)
  const stage = inOrder(pipeline.stages).find(({ id }) => id === input.stage)
  if (!stage) throw new BadInput(`"${pipeline.label}" has no stage "${String(input.stage)}". "list-pipelines" says which there are.`)
  return { object, pipeline, stage }
}
const changeStage: AppFunction = async (parts) => {
  const { input, ask, turn } = parts
  await turn(`pipeline ${String(input.object)} ${String(input.pipeline ?? '')}`)
  const { object, pipeline, stage } = await stageIn(parts, input)
  const metadata = metadataFor(object, input, false)
  const others = pipeline.stages.filter(({ id }) => id !== stage.id)
  const place = input.after === undefined ? null : placeFor(others, input.after)
  const changes = { ...(isText(input.title) && { label: input.title.trim() }), ...(metadata && { metadata }), ...(place && { displayOrder: place.order }) }
  if (Object.keys(changes).length === 0) throw new BadInput('Say what to change: the input has nothing beside the stage.')
  await move(parts, object, pipeline.id, place?.moved ?? [])
  const { value } = await ask({ method: 'PATCH', path: STAGE, body: '${input.changes}' }, { object, pipeline: pipeline.id, stage: stage.id, changes })
  return stageFrom(pipeline.id, value as unknown as Stage)
}
const changedStage: AppFunction = async (parts) => {
  const { input } = parts
  const { object, pipeline, stage } = await stageIn(parts, input)
  const metadata = metadataFor(object, input, false) as Stage['metadata'] | undefined
  const all = inOrder(pipeline.stages).map(({ id }) => id)
  const at = all.indexOf(stage.id)
  const isSo = (!isText(input.title) || input.title.trim() === stage.label) && (metadata?.probability === undefined || Number(metadata.probability) === Number(stage.metadata?.probability)) &&
    (metadata?.ticketState === undefined || metadata.ticketState === stage.metadata?.ticketState) && (input.after === undefined || (input.after === null ? at === 0 : all[at - 1] === input.after))
  return { found: isSo ? [stageFrom(pipeline.id, stage)] : [] }
}
const deleteStage: AppFunction = async (parts) => {
  const { object, pipeline, stage } = await stageIn(parts, parts.input)
  // HubSpot itself says no while a record stands in it
  await parts.ask({ method: 'DELETE', path: STAGE, query: { validateReferencesBeforeDelete: true } }, { object, pipeline: pipeline.id, stage: stage.id })
  return { stage: stage.id }
}
const deletedStage: AppFunction = async (parts) => {
  const { pipeline } = await pipelineIn(parts, parts.input)
  return { found: inOrder(pipeline.stages).some(({ id }) => id === parts.input.stage) ? [] : [{ stage: String(parts.input.stage) }] }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'list-fields': listFields, 'make-field': makeField, 'made-field': madeField, 'change-field': changeField, 'changed-field': changedField, 'delete-field': deleteField, 'deleted-field': deletedField,
  'list-pipelines': listPipelines, 'make-stage': makeStage, 'made-stage': madeStage, 'change-stage': changeStage, 'changed-stage': changedStage, 'delete-stage': deleteStage, 'deleted-stage': deletedStage,
}
