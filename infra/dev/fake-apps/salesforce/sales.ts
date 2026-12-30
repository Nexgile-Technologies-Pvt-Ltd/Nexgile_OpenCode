/**
 * What the made-up Salesforce does by itself around campaigns, deals, notes and calendars: the rules that refuse a record, and what follows from one
 * that was written. Each rule stands at the object in
 * https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/ (`sforce_api_objects_` and the name in small letters).
 */
import { asText } from './html.ts'
import type { Row } from './no.ts'
import { shortId, type Value } from './soql.ts'

export interface SalesWorld {
  now(): Date
  rows(kind: string): Map<string, Row>
  row(id: Value | undefined): Row | null
  kindOf(id: Value | undefined): string | null
  /** Makes a record without a look at the rights and the rules. */
  put(kind: string, values: Record<string, Value>, by: string | null, id?: string): Row
  /** The money of the company, the usual one first. */
  currencies(): string[]
}
export interface Wrong { code: string; message: string }
export type Values = Readonly<Record<string, Value>>
const isSame = (a: Value | undefined, b: Value | undefined): boolean => typeof a === 'string' && typeof b === 'string' && shortId(a) === shortId(b)
const number = (value: Value | undefined): number => Number(value ?? 0)
const cents = (value: number): number => Math.round(value * 100) / 100
/** What goes with a record when it is deleted. */
const CHILDREN: Readonly<Record<string, ReadonlyArray<readonly [kind: string, by: string]>>> = {
  Campaign: [['CampaignMember', 'CampaignId'], ['CampaignMemberStatus', 'CampaignId']], Contact: [['CampaignMember', 'ContactId'], ['AccountContactRelation', 'ContactId']], Lead: [['CampaignMember', 'LeadId']],
  Account: [['AccountContactRelation', 'AccountId']], Opportunity: [['OpportunityLineItem', 'OpportunityId'], ['OpportunityHistory', 'OpportunityId']], ContentNote: [['ContentDocumentLink', 'ContentDocumentId']], ContentDocument: [['ContentDocumentLink', 'ContentDocumentId']],
  EmailMessage: [['EmailMessageRelation', 'EmailMessageId']],
}
const HISTORY = ['StageName', 'Amount', 'Probability', 'CloseDate'] as const

export class Sales {
  constructor(private readonly world: SalesWorld) {}

  private of = (kind: string, by: string, id: Value | undefined): Row[] => [...this.world.rows(kind).values()].filter((row) => isSame(row.get(by), id))
  private currencyOf = (row: Row | null): string => String(row?.get('CurrencyIsoCode') ?? this.world.currencies()[0])
  /** What belongs to a deal is in its currency. */
  private inCurrencyOf = (row: Row): Values => (this.world.currencies().length > 1 ? { CurrencyIsoCode: this.currencyOf(row) } : {})

  /** What the rules say before it is written. `row`: what stands there, for a change. */
  wrong(kind: string, values: Values, row: Row | null): Wrong[] {
    const now = (name: string): Value | undefined => (Object.hasOwn(values, name) ? values[name] : row?.get(name))
    const owner = this.world.row(values.OwnerId)
    if (values.OwnerId && owner?.get('IsActive') === false) return [{ code: 'INACTIVE_OWNER_OR_USER', message: `operation performed with inactive user [${String(values.OwnerId)}] as owner of ${kind.toLowerCase()}` }]
    switch (kind) {
      case 'CampaignMember': return this.wrongMember(values, row)
      case 'OpportunityLineItem': return this.wrongItem(values, row)
      case 'Event': {
        const [starts, isWhole] = [now('StartDateTime'), now('IsAllDayEvent') === true]
        // a new length says when it ends, whatever stood there
        const ends = values.DurationInMinutes !== undefined && values.EndDateTime === undefined ? null : now('EndDateTime')
        if (isWhole ? !now('ActivityDate') && !starts : !starts && !now('ActivityDateTime')) return [{ code: 'REQUIRED_FIELD_MISSING', message: 'Required fields are missing: [ActivityDateTime]' }]
        if (!isWhole && !ends && (now('DurationInMinutes') ?? null) === null) return [{ code: 'REQUIRED_FIELD_MISSING', message: 'Required fields are missing: [DurationInMinutes]' }]
        if (starts && ends && Date.parse(String(ends)) < Date.parse(String(starts))) return [{ code: 'FIELD_INTEGRITY_EXCEPTION', message: 'End Date Time: The end date/time must be after the start date/time.' }]
        if (starts && ends && Date.parse(String(ends)) - Date.parse(String(starts)) > 14 * 86_400_000) return [{ code: 'FIELD_INTEGRITY_EXCEPTION', message: "Duration: An event can't last longer than 14 days." }]
        return []
      }
      case 'AccountContactRelation':
        if (row === null && this.of(kind, 'AccountId', values.AccountId).some((one) => isSame(one.get('ContactId'), values.ContactId))) return [{ code: 'DUPLICATE_VALUE', message: 'This contact already has a relationship with this account.' }]
        return row?.get('IsDirect') === true && values.IsActive === false ? [{ code: 'FIELD_INTEGRITY_EXCEPTION', message: "You can't deactivate a direct relationship." }] : []
      case 'ContentDocumentLink':
        return row === null && this.of(kind, 'ContentDocumentId', values.ContentDocumentId).some((one) => isSame(one.get('LinkedEntityId'), values.LinkedEntityId)) ? [{ code: 'DUPLICATE_VALUE', message: 'ContentDocumentId is already linked with LinkedEntityId' }] : []
      case 'Opportunity':
        return row?.get('HasOpportunityLineItem') === true && values.Pricebook2Id !== undefined && !isSame(values.Pricebook2Id, row.get('Pricebook2Id')) ? [{ code: 'FIELD_INTEGRITY_EXCEPTION', message: "Price Book ID: can't change the price book of an opportunity that has products" }] : []
      case 'Lead': return row?.get('IsConverted') === true ? [{ code: 'CANNOT_UPDATE_CONVERTED_LEAD', message: 'cannot reference converted lead' }] : []
      default: return []
    }
  }
  private wrongMember(values: Values, row: Row | null): Wrong[] {
    const campaign = values.CampaignId ?? row?.get('CampaignId')
    // Not documented what happens to a state that the campaign does not have. The page of the campaign offers no other one
    if (values.Status && !this.of('CampaignMemberStatus', 'CampaignId', campaign).some((one) => one.get('Label') === values.Status)) return [{ code: 'FIELD_INTEGRITY_EXCEPTION', message: `Status: bad value for this campaign: ${String(values.Status)}` }]
    if (row) return []
    const [contact, lead] = [values.ContactId ?? null, values.LeadId ?? null]
    if ((contact === null) === (lead === null)) return [{ code: 'FIELD_INTEGRITY_EXCEPTION', message: 'A campaign member is either a contact or a lead: ContactId or LeadId' }]
    if (lead !== null && this.world.row(lead)?.get('IsConverted') === true) return [{ code: 'CANNOT_UPDATE_CONVERTED_LEAD', message: 'cannot reference converted lead' }]
    return this.of('CampaignMember', 'CampaignId', campaign).some((one) => isSame(one.get('ContactId'), contact) || isSame(one.get('LeadId'), lead)) ? [{ code: 'DUPLICATE_VALUE', message: 'Already a campaign member.' }] : []
  }
  private wrongItem(values: Values, row: Row | null): Wrong[] {
    // "If you specify both Discount and Quantity, you must also specify either TotalPrice or UnitPrice." Not documented with which code it is refused
    if (row) return values.Discount !== undefined && values.Quantity !== undefined && values.UnitPrice === undefined ? [{ code: 'FIELD_INTEGRITY_EXCEPTION', message: 'Specify UnitPrice or TotalPrice when both Discount and Quantity change' }] : []
    const [deal, entry] = [this.world.row(values.OpportunityId), this.world.row(values.PricebookEntryId)]
    if (!deal || !entry) return []
    if (entry.get('IsActive') !== true) return [{ code: 'FIELD_INTEGRITY_EXCEPTION', message: 'PricebookEntryId: pricebook entry is inactive' }]
    if (deal.get('Pricebook2Id') && !isSame(deal.get('Pricebook2Id'), entry.get('Pricebook2Id'))) return [{ code: 'FIELD_INTEGRITY_EXCEPTION', message: "The pricebook entry is in a different pricebook than the one assigned to the opportunity" }]
    if (this.currencyOf(deal) !== this.currencyOf(entry)) return [{ code: 'FIELD_INTEGRITY_EXCEPTION', message: 'The pricebook entry currency code does not match opportunity currency code' }]
    return (values.UnitPrice ?? null) === null ? [{ code: 'REQUIRED_FIELD_MISSING', message: 'Required fields are missing: [UnitPrice]' }] : []
  }

  /** "If you specify Quantity without specifying the UnitPrice, the UnitPrice value is adjusted, and the TotalPrice is held constant." With a schedule, both are ignored. */
  meant(kind: string, values: Values, row: Row): Values {
    // a new length says when it ends, and a new beginning on which day it is, whatever stood there
    if (kind === 'Event') return { ...(values.DurationInMinutes !== undefined && { EndDateTime: null }), ...(values.StartDateTime !== undefined && { ActivityDate: null, ActivityDateTime: null }), ...values }
    if (kind !== 'OpportunityLineItem') return values
    if (row.get('HasSchedule') === true) return Object.fromEntries(Object.entries(values).filter(([name]) => name !== 'Quantity' && name !== 'UnitPrice'))
    if (!values.Quantity || values.UnitPrice !== undefined) return values
    return { ...values, UnitPrice: cents(number(row.get('TotalPrice')) / number(values.Quantity) / (1 - number(row.get('Discount')) / 100)) }
  }

  /** What follows from it. `before`: how the record was, for a change. */
  after(kind: string, row: Row, before: ReadonlyMap<string, Value> | null, by: string | null): void {
    const id = row.get('Id')!
    const { put } = this.world
    if (kind === 'Campaign' && before === null) for (const [index, Label] of ['Sent', 'Responded'].entries()) put('CampaignMemberStatus', { CampaignId: id, Label, HasResponded: index === 1, IsDefault: index === 0, SortOrder: index + 1 }, by)
    if (kind === 'CampaignMember') {
      const states = this.of('CampaignMemberStatus', 'CampaignId', row.get('CampaignId'))
      const state = states.find((one) => one.get('Label') === row.get('Status')) ?? states.find((one) => one.get('IsDefault') === true)
      row.set('Status', state?.get('Label') ?? 'Sent')
      row.set('HasResponded', state?.get('HasResponded') === true)
      if (row.get('HasResponded') === true && !row.get('FirstRespondedDate')) row.set('FirstRespondedDate', this.world.now().toISOString().slice(0, 10))
    }
    if (kind === 'Opportunity') {
      const change = (name: string): boolean => before === null || before.get(name) !== row.get(name)
      if (HISTORY.some(change)) put('OpportunityHistory', { OpportunityId: id, ...Object.fromEntries(HISTORY.map((name) => [name, row.get(name) ?? null])), ...this.inCurrencyOf(row), PrevAmount: before?.get('Amount') ?? null, PrevCloseDate: before?.get('CloseDate') ?? null }, by)
    }
    if (kind === 'PricebookEntry') {
      const product = this.world.row(row.get('Product2Id'))
      for (const name of ['Name', 'ProductCode']) row.set(name, product?.get(name) ?? null)
    }
    if (kind === 'OpportunityLineItem') this.afterItem(row, before === null, by)
    if (kind === 'Event') {
      const isWhole = row.get('IsAllDayEvent') === true
      const starts = isWhole ? `${String(row.get('ActivityDate') ?? String(row.get('StartDateTime')).slice(0, 10))}T00:00:00.000Z` : String(row.get('StartDateTime') ?? row.get('ActivityDateTime'))
      const isLength = !row.get('EndDateTime') || (before !== null && before.get('DurationInMinutes') !== row.get('DurationInMinutes') && before.get('EndDateTime') === row.get('EndDateTime'))
      // "If both fields are null, the duration defaults to one day": a whole day has 1,440 minutes, and it ends on its last day
      const minutes = isLength || !row.get('EndDateTime') ? number(row.get('DurationInMinutes')) || 1_440 : (Date.parse(`${String(row.get('EndDateTime')).slice(0, 10)}T00:00:00Z`) - Date.parse(starts)) / 60_000 + 1_440
      const ends = isWhole ? new Date(Date.parse(starts) + (minutes - 1_440) * 60_000).toISOString() : isLength ? new Date(Date.parse(starts) + number(row.get('DurationInMinutes')) * 60_000).toISOString() : String(row.get('EndDateTime'))
      for (const [name, value] of Object.entries({ StartDateTime: starts, ActivityDateTime: isWhole ? null : starts, ActivityDate: starts.slice(0, 10), EndDateTime: ends, DurationInMinutes: isWhole ? minutes : (Date.parse(ends) - Date.parse(starts)) / 60_000 })) row.set(name, value)
    }
    // "Each ID is linked to an EmailMessageRelation record"
    if (kind === 'EmailMessage' && before === null) for (const [ids, RelationType] of [[row.get('ToIds'), 'ToAddress'], [row.get('FromId'), 'FromAddress']] as const) for (const one of ids ? String(ids).split(';') : []) {
      put('EmailMessageRelation', { EmailMessageId: id, RelationId: one, RelationType, RelationAddress: this.world.row(one)?.get('Email') ?? null }, by)
    }
    if (kind === 'ContentNote') {
      const bytes = Buffer.from(String(row.get('Content') ?? ''), 'base64')
      row.set('ContentSize', bytes.length)
      row.set('FileType', 'SNOTE')
      row.set('TextPreview', asText(bytes.toString('utf8')).slice(0, 255))
      // a note is a file too, and what links it to a record says the number of the file
      const same = this.world.rows('ContentDocument').get(shortId(String(id))) ?? put('ContentDocument', {}, by, String(id))
      for (const [name, value] of Object.entries({ Title: row.get('Title') ?? null, FileType: 'SNOTE', FileExtension: 'snote', ContentSize: bytes.length })) same.set(name, value)
      // whoever has written it, it is linked with too
      if (before === null && row.get('OwnerId')) put('ContentDocumentLink', { ContentDocumentId: id, LinkedEntityId: row.get('OwnerId')!, ShareType: 'I' }, by)
    }
    if ((kind === 'Contact') && row.get('AccountId') && !isSame(before?.get('AccountId'), row.get('AccountId'))) {
      for (const one of this.of('AccountContactRelation', 'ContactId', id)) one.set('IsDirect', false)
      const known = this.of('AccountContactRelation', 'ContactId', id).find((one) => isSame(one.get('AccountId'), row.get('AccountId')))
      if (known) known.set('IsDirect', true)
      else put('AccountContactRelation', { ContactId: id, AccountId: row.get('AccountId')!, IsDirect: true }, by)
    }
    if (['Campaign', 'CampaignMember', 'Contact', 'Lead', 'Opportunity', 'Account'].includes(kind)) this.count()
  }
  private afterItem(row: Row, isNew: boolean, by: string | null): void {
    const [entry, deal] = [this.world.row(row.get('PricebookEntryId'))!, this.world.row(row.get('OpportunityId'))!]
    if (isNew) {
      const product = this.world.row(entry.get('Product2Id'))!
      for (const [name, value] of Object.entries({ Product2Id: product.get('Id')!, ListPrice: entry.get('UnitPrice') ?? null, ProductCode: product.get('ProductCode') ?? null, Name: `${String(deal.get('Name'))} ${String(product.get('Name'))}`.slice(0, 376), ...this.inCurrencyOf(deal) })) row.set(name, value)
      if (!deal.get('Pricebook2Id')) deal.set('Pricebook2Id', entry.get('Pricebook2Id')!)
    }
    const whole = cents(number(row.get('Quantity')) * number(row.get('UnitPrice')))
    row.set('Subtotal', whole)
    row.set('TotalPrice', cents(whole * (1 - number(row.get('Discount')) / 100)))
    this.sum(deal, by)
  }
  /** "Amount: if the opportunity has products, the sum of them. What somebody writes there is ignored." */
  sum(deal: Row, by: string | null): void {
    const items = this.of('OpportunityLineItem', 'OpportunityId', deal.get('Id'))
    deal.set('HasOpportunityLineItem', items.length > 0)
    if (items.length === 0) return
    const [before, amount] = [new Map(deal), cents(items.reduce((sum, one) => sum + number(one.get('TotalPrice')), 0))]
    if (deal.get('Amount') === amount) return
    deal.set('Amount', amount)
    this.after('Opportunity', deal, before, by)
  }
  /** The numbers of every campaign, and what a member shows of its person. */
  private count(): void {
    const members = [...this.world.rows('CampaignMember').values()]
    for (const one of members) {
      const who = this.world.row(one.get('ContactId') ?? one.get('LeadId'))
      const isLead = one.get('LeadId') !== null && one.get('ContactId') === null
      const company = isLead ? who?.get('Company') : this.world.row(who?.get('AccountId'))?.get('Name')
      for (const [name, value] of Object.entries({ Name: who?.get('Name') ?? null, Email: who?.get('Email') ?? null, CompanyOrAccount: company ?? null, HasOptedOutOfEmail: who?.get('HasOptedOutOfEmail') === true, LeadOrContactId: who?.get('Id') ?? null, Type: isLead ? 'Lead' : 'Contact' })) one.set(name, value)
    }
    for (const campaign of this.world.rows('Campaign').values()) {
      const own = members.filter((one) => isSame(one.get('CampaignId'), campaign.get('Id')))
      const deals = this.of('Opportunity', 'CampaignId', campaign.get('Id'))
      const won = deals.filter((one) => one.get('IsWon') === true)
      const total = (some: Row[]) => cents(some.reduce((sum, one) => sum + number(one.get('Amount')), 0))
      const numbers = { NumberOfLeads: own.filter((one) => one.get('LeadId') !== null).length, NumberOfConvertedLeads: own.filter((one) => one.get('LeadId') !== null && one.get('ContactId') !== null).length, NumberOfContacts: own.filter((one) => one.get('ContactId') !== null).length, NumberOfResponses: own.filter((one) => one.get('HasResponded') === true).length, NumberOfOpportunities: deals.length, NumberOfWonOpportunities: won.length, AmountAllOpportunities: total(deals), AmountWonOpportunities: total(won) }
      for (const [name, value] of Object.entries(numbers)) campaign.set(name, value)
    }
  }

  /** What stands in the way of a deletion. */
  keeps(kind: string, row: Row): Wrong | null {
    return kind === 'AccountContactRelation' && row.get('IsDirect') === true ? { code: 'FIELD_INTEGRITY_EXCEPTION', message: "You can't delete the direct relationship. Change the account of the contact instead." } : null
  }
  /** What goes with it. */
  gone(kind: string, row: Row, who: string | null): void {
    const id = row.get('Id')
    for (const [child, by] of CHILDREN[kind] ?? []) for (const one of this.of(child, by, id)) this.world.rows(child).delete(shortId(String(one.get('Id'))))
    if (kind === 'ContentNote') this.world.rows('ContentDocument').delete(shortId(String(id)))
    if (kind === 'OpportunityLineItem') {
      const deal = this.world.row(row.get('OpportunityId'))
      if (deal) this.sum(deal, who)
    }
    this.count()
  }
}
