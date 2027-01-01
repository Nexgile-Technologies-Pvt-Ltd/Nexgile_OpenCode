/**
 * A lead becomes a customer: who it could be already, and the step itself, which nobody can take back.
 *
 * - https://developer.salesforce.com/docs/atlas.en-us.api.meta/api/sforce_api_calls_convertlead.htm
 *
 * Salesforce makes a new company and a new contact unless somebody names those that are there. So we look first, and make no second ones by mistake.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, ChangedThere, NotAllowed, NotDone, NotYet } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { filled, inAnswer, isText, stillComing } from '../common.ts'
import type { AppFunction, Prepare, PrepareParts } from '../index.ts'
import type { Show, ShownBefore } from '../shown.ts'
import { seenOf } from './letters.ts'
import { among, asked, BEFORE_MS, fieldIn, idOf, isSameId, type Kind, like, news, quoted, rowsOf, TIMES } from './records.ts'

type Parts = Pick<PrepareParts, 'ask' | 'fields' | 'input'>
const textOf = (value: Json | undefined): string => (isText(value) ? value.trim() : '')
const nameIn = (row: JsonObject, name: string): string | null => { const inner = row[name] as JsonObject | null | undefined; return isText(inner?.Name) ? inner.Name : null }

const OF_LEAD = ['Id', 'Name', 'Company', 'Email', 'Phone', 'Status', 'OwnerId', 'IsConverted', 'ConvertedAccountId', 'ConvertedContactId', 'ConvertedOpportunityId']
async function leadAt(parts: Parts): Promise<JsonObject> {
  const id = idOf(parts.input.lead, 'lead')
  const [row] = await rowsOf(parts, asked([...(await seenOf(parts, 'Lead', OF_LEAD)), 'Owner.Name'], 'Lead', [`Id = ${quoted(id)}`], ''))
  if (row) return row
  await parts.ask({ method: 'GET', path: '/sobjects/Lead/{id}', query: { fields: 'Id' } }, { id })
  throw new TypeError('a lead that is there and cannot be found')
}

// ── Who it could be ─────────────────────────────────────────────────────────────────────────

/** What stands behind the name of a company in the register, and not in what people call it. */
const LEGAL_FORMS = new Set(['gmbh', 'mbh', 'ag', 'kg', 'kgaa', 'ohg', 'gbr', 'ug', 'ev', 'eg', 'se', 'co', 'inc', 'llc', 'llp', 'lp', 'ltd', 'limited', 'plc', 'corp', 'corporation', 'company', 'sa', 'sas', 'sarl', 'sl', 'srl', 'spa', 'bv', 'nv', 'ab', 'as', 'aps', 'oy', 'oyj', 'pty', 'pte', 'and', 'und', 'the'])
const wordsOf = (name: string): string[] => name.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '' && !LEGAL_FORMS.has(word.toLowerCase()))
/** "Vogel & Co. KG" and "VOGEL" are the same one, and so are "Müller" and "Muller". */
export const coreOf = (name: string): string => wordsOf(name).join(' ').normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase()
/** Mail addresses there belong to people, and say nothing about where they work. */
const MAIL_FOR_ALL = /^(?:(?:gmail|googlemail|gmx|web|t-online|freenet|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|mac|aol|proton|protonmail|posteo|mailbox|mail|qq|163|126)\.[a-z.]{2,6}|pm\.me)$/
export function companyDomain(mail: string): string | null {
  const domain = mail.split('@').at(-1)!.toLowerCase()
  return !mail.includes('@') || MAIL_FOR_ALL.test(domain) ? null : domain
}
function hostOf(website: string): string | null {
  try { return new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`).hostname.replace(/^www\./, '').toLowerCase() } catch { return null }
}

type Because = 'mail' | 'phone' | 'name' | 'website' | 'contact'
/** `isSure`: it would be a second one if a new one were made. Without it, somebody may want to have a look. */
interface Match { id: string; name: string; because: Because[]; isSure: boolean }
interface ContactThere extends Match { mail: string | null; phone: string | null; company: string | null; companyName: string | null }
interface CompanyThere extends Match { website: string | null; city: string | null }
interface Matches { companies: CompanyThere[]; contacts: ContactThere[] }
const MOST_LOOKED_AT = 200
const surest = <T extends Match>(all: T[]): T[] => all.sort((a, b) => Number(b.isSure) - Number(a.isSure) || b.because.length - a.because.length).slice(0, 10)

async function matchesOf(parts: Parts, lead: JsonObject): Promise<Matches> {
  const [name, company, mail, phone] = [textOf(lead.Name), textOf(lead.Company), textOf(lead.Email), textOf(lead.Phone)]
  const core = coreOf(company)
  const ofContact = await seenOf(parts, 'Contact', ['Id', 'Name', 'Email', 'Phone', 'AccountId'])
  const whether = [['Email', mail], ['Name', name], ['Phone', phone]].flatMap(([field, value]) => (value === '' || !ofContact.includes(field!) ? [] : [`${field} = ${quoted(value!)}`]))
  const people = whether.length === 0 ? [] : await rowsOf(parts, asked([...ofContact, 'Account.Name'], 'Contact', [`(${whether.join(' OR ')})`], ` ORDER BY CreatedDate ASC, Id ASC LIMIT ${MOST_LOOKED_AT}`))
  const contacts = surest(people.map((row): ContactThere => {
    const companyName = nameIn(row, 'Account')
    const because = ([['mail', mail !== '' && textOf(row.Email).toLowerCase() === mail.toLowerCase()], ['phone', phone !== '' && textOf(row.Phone) === phone], ['name', textOf(row.Name).toLowerCase() === name.toLowerCase()]] as const).flatMap(([why, isSo]) => (isSo ? [why] : []))
    const isThere = companyName !== null && core !== '' && coreOf(companyName) === core
    return { id: String(inAnswer(row.Id, 'the number of a contact')), name: textOf(row.Name), mail: textOf(row.Email) || null, phone: textOf(row.Phone) || null, company: textOf(row.AccountId) || null, companyName, because, isSure: because.includes('mail') || (because.includes('name') && (isThere || because.includes('phone'))) }
  }))
  const domain = companyDomain(mail)
  const ofCompany = await seenOf(parts, 'Account', ['Id', 'Name', 'Website', 'Phone', 'BillingCity'])
  const theirs = [...new Set(contacts.flatMap(({ isSure, company: id }) => (isSure && id !== null ? [id] : [])))]
  const either = [
    ...(company === '' ? [] : core === '' ? [`Name = ${quoted(company)}`] : [`(${wordsOf(company).slice(0, 5).map((word) => `Name LIKE ${like(word)}`).join(' AND ')})`]),
    ...(domain !== null && ofCompany.includes('Website') ? [`Website LIKE ${like(domain)}`] : []), ...(phone !== '' && ofCompany.includes('Phone') ? [`Phone = ${quoted(phone)}`] : []), ...(theirs.length > 0 ? [among('Id', theirs)] : []),
  ]
  const firms = either.length === 0 ? [] : await rowsOf(parts, asked(ofCompany, 'Account', [`(${either.join(' OR ')})`], ` ORDER BY CreatedDate ASC, Id ASC LIMIT ${MOST_LOOKED_AT}`))
  const companies = surest(firms.flatMap((row): CompanyThere[] => {
    const host = isText(row.Website) ? hostOf(row.Website) : null
    const because = ([
      ['name', company !== '' && (textOf(row.Name).toLowerCase() === company.toLowerCase() || (core !== '' && coreOf(textOf(row.Name)) === core))], ['website', domain !== null && host !== null && (host === domain || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`))],
      ['contact', theirs.some((id) => isSameId(id, String(row.Id)))], ['phone', phone !== '' && textOf(row.Phone) === phone],
    ] as const).flatMap(([why, isSo]) => (isSo ? [why] : []))
    // its name only begins like that, or has these words in it: "Kunde" is not "Kunde und Partner"
    return because.length === 0 ? [] : [{ id: String(inAnswer(row.Id, 'the number of a company')), name: textOf(row.Name), website: textOf(row.Website) || null, city: textOf(row.BillingCity) || null, because, isSure: because.some((why) => why !== 'phone') }]
  }))
  return { companies, contacts }
}
async function statesAfter(parts: Parts): Promise<string[]> {
  return (await rowsOf(parts, 'SELECT MasterLabel FROM LeadStatus WHERE IsConverted = true ORDER BY SortOrder ASC')).flatMap(({ MasterLabel }) => (isText(MasterLabel) ? [MasterLabel] : []))
}

/** Reads only, and proposes. */
const findCustomer: AppFunction = async (parts) => {
  const lead = await leadAt(parts)
  const { companies, contacts } = await matchesOf(parts, lead)
  const sure = companies.filter(({ isSure }) => isSure).map(({ id }) => id)
  const deals = sure.length === 0 ? [] : await rowsOf(parts, asked([...(await seenOf(parts, 'Opportunity', ['Id', 'Name', 'StageName', 'CloseDate', 'AccountId']))], 'Opportunity', [among('AccountId', sure), 'IsClosed = false'], ' ORDER BY CloseDate ASC, Id ASC LIMIT 20'))
  return {
    lead: lead.Id!, name: textOf(lead.Name), isConverted: lead.IsConverted === true, states: await statesAfter(parts),
    companies: companies.map(({ id, ...one }) => ({ company: id, ...one })), contacts: contacts.map(({ id, ...one }) => ({ contact: id, ...one })),
    deals: deals.map((row) => ({ opportunity: row.Id!, name: textOf(row.Name), stage: textOf(row.StageName), closesOn: row.CloseDate ?? null, company: row.AccountId ?? null })),
  } as unknown as Json
}

// ── The step itself ─────────────────────────────────────────────────────────────────────────

/** What Salesforce is asked for, by its own names. A person sees the names behind it, and exactly this is what goes out. */
interface Turn { leadId: string; convertedStatus: string; accountId?: string; contactId?: string; opportunityId?: string; opportunityName?: string; doNotCreateOpportunity?: true; ownerId: string; sendNotificationEmail?: true }
const SAME = { mail: 'the same mail address', phone: 'the same phone number', name: 'the same name', website: 'the website of this mail address', contact: 'this contact' } as const
const proposed = (what: string, all: readonly Match[]): string => all.slice(0, 3).map(({ id, name, because }) => `the ${what} "${name}" (${id}) with ${because.map((one) => SAME[one]).join(' and ')}`).join(', and ')

async function rowAt(parts: Parts, kind: string, id: string, columns: readonly string[]): Promise<JsonObject> {
  const [row] = await rowsOf(parts, asked([...columns], kind, [`Id = ${quoted(id)}`], ''))
  if (row) return row
  await parts.ask({ method: 'GET', path: '/sobjects/{kind}/{id}', query: { fields: 'Id' } }, { kind, id })
  throw new TypeError('a record that is there and cannot be found')
}
async function turnOf(parts: Parts, lead: JsonObject): Promise<{ turn: Turn; takes: string[]; makes: string[]; owner: string }> {
  const { input } = parts
  const [name, company] = [textOf(lead.Name), textOf(lead.Company)]
  if (lead.IsConverted === true) throw new BadInput(`"${name}" is a customer already${filled`: the contact ${lead.ConvertedContactId} of the company ${lead.ConvertedAccountId}` ?? ''}.`)
  if (input.withoutOpportunity === true && (input.opportunity !== undefined || input.opportunityName !== undefined)) throw new BadInput('"withoutOpportunity" says that there is no deal, and the input names one.')
  if (input.opportunity !== undefined && input.opportunityName !== undefined) throw new BadInput('Say either "opportunity", for a deal that is there, or "opportunityName", for a new one.')
  for (const [one, other] of [['company', 'newCompany'], ['contact', 'newContact']] as const) if (input[one] !== undefined && input[other] === true) throw new BadInput(`"${one}" names one that is there, and "${other}" wants a new one.`)
  const [takes, makes]: [string[], string[]] = [[], []]
  const contact = input.contact === undefined ? null : await rowAt(parts, 'Contact', idOf(input.contact, 'contact'), ['Id', 'Name', 'AccountId'])
  const deal = input.opportunity === undefined ? null : await rowAt(parts, 'Opportunity', idOf(input.opportunity, 'opportunity'), ['Id', 'Name', 'AccountId'])
  const of = textOf(contact?.AccountId) || textOf(deal?.AccountId)
  if (contact && textOf(contact.AccountId) === '') throw new BadInput(`The contact "${textOf(contact.Name)}" belongs to no company, and Salesforce needs one here. Give it a company first.`)
  const wanted = input.company === undefined ? of : idOf(input.company, 'company')
  const firm = wanted === '' ? null : await rowAt(parts, 'Account', wanted, ['Id', 'Name'])
  for (const [what, row] of [['contact', contact], ['deal', deal]] as const) if (row && firm && textOf(row.AccountId) !== '' && !isSameId(String(row.AccountId), String(firm.Id))) throw new BadInput(`The ${what} "${textOf(row.Name)}" belongs to another company than "${textOf(firm.Name)}".`)
  if (!contact || !firm) {
    const there = await matchesOf(parts, lead)
    const sureOf = (all: readonly Match[], isSaid: boolean): Match[] => (isSaid ? [] : all.filter(({ isSure }) => isSure))
    const [contacts, companies] = [sureOf(there.contacts, contact !== null || input.newContact === true), sureOf(there.companies, firm !== null || input.newCompany === true)]
    if (contacts.length > 0) throw new BadInput(`Salesforce seems to have this customer already: ${proposed('contact', contacts)}. Name it in "contact", or say "newContact": true for one more.`)
    if (companies.length > 0) throw new BadInput(`Salesforce seems to have this company already: ${proposed('company', companies)}. Name it in "company", or say "newCompany": true for one more.`)
  }
  const states = await statesAfter(parts)
  const status = isText(input.status) ? input.status.trim() : states[0]
  if (status === undefined || !states.includes(status)) throw new BadInput(status === undefined ? 'Salesforce has no state here that a lead has when it has become a customer.' : `A lead that has become a customer is in one of these states: ${states.map((one) => `"${one}"`).join(', ')}.`)
  const ownerId = input.owner === undefined ? textOf(lead.OwnerId) : idOf(input.owner, 'owner')
  if (!ownerId.startsWith('005')) throw new BadInput(input.owner === undefined ? `"${name}" is with a queue, and a customer belongs to a person. Say in "owner" who gets it.` : '"owner" has to be a person: a customer cannot belong to a queue.')
  const owner = input.owner === undefined ? (nameIn(lead, 'Owner') ?? ownerId) : textOf((await rowAt(parts, 'User', ownerId, ['Id', 'Name'])).Name)
  const opportunityName = isText(input.opportunityName) ? input.opportunityName.trim() : company || name
  ;(firm ? takes : makes).push(`${firm ? textOf(firm.Name) : company || name} (Account)`)
  ;(contact ? takes : makes).push(`${contact ? textOf(contact.Name) : name} (Contact)`)
  if (deal) takes.push(`${textOf(deal.Name)} (Opportunity)`)
  else if (input.withoutOpportunity !== true) makes.push(`${opportunityName} (Opportunity)`)
  return {
    takes, makes, owner,
    turn: {
      leadId: String(inAnswer(lead.Id, 'the number of the lead')), convertedStatus: status, ...(firm && { accountId: String(inAnswer(firm.Id, 'the number of the company')) }), ...(contact && { contactId: String(inAnswer(contact.Id, 'the number of the contact')) }), ownerId, ...(input.tellOwner === true && { sendNotificationEmail: true }),
      ...(deal ? { opportunityId: String(inAnswer(deal.Id, 'the number of the deal')) } : input.withoutOpportunity === true ? { doNotCreateOpportunity: true } : { opportunityName: startOf(opportunityName, 80) }),
    },
  }
}
const showTurn: Show = async (parts) => {
  const lead = await leadAt(parts)
  const { turn, takes, makes, owner } = await turnOf(parts, lead)
  return {
    parts: [{ to: [lead.Name, lead.Company].filter(isText).join(', '), raw: turn as unknown as JsonObject }], records: 1,
    facts: [...takes.map((value) => ({ kind: 'takes' as const, value })), ...makes.map((value) => ({ kind: 'makes' as const, value })), ...(makes.length > 0 ? [{ kind: 'goes_to' as const, value: owner }] : [])],
  }
}

/** In the message of the older interface, the parts of a call stand in the order of its description. */
const IN_ORDER = ['accountId', 'contactId', 'convertedStatus', 'doNotCreateOpportunity', 'leadId', 'opportunityId', 'opportunityName', 'ownerId', 'sendNotificationEmail'] as const
interface Turned { success?: Json; accountId?: Json; contactId?: Json; opportunityId?: Json; errors?: Json }
const turnLead: AppFunction = async (parts) => {
  const { ask, agreed, known, now, writeDown } = parts
  if (!agreed) throw new TypeError('nothing that was agreed')
  const turn = turnIn(agreed)
  const lead = await leadAt(parts)
  const made = (company: Json | undefined, contact: Json | undefined, deal: Json | undefined): JsonObject => ({
    lead: turn.leadId, company: idOf(company, 'accountId'), contact: idOf(contact, 'contactId'), opportunity: isText(deal) ? idOf(deal, 'opportunityId') : null,
    madeCompany: turn.accountId === undefined, madeContact: turn.contactId === undefined, madeOpportunity: isText(deal) && turn.opportunityId === undefined,
  })
  if (known && lead.IsConverted === true) return made(lead.ConvertedAccountId, lead.ConvertedContactId, lead.ConvertedOpportunityId)
  const comes = known ? stillComing(now(), known.since) : 0
  if (comes > 0) throw new NotYet('Its answer was lost, and nobody can say yet whether this lead has become a customer.', comes)
  // a yes can be hours old. Somebody may have made this customer since then, or have changed the lead
  if (JSON.stringify((await turnOf(parts, lead)).turn) !== JSON.stringify(turn)) throw new ChangedThere('The lead, its company or its contact is not in Salesforce any more as it was when somebody said yes.')
  await writeDown({ since: now().toISOString() })
  const { value } = await ask(
    { at: 'site', method: 'POST', path: '/services/Soap/u/69.0', as: 'soap', body: { convertLead: { leadConverts: '${input.lead}' } } },
    { lead: Object.fromEntries(IN_ORDER.flatMap((name): Array<[string, Json]> => (turn[name] === undefined ? [] : [[name, turn[name]]]))) },
    { hasDone: (said) => (said as { result?: Turned } | undefined)?.result?.success !== 'false' },
  )
  const result = (value as { result?: Turned } | undefined)?.result
  if (result?.success === 'true') return made(result.accountId, result.contactId, result.opportunityId)
  const [wrong] = [result?.errors ?? []].flat() as JsonObject[]
  const [code, said] = [textOf(wrong?.statusCode), textOf(wrong?.message) || 'Salesforce does not say why.']
  const why = code === 'DUPLICATES_DETECTED' ? `A rule of your company in Salesforce lets nobody make a second one that looks the same: ${said} "find-customer-for-lead" shows which are there.` : said
  throw code.startsWith('INSUFFICIENT_ACCESS') ? new NotAllowed(why) : new NotDone(why)
}
const turnIn = ({ parts }: ShownBefore): Turn => parts[0]!.raw as unknown as Turn

/** A lead that has become a customer, and what became of it. */
const CONVERTED: Kind = {
  one: 'lead', object: 'Lead', words: 'Name', fixed: [],
  fields: { name: 'Name', mail: 'Email', phone: 'Phone', source: 'LeadSource', company: 'ConvertedAccountId', contact: 'ConvertedContactId', opportunity: 'ConvertedOpportunityId', convertedOn: 'ConvertedDate', owner: 'OwnerId', changedAt: TIMES.changedAt },
  linked: {
    companyName: { by: 'ConvertedAccountId', path: 'ConvertedAccount.Name', object: 'Account' }, contactName: { by: 'ConvertedContactId', path: 'ConvertedContact.Name', object: 'Contact' }, opportunityName: { by: 'ConvertedOpportunityId', path: 'ConvertedOpportunity.Name', object: 'Opportunity' },
    ownerName: { by: 'OwnerId', path: 'Owner.Name' },
  },
}
/**
 * Salesforce keeps only the day, and "changed" is said of an old customer too. So both have to be new. The day goes by the zone of the company, which can be
 * a day before ours.
 */
const becameCustomer: Prepare = news(CONVERTED, true, (there, { run }) => [`${fieldIn(there, 'IsConverted', 'isConverted').name} = true`, `${fieldIn(there, 'ConvertedDate', 'convertedOn').name} >= ${new Date(Date.parse(run.since!) - BEFORE_MS - 86_400_000).toISOString().slice(0, 10)}`])

export const PREPARE: Readonly<Record<string, Prepare>> = { 'lead-became-customer': becameCustomer }
export const RUN: Readonly<Record<string, AppFunction>> = { 'find-customer-for-lead': findCustomer, 'turn-lead-into-customer': turnLead }
export const SHOW: Readonly<Record<string, Show>> = { 'lead-into-customer': showTurn }
