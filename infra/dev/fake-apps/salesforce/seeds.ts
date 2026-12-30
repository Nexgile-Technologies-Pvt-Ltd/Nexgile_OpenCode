/** What is in the made-up Salesforce from the beginning for sales: a campaign, templates, a catalogue with prices, a meeting and a note. */
import { wholeId } from './objects.ts'
import type { Row } from './no.ts'
import type { Value } from './soql.ts'

interface Hands {
  /** With everything that follows from it. */
  put(kind: string, values: Record<string, Value>, id?: string): Row
  /** What only the setup of a company makes. */
  fixed(kind: string, values: Record<string, Value>): string
}
export const TEMPLATES = {
  /** Classic, HTML without a letterhead. */
  classic: wholeId('00X', 1),
  /** From the newer page, with its own signs for a value. */
  lightning: wholeId('00X', 2),
  text: wholeId('00X', 3),
  page: wholeId('00X', 4),
  letterhead: wholeId('00X', 5),
} as const

export function begun({ put, fixed }: Hands): void {
  const [company, contact] = [wholeId('001', 1), wholeId('003', 1)]
  for (const [index, [name, isConverted]] of ([['Open - Not Contacted', false], ['Working - Contacted', false], ['Closed - Converted', true], ['Closed - Not Converted', false]] as const).entries()) fixed('LeadStatus', { MasterLabel: name, ApiName: name, IsDefault: index === 0, IsConverted: isConverted, SortOrder: index + 1 })
  for (const [index, name] of ['Not Started', 'In Progress', 'Completed'].entries()) fixed('TaskStatus', { MasterLabel: name, ApiName: name, IsDefault: index === 0, IsClosed: index === 2, SortOrder: index + 1 })
  fixed('OrgWideEmailAddress', { Address: 'support@fabrikam.test', DisplayName: 'Fabrikam support', IsAllowAllProfiles: true })
  fixed('AssignmentRule', { Name: 'Leads', SobjectType: 'Lead', Active: true })

  const template = (id: string, values: Record<string, Value>) => put('EmailTemplate', { IsActive: true, FolderName: 'Sales', UiType: 'Aloha', ...values }, id)
  template(TEMPLATES.classic, { Name: 'After the fair', DeveloperName: 'After_the_fair', TemplateType: 'custom', Subject: 'Thank you for your visit, {!Contact.FirstName}', HtmlValue: '<p>Dear {!Contact.Name},</p><p>thank you for your visit at our stand. About <b>{!Opportunity.Name}</b> we will call you.</p><p>{!User.Name}</p>', Body: 'Dear {!Contact.Name},\n\nthank you for your visit at our stand. About {!Opportunity.Name} we will call you.\n\n{!User.Name}' })
  template(TEMPLATES.lightning, { Name: 'Spring offer', DeveloperName: 'Spring_offer_1', TemplateType: 'custom', UiType: 'SFX', FolderName: 'Campaigns', Subject: 'An offer for {{{Recipient.FirstName}}}', HtmlValue: '<html><body><p>Hello {{{Recipient.FirstName}}} {{{Recipient.LastName}}},</p><p>until the end of April you get 10 % on every printer.</p><p>{{{Sender.Name}}}, {{{Organization.Name}}}</p></body></html>' })
  template(TEMPLATES.text, { Name: 'We call back', DeveloperName: 'We_call_back', TemplateType: 'text', Subject: 'We will call you', Body: 'Hello {!Lead.FirstName},\n\nwe will call you tomorrow.' })
  template(TEMPLATES.page, { Name: 'Invoice page', DeveloperName: 'Invoice_page', TemplateType: 'visualforce', Subject: 'Invoice', Body: null })
  template(TEMPLATES.letterhead, { Name: 'With letterhead', DeveloperName: 'With_letterhead', TemplateType: 'html', Subject: 'Hello', HtmlValue: '<p>Hello</p>', BrandTemplateId: wholeId('016', 1) })

  const [usual, partners] = [wholeId('01s', 1), wholeId('01s', 2)]
  put('Pricebook2', { Name: 'Standard Price Book', IsActive: true, IsStandard: true }, usual)
  put('Pricebook2', { Name: 'Partners', Description: 'For those who sell on', IsActive: true }, partners)
  for (const [index, [name, code, family, price, isActive]] of ([['Printer X-17', 'PX-17', 'Hardware', 1_200, true], ['Service contract', 'SC-1', 'Service', 99, true], ["12\" display 'Lumen'", 'DL-12', 'Hardware', 349.9, true], ['Scanner S-2', 'SS-2', 'Hardware', 250, false]] as const).entries()) {
    const product = wholeId('01t', index + 1)
    put('Product2', { Name: name, ProductCode: code, Family: family, IsActive: isActive, Description: `Our ${name}` }, product)
    put('PricebookEntry', { Pricebook2Id: usual, Product2Id: product, UnitPrice: price, IsActive: isActive }, wholeId('01u', index * 2 + 1))
    if (isActive) put('PricebookEntry', { Pricebook2Id: partners, Product2Id: product, UnitPrice: Math.round(price * 80) / 100, IsActive: true }, wholeId('01u', index * 2 + 2))
  }

  const campaign = wholeId('701', 1)
  put('Campaign', { Name: 'Spring fair 2027', Status: 'In Progress', Type: 'Trade Show', IsActive: true, StartDate: '2027-03-15', EndDate: '2027-04-30', BudgetedCost: 5_000, ActualCost: 1_250.5, ExpectedRevenue: 40_000, Description: 'Everybody who came to our stand' }, campaign)
  put('CampaignMember', { CampaignId: campaign, ContactId: contact, Status: 'Responded' }, wholeId('00v', 1))
  put('AccountContactRelation', { ContactId: contact, AccountId: company, IsDirect: true, Roles: 'Decision Maker' }, wholeId('07k', 1))
  put('Event', { Subject: 'Meeting', Location: 'Hall 3', StartDateTime: '2027-04-02T08:00:00.000Z', EndDateTime: '2027-04-02T09:30:00.000Z', WhoId: contact, WhatId: company }, wholeId('00U', 1))
  put('ContentNote', { Title: 'First talk', Content: Buffer.from('<p>Wants <b>ten</b> printers &amp; a contract.</p>').toString('base64') }, wholeId('069', 1))
  put('ContentDocumentLink', { ContentDocumentId: wholeId('069', 1), LinkedEntityId: company, ShareType: 'V' })
}
