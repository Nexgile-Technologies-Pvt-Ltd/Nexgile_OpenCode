/**
 * Campaigns and who is in them. A person is in a campaign once, and each campaign has states of its own, some of which count as an answer.
 *
 * - https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_campaignmember.htm
 * - https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_campaignmemberstatus.htm
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { inAnswer, isText } from '../common.ts'
import type { AppFunction, FunctionParts, Prepare, PrepareParts } from '../index.ts'
import { many, noneDone, type Result } from './many.ts'
import { peopleIn, type Somebody } from './people.ts'
import { among, asked, CAMPAIGN, changed, changes, deleted, found, idOf, isSameId, like, listOf, made, quoted, readWithMoney, rowsOf } from './records.ts'

interface State { state: string; isAnswer: boolean; isUsual: boolean }
async function statesOf(parts: Pick<PrepareParts, 'ask'>, campaign: string): Promise<State[]> {
  const all = await rowsOf(parts, `SELECT Label, HasResponded, IsDefault FROM CampaignMemberStatus WHERE CampaignId = ${quoted(campaign)} ORDER BY SortOrder ASC`)
  // every campaign has some, so Salesforce says that this one is not there
  if (all.length === 0) await parts.ask({ method: 'GET', path: '/sobjects/Campaign/{campaign}', query: { fields: 'Id' } }, { campaign })
  return all.flatMap(({ Label, HasResponded, IsDefault }) => (isText(Label) ? [{ state: Label, isAnswer: HasResponded === true, isUsual: IsDefault === true }] : []))
}
function stateIn(states: readonly State[], asked: Json | undefined): string | null {
  if (!isText(asked)) return null
  const one = states.find(({ state }) => state === asked) ?? states.find(({ state }) => state.toLowerCase() === asked.trim().toLowerCase())
  // Salesforce would take the word and count it for nothing
  if (!one) throw new BadInput(`This campaign has no state ${JSON.stringify(startOf(asked, 40))}. It has ${states.map(({ state }) => `"${state}"`).join(', ')}.`)
  return one.state
}

const readCampaign: AppFunction = async (parts) => {
  const one = (await readWithMoney(CAMPAIGN)(parts)) as JsonObject
  return { ...one, states: (await statesOf(parts, String(inAnswer(one.Id, 'the number of the campaign')))) as unknown as Json }
}

interface Member { id: string; person: string; state: string | null }
/** Those of the people who are in it. A lead that has become a customer stands there with both numbers. */
async function membersOf(parts: Pick<FunctionParts, 'ask'>, campaign: string, people: readonly Pick<Somebody, 'id' | 'kind'>[]): Promise<Member[]> {
  const ids = (kind: Somebody['kind']) => people.filter((one) => one.kind === kind).map(({ id }) => id)
  const ways = [['ContactId', ids('Contact')], ['LeadId', ids('Lead')]] as const
  const rows = await rowsOf(parts, `SELECT Id, ContactId, LeadId, Status FROM CampaignMember WHERE CampaignId = ${quoted(campaign)} AND (${ways.filter(([, some]) => some.length > 0).map(([field, some]) => among(field, some)).join(' OR ')})`)
  return people.flatMap(({ id, kind }) => {
    const row = rows.find((one) => isSameId(one[`${kind}Id`], id))
    return row ? [{ id: String(inAnswer(row.Id, 'the number under which somebody is in the campaign')), person: id, state: isText(row.Status) ? row.Status : null }] : []
  })
}
type Refused = { person: string; name: string | null; why: string }
const refusedOf = (people: readonly Somebody[], results: readonly Result[]): Refused[] => results.flatMap(({ isDone, why }, at) => (isDone ? [] : [{ person: people[at]!.id, name: people[at]!.name, why }]))
const notThere = (missing: readonly string[]): Refused[] => missing.map((person) => ({ person, name: null, why: 'There is no such contact or lead, or the account of the connection may not see it.' }))

/**
 * Which state each one had before the first try is written down, so that a second one knows what it has done itself: nobody is said to have been there
 * who came with this very action, and nobody to have had the state that it has given them. Salesforce keeps none of that. The numbers of 200 people
 * would be too long to write down, so each stands there with their place in the input.
 */
type Before = ReadonlyMap<string, string | null>
const NO_STATE = ''
async function beforeIn({ known, writeDown }: Pick<FunctionParts, 'known' | 'writeDown'>, ids: readonly string[], now: readonly Member[]): Promise<Before> {
  if (known) return new Map(Object.entries(known.states as Record<string, number[]>).flatMap(([state, all]) => all.map((at) => [ids[at]!, state === NO_STATE ? null : state] as const)))
  const before = new Map(now.map(({ person, state }) => [person, state]))
  const states: Record<string, number[]> = {}
  for (const [at, id] of ids.entries()) if (before.has(id)) (states[before.get(id) ?? NO_STATE] ??= []).push(at)
  await writeDown({ states })
  return before
}

const addPeople: AppFunction = async (parts) => {
  const { input } = parts
  const campaign = idOf(input.campaign, 'campaign')
  const [state, { ids, there, missing }] = [stateIn(await statesOf(parts, campaign), input.state), await peopleIn(parts, input.people, 'people')]
  if (there.length === 0) throw new BadInput('None of these contacts and leads is there, or the account of the connection may not see them.')
  const now = await membersOf(parts, campaign, there)
  const before = await beforeIn(parts, ids, now)
  const isIn = new Set(now.map(({ person }) => person))
  const gone = there.filter(({ id, isConverted }) => isConverted && !isIn.has(id))
  const wanted = there.filter(({ id, isConverted }) => !isConverted && !isIn.has(id))
  const results = await many(parts, 'POST', wanted.map(({ id, kind }) => ({ attributes: { type: 'CampaignMember' }, CampaignId: campaign, [`${kind}Id`]: id, ...(state !== null && { Status: state }) })))
  // somebody else was faster in this very moment
  const isDouble = (one: Result): boolean => one.code === 'DUPLICATE_VALUE'
  const others = results.map((one) => (isDouble(one) ? { ...one, isDone: true } : one))
  if (isIn.size === 0 && missing.length + gone.length === 0) noneDone(others)
  const added = new Set([...wanted.filter((_, at) => results[at]!.isDone).map(({ id }) => id), ...now.filter(({ person }) => !before.has(person)).map(({ person }) => person)])
  const doubles = wanted.filter((_, at) => isDouble(results[at]!)).map(({ id }) => id)
  return {
    campaign, people: there.filter(({ id }) => added.has(id)).map(({ id }) => id), wereThere: there.filter(({ id }) => before.has(id) || doubles.includes(id)).map(({ id }) => id),
    refused: [...refusedOf(wanted, others), ...gone.map(({ id, name }) => ({ person: id, name, why: 'This lead has become a customer already. Take the contact.' })), ...notThere(missing)],
  }
}

const changeState: AppFunction = async (parts) => {
  const { input } = parts
  const campaign = idOf(input.campaign, 'campaign')
  const state = stateIn(await statesOf(parts, campaign), input.state)
  if (state === null) throw new BadInput('"state" is missing.')
  const { ids, there, missing } = await peopleIn(parts, input.people, 'people')
  const now = there.length === 0 ? [] : await membersOf(parts, campaign, there)
  if (now.length === 0) throw new BadInput('None of these people is in this campaign.')
  const before = await beforeIn(parts, ids, now)
  const wanted = now.filter((one) => one.state !== state)
  const results = await many(parts, 'PATCH', wanted.map(({ id }) => ({ attributes: { type: 'CampaignMember' }, id, Status: state })))
  if (wanted.length === now.length) noneDone(results)
  const nameOf = new Map(there.map(({ id, name }) => [id, name]))
  const failed = new Map(wanted.flatMap(({ person }, at) => (results[at]!.isDone ? [] : [[person, results[at]!.why]])))
  return {
    campaign, state,
    changed: now.filter(({ person }) => !failed.has(person) && before.get(person) !== state).map(({ person }) => ({ person, before: before.get(person) ?? null })),
    hadIt: now.filter(({ person }) => before.get(person) === state).map(({ person }) => person),
    refused: [...[...failed].map(([person, why]) => ({ person, name: nameOf.get(person)!, why })), ...there.filter(({ id }) => !now.some(({ person }) => person === id)).map(({ id, name }) => ({ person: id, name, why: 'Not in this campaign.' })), ...notThere(missing)],
  }
}
const takeOut: AppFunction = async (parts) => {
  const { input } = parts
  const campaign = idOf(input.campaign, 'campaign')
  await statesOf(parts, campaign)
  // taking back an action that has put nobody in has nothing to do
  if (listOf<Json>(input.people).length === 0) return { campaign, takenOut: [], wereNot: [], refused: [] }
  const { ids, there, missing } = await peopleIn(parts, input.people, 'people')
  const now = there.length === 0 ? [] : await membersOf(parts, campaign, there)
  const before = await beforeIn(parts, ids, now)
  const results = (await many(parts, 'DELETE', now.map(({ id }) => id))).map((one) => (one.code === 'ENTITY_IS_DELETED' ? { ...one, isDone: true } : one))
  if (now.length === before.size) noneDone(results)
  const stays = new Set(now.filter((_, at) => !results[at]!.isDone).map(({ person }) => person))
  const people = now.map(({ person }) => there.find(({ id }) => id === person)!)
  return {
    campaign, takenOut: there.filter(({ id }) => before.has(id) && !stays.has(id)).map(({ id }) => ({ person: id, before: before.get(id) ?? null })),
    wereNot: [...there.filter(({ id }) => !before.has(id)).map(({ id }) => id), ...missing], refused: refusedOf(people, results),
  }
}

const people: AppFunction = async (parts) => {
  const { input, limit } = parts
  const campaign = idOf(input.campaign, 'campaign')
  const where = [`CampaignId = ${quoted(campaign)}`]
  if (isText(input.state)) where.push(`Status = ${quoted(stateIn(await statesOf(parts, campaign), input.state)!)}`)
  if (typeof input.hasAnswered === 'boolean') where.push(`HasResponded = ${input.hasAnswered}`)
  if (typeof input.wantsNoMail === 'boolean') where.push(`HasOptedOutOfEmail = ${input.wantsNoMail}`)
  if (isText(input.words)) where.push(...input.words.trim().split(/\s+/).slice(0, 20).map((word) => `Name LIKE ${like(word)}`))
  const wanted = ['ContactId', 'LeadId', 'Name', 'Email', 'CompanyOrAccount', 'Status', 'HasResponded', 'FirstRespondedDate', 'HasOptedOutOfEmail', 'CreatedDate']
  const seen = new Set((await parts.fields('CampaignMember')).fields.map(({ name }) => name))
  const rows = await rowsOf(parts, asked(['Id', ...wanted.filter((name) => seen.has(name))], 'CampaignMember', where, ` ORDER BY CreatedDate ASC, Id ASC LIMIT ${limit + 1}`))
  // nobody is in it, or there is no such campaign
  if (rows.length === 0) await statesOf(parts, campaign)
  return { found: rows.map(({ Id: _, ContactId, LeadId, ...one }) => ({ ...one, Person: ContactId ?? LeadId ?? null, Kind: ContactId ? 'contact' : 'lead' })) }
}

export const PREPARE: Readonly<Record<string, Prepare>> = {
  'make-campaign': made(CAMPAIGN), 'change-campaign': async (parts) => ({ ...(await changes(CAMPAIGN, parts)) }),
}
export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-campaigns': found(CAMPAIGN), 'read-campaign': readCampaign, 'changed-campaign': changed(CAMPAIGN), 'deleted-campaign': deleted('Campaign', 'campaign'),
  'people-in-campaign': people, 'add-to-campaign': addPeople, 'change-state-in-campaign': changeState, 'take-out-of-campaign': takeOut,
}
