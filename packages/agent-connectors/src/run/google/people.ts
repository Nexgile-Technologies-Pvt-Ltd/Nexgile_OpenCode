/** Google contacts: https://developers.google.com/people/api/rest */
import type { Json, JsonObject } from '../../json.ts'
import type { AppFunction } from '../index.ts'
import { got, refusalIn } from '../asking.ts'
import { listed } from './common.ts'

interface Person {
  resourceName: string
  names?: Array<{ displayName?: string }>
  emailAddresses?: Array<{ value?: string }>
  phoneNumbers?: Array<{ value?: string }>
  organizations?: Array<{ name?: string; title?: string; department?: string }>
}
const FIELDS = 'names,emailAddresses,phoneNumbers,organizations'

function shown({ resourceName, names = [], emailAddresses = [], phoneNumbers = [], organizations: [work] = [] }: Person, isColleague: boolean): JsonObject {
  const values = (all: Array<{ value?: string }>): Json[] => [...new Set(all.flatMap(({ value }) => (value ? [value] : [])))]
  return { person: resourceName, name: names[0]?.displayName ?? '', mails: values(emailAddresses), phones: values(phoneNumbers), company: work?.name ?? null, jobTitle: work?.title ?? null, department: work?.department ?? null, isColleague }
}

/** Those of the company first, and then the own contacts who are not among them. */
const findPeople: AppFunction = async (parts) => {
  const query = String(parts.input.words).trim()
  // Google wants an empty question first: it makes its search ready then, and finds contacts of today too
  // (https://developers.google.com/people/v1/contacts#search_the_users_contacts)
  await got(parts, '/people:searchContacts', { at: 'people', query: { query: '', pageSize: 1, readMask: 'names' } })
  const { results = [] } = (await got(parts, '/people:searchContacts', { at: 'people', query: { query, pageSize: 30, readMask: FIELDS } })) as unknown as { results?: Array<{ person: Person }> }
  const colleagues = await colleaguesFor(parts, query)
  const known = new Set(colleagues.flatMap(({ emailAddresses = [] }) => emailAddresses.map(({ value }) => value?.toLowerCase())))
  const others = results.map(({ person }) => person).filter(({ emailAddresses = [] }) => !emailAddresses.some(({ value }) => known.has(value?.toLowerCase())))
  if (results.length >= 30) parts.note('Google gives at most 30 of the own contacts. Search with more of the name to see others.')
  return { people: [...colleagues.map((one) => shown(one, true)), ...others.map((one) => shown(one, false))] }
}

/** Not every account has a company around it, and not every company shows its people. Then the own contacts are all there is. */
async function colleaguesFor(parts: Parameters<AppFunction>[0], query: string): Promise<Person[]> {
  const sources = ['DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE', 'DIRECTORY_SOURCE_TYPE_DOMAIN_CONTACT']
  try {
    return (await listed<Person>(parts, '/people:searchDirectoryPeople', 'people', parts.limit + 1, { at: 'people', query: { query, sources, readMask: FIELDS }, page: 500 })).all
  } catch (error) {
    if (refusalIn(error) !== 'not_allowed') throw error
    parts.note('Google does not show the directory of the company to this account, so only its own contacts were looked through.')
    return []
  }
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'find-people': findPeople }
