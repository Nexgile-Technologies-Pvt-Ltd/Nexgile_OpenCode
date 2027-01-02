/** A link in a letter that whoever gets it cannot open (docs/agents/for-colleagues.md#a-page-that-only-colleagues-can-open). */
import { describe, expect, test } from 'bun:test'
import { closedLinksIn, closedPage, KeptForColleagues, whyClosed } from '../index.ts'

const NOW = Date.parse('2027-01-02T14:00:00Z')
const is = (link: string) => closedPage(link, NOW)
type Is = ReturnType<typeof is>

describe('a page of a system in which only colleagues have an account', () => {
  const ID = '1oRICn3oqSFK6wvIjS5T9kjf_P5batMYl'
  test.each([
    ['SharePoint', 'https://lamps.sharepoint.com/sites/Finance/Shared%20Documents/4711.pdf'],
    ['SharePoint', 'https://lamps.sharepoint.com/:b:/r/sites/Finance/4711.pdf?csf=1&web=1'],
    ['OneDrive', 'https://lamps-my.sharepoint.com/personal/tom_lamps_example/Documents/offer.docx'],
    ['Microsoft Teams', 'https://teams.microsoft.com/l/message/19:abc@thread.v2/1700000000000'],
    ['Outlook', 'https://outlook.office365.com/owa/?ItemID=AAkALga6&exvsurl=1&viewmodel=ReadMessageItem'],
    ['Power BI', 'https://app.powerbi.com/groups/me/reports/7d0f7d6c/ReportSection'],
    ['Box', 'https://app.box.com/file/12345'],
    ['Dropbox', 'https://www.dropbox.com/home/Finance/Invoices/2026?preview=4711.pdf'],
    ['Slack', 'https://lamps.slack.com/archives/C0GATES00/p1806400000000100'],
    ['Jira', 'https://lamps.atlassian.net/browse/SUP-12'],
    ['Jira', 'https://lamps.atlassian.net/rest/api/3/attachment/content/10015'],
    ['Jira', 'https://tickets.lamps.example/browse/SUP-12'],
    ['Asana', 'https://app.asana.com/1/480327510/project/1209000000000814/task/1209000000001739'],
    ['Linear', 'https://linear.app/lamps/issue/OPS-12/lamp-is-broken'],
    ['monday.com', 'https://lamps.monday.com/boards/1234567890/pulses/987'],
    ['ClickUp', 'https://app.clickup.com/t/86ade010b'],
    ['Airtable', 'https://airtable.com/appAbC123/tblXyZ/viwQ/recR'],
    ['Salesforce', 'https://lamps.lightning.force.com/lightning/r/Case/5000000000000T0AAI/view'],
    ['Salesforce', 'https://lamps.my.salesforce.com/5000000000000T0'],
    ['Microsoft Dynamics 365', 'https://lamps.crm4.dynamics.com/main.aspx?pagetype=entityrecord&etn=incident&id=1'],
    ['HubSpot', 'https://app-eu1.hubspot.com/contacts/1234567/record/0-1/595328760'],
    ['Pipedrive', 'https://lamps.pipedrive.com/deal/42'],
    ['Zoho', 'https://crm.zoho.eu/crm/org123/tab/Leads/456'],
    ['Zendesk', 'https://lamps.zendesk.com/agent/tickets/35436'],
    ['Zendesk', 'https://lamps.zendesk.com/api/v2/tickets/35436.json'],
    ['Freshdesk', 'https://lamps.freshdesk.com/a/tickets/35000030'],
    ['ServiceNow', 'https://lamps.service-now.com/nav_to.do?uri=incident.do?sys_id=1'],
    ['Intercom', 'https://app.eu.intercom.com/a/inbox/abc/conversation/1'],
    ['Shopify', 'https://admin.shopify.com/store/lamps/orders/5400000000001'],
    ['Shopify', 'https://lamps.myshopify.com/admin/orders/5400000000001'],
    ['Stripe', 'https://dashboard.stripe.com/payments/pi_3Abc'],
    ['Xero', 'https://go.xero.com/AccountsReceivable/View.aspx?InvoiceID=1'],
    ['NetSuite', 'https://1234567.app.netsuite.com/app/accounting/transactions/custinvc.nl?id=17'],
    ['SAP', 'https://my300000.s4hana.cloud.sap/ui#SalesOrder-display?SalesOrder=4711'],
    ['SAP', 'https://erp.lamps.example/sap/opu/odata/sap/API_SALES_ORDER_SRV/A_SalesOrder(\'4711\')'],
    ['Odoo', 'https://lamps.odoo.com/web#id=17&model=sale.order&view_type=form'],
    ['Lexware Office', 'https://app.lexware.de/permalink/invoices/view/e9066f04'],
    ['WordPress', 'https://shop.lamps.example/wp-admin/post.php?post=4711&action=edit'],
    ['Workday', 'https://wd5.myworkday.com/lamps/d/inst/1$17/247$1.htmld'],
    ['Nexgile', 'https://agents.lamps.example/agents/areas/service/runs/01a2d6af-7e87-72cf-8e83-9e383c38e51b'],
  ])('%s: %s', (where, link) => {
    expect(is(link)).toEqual({ why: 'system', where, isSure: true })
    expect(is(link.toUpperCase().replace(/^HTTPS/u, 'https'))?.where ?? where).toBe(where)
  })

  test.each([
    ['Google Drive', `https://drive.google.com/file/d/${ID}/view?usp=drivesdk`],
    ['Google Docs', `https://docs.google.com/document/d/${ID}/edit`],
    ['Google Calendar', 'https://www.google.com/calendar/event?eid=MzQ3M2RhMWRhMzdl'],
    ['Confluence', 'https://lamps.atlassian.net/wiki/spaces/SUP/pages/12345/Returns'],
    ['Notion', 'https://www.notion.so/lamps/Returns-02246a24739b4bcfa32637af2402cad6'],
    ['Trello', 'https://trello.com/c/sHrt0017'],
    ['Miro', 'https://miro.com/app/board/uXjVabc=/'],
    [null, 'https://erp.lamps.example/orders/4711'],
    [null, 'https://intranet.lamps.example/returns'],
    [null, 'https://shop.lamps.example/admin/orders/4711'],
  ])('somebody can have opened it for everybody: %s, %s', (where, link) => expect(is(link)).toEqual({ why: 'system', where, isSure: false }))
})

test.each([
  'https://lamps.example/returns', 'https://www.lamps.example/', 'lamps.example/orders/4711', 'https://shop.lamps.example/account/orders/4711', 'https://lamps.example/administration', 'https://lamps.example/areas/north/runs/2027',
  // links that were shared, and pages for customers in the same systems
  'https://lamps.sharepoint.com/:b:/s/Customers/EQx7abc?e=4xYz', 'https://lamps-my.sharepoint.com/:w:/g/personal/tom/EQx7abc', 'https://lamps.sharepoint.com/sites/x/_layouts/15/guestaccess.aspx?share=abc', 'https://lamps.sharepoint.com/',
  'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0', 'https://teams.microsoft.com/meet/123456?p=abc', 'https://outlook.office365.com/owa/calendar/Lamps@lamps.example/bookings/', 'https://outlook.office.com/bookwithme/user/abc',
  'https://app.powerbi.com/view?r=eyJrIjoi', 'https://docs.google.com/forms/d/e/1FAIpQ/viewform', 'https://docs.google.com/spreadsheets/d/e/2PACX/pubhtml', 'https://docs.google.com/document/d/1abc/pub', 'https://forms.gle/abc', 'https://meet.google.com/abc-defg-hij',
  'https://calendar.google.com/calendar/render?action=TEMPLATE&text=Visit', 'https://calendar.google.com/calendar/appointments/schedules/abc', 'https://www.google.com/maps/place/Berlin', 'https://www.google.com/search?q=lamps',
  'https://app.box.com/s/4d6d1c611c4c906b687c3fdae061c9be', 'https://app.box.com/file/12345?s=4d6d1c611c4c', 'https://www.dropbox.com/scl/fi/abc/offer.pdf?rlkey=x&dl=0', 'https://join.slack.com/t/lamps/shared_invite/zt-1',
  'https://lamps.atlassian.net/servicedesk/customer/portal/2/SUP-12', 'https://lamps.atlassian.net/wiki/external/ODk0Mzg', 'https://jira.atlassian.com/browse/CONFCLOUD-71592', 'https://issues.apache.org/jira/browse/KAFKA-1',
  'https://airtable.com/shrAbC123', 'https://airtable.com/appAbC123/shrXyZ', 'https://airtable.com/appAbC123/pagXyZ/form', 'https://lamps.notion.site/Returns-02246a24739b4bcfa32637af2402cad6', 'https://linear.app/pricing', 'https://trello.com/pricing',
  'https://lamps.my.salesforce.com/sfc/p/#a0000000/a/1', 'https://lamps.my.site.com/support/s/case/5000', 'https://app.hubspot.com/documents/123/view/456?accessId=abc', 'https://meetings.hubspot.com/tom', 'https://lamps.pipedrive.com/scheduler/abc/call',
  'https://lamps.zendesk.com/hc/de/articles/35467', 'https://lamps.zendesk.com/attachments/token/abc/?name=a.pdf', 'https://lamps.freshdesk.com/support/tickets/35000030', 'https://lamps.service-now.com/csm?id=ticket', 'https://developer.zendesk.com/api-reference/x',
  'https://lamps.myshopify.com/12345/orders/abcdef/authenticate?key=x', 'https://lamps.myshopify.com/products/lamp', 'https://pay.stripe.com/receipts/payment/abc', 'https://invoice.stripe.com/i/acct_1/live_abc', 'https://in.xero.com/abc', 'https://lamps.odoo.com/my/orders/17?access_token=abc-def',
  'https://lamps.jobs.personio.de/job/1', 'https://lamps.wd5.myworkdayjobs.com/careers', 'https://lamps.bamboohr.com/careers/17', 'https://eu.docusign.net/Signing/?ti=abc', 'https://github.com/lamps/shop/issues/2',
  // and pages about the addresses for programs
  'https://api.lamps.example/docs/orders', 'https://docs.stripe.com/api/refunds/create', 'https://api.lamps.example/', 'https://lamps.example/capital/rest',
  'https://fritz.box.lamps.example/', 'https://corp.lamps.example/about', 'https://lamps.sharepoint.com.evil.test/sites/finance',
])('everybody can open it: %s', (link) => expect(is(link)).toBeNull())

describe('into a network', () => {
  test.each(['http://erp:8080/orders/4711', 'https://erp.lamps.internal/orders', 'http://files.corp/a.pdf', 'https://intranet/returns', 'http://10.1.2.3/x', 'http://172.16.0.9:3000/', 'https://db.lamps.lan', 'http://100.64.1.1/', 'http://[fd12::1]/a'])('%s: of the company', (link) => expect(is(link)).toEqual({ why: 'network', where: null, isSure: true }))
  test.each(['http://192.168.1.1', 'http://localhost:3000/x', 'http://127.0.0.1:8080/', 'http://printer.local/', 'http://fritz.local/'])('%s: such a machine has everybody at home', (link) => expect(is(link)).toEqual({ why: 'network', where: null, isSure: false }))
  test.each(['https://172.32.0.1/a', 'https://8.8.8.8/', 'https://internal.lamps.example/a', 'http://[2606:4700::6810:84e5]/a'])('%s leads to the internet', (link) => expect(is(link)).toBeNull())
})

test.each(['https://api.lamps.example/v2/orders/4711', 'https://lamps.example/api/orders/4711.json', 'https://lamps.example/shop/rest/V1/orders/17', 'https://lamps.example/odata/Orders(1)', 'https://eu.api.lamps.example/orders'])('for programs: %s', (link) =>
  expect(is(link)).toEqual({ why: 'programs', where: null, isSure: false }))

describe('a link that was signed for a time', () => {
  const S3 = (seconds: number, from = '20270102T130000Z') => `https://lamps.s3.eu-central-1.amazonaws.com/4711.pdf?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Date=${from}&X-Amz-Expires=${seconds}&X-Amz-Signature=abc`
  const ends = (where: string | null): Is => ({ why: 'ends', where, isSure: false })
  test('until when, in the ways of several clouds', () => {
    expect(is(S3(7200))).toEqual(ends('2027-01-02T15:00:00.000Z'))
    // it has ended already
    expect(is(S3(60))).toEqual(ends('2027-01-02T13:01:00.000Z'))
    expect(is('https://storage.googleapis.com/lamps/4711.pdf?X-Goog-Date=20270102T130000Z&X-Goog-Expires=3600&X-Goog-Signature=ab')).toEqual(ends('2027-01-02T14:00:00.000Z'))
    expect(is('https://lamps.blob.core.windows.net/files/4711.pdf?sv=2024-11-04&se=2027-01-03T09%3A00%3A00Z&sr=b&sp=r&sig=abc%3D')).toEqual(ends('2027-01-03T09:00:00.000Z'))
    expect(is(`https://cdn.lamps.example/4711.pdf?Expires=${NOW / 1000 + 3600}&Signature=abc&Key-Pair-Id=K1`)).toEqual(ends('2027-01-02T15:00:00.000Z'))
    expect(is('https://lamps-my.sharepoint.com/personal/tom/_layouts/15/download.aspx?UniqueId=abc&Translate=false&tempauth=v1.eyJ')).toEqual(ends(null))
  })
  test('one that works for a week or longer, and one that nobody has signed', () => {
    expect(is(`https://cdn.lamps.example/4711.pdf?Expires=${NOW / 1000 + 8 * 86_400}&Signature=abc`)).toBeNull()
    expect(is('https://lamps.example/sale?expires=soon')).toBeNull()
    expect(is(`https://lamps.example/news?exp=${NOW / 1000}`)).toBeNull()
    expect(is('https://lamps.example/orders/17?token=abc')).toBeNull()
  })
  test('the letter may say so itself', () => {
    const in_ = (text: string) => closedLinksIn(text, NOW).map(({ why }) => why)
    expect(in_(`Your invoice: ${S3(7200)}`)).toEqual(['ends'])
    expect(in_(`Your lamp comes in 3 days. Your invoice: ${S3(7200)}`)).toEqual(['ends'])
    expect(in_(`Your invoice (the link works for 2 hours): ${S3(7200)}`)).toEqual([])
    expect(in_(`Ihre Rechnung: ${S3(7200)}\nDer Link läuft heute um 16 Uhr ab.`)).toEqual([])
    expect(in_(`Votre facture, disponible jusqu'à 16 h : ${S3(7200)}`)).toEqual([])
  })
})

test('a page that stands inside another address', () => {
  expect(is('https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Flamps.sharepoint.com%2Fsites%2FFinance%2F4711.pdf&data=05')).toEqual({ why: 'system', where: 'SharePoint', isSure: true })
  expect(is('https://www.google.com/url?q=https://lamps.atlassian.net/browse/SUP-12&sa=D')).toEqual({ why: 'system', where: 'Jira', isSure: true })
  expect(is('https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Flamps.example%2Freturns&data=05')).toBeNull()
})

test('where it stands in a letter, as people write links', () => {
  const at = (text: string) => closedLinksIn(text, NOW).map(({ start, end, written }) => [written, text.slice(start, end)])
  const LINK = 'https://lamps.atlassian.net/browse/SUP-12'
  for (const text of [`See ${LINK}.`, `See (${LINK}), please`, `[the ticket](${LINK})`, `<a href="${LINK}">the ticket</a>`, `<${LINK}>`, `„${LINK}“`, `1. ${LINK}\n2. x`]) expect(at(text)).toEqual([[LINK, LINK]])
  expect(at('lamps.atlassian.net/browse/SUP-12 is open')).toEqual([['lamps.atlassian.net/browse/SUP-12', 'lamps.atlassian.net/browse/SUP-12']])
  expect(at('<a href="https://lamps.crm4.dynamics.com/main.aspx?etn=incident&amp;id=1">x</a>')).toHaveLength(1)
  expect(at('Write to tom@lamps.atlassian.net, or look at https://%zz and http:// and https://[x')).toEqual([])
  // an example in code is for whoever reads code
  expect(at('Call `http://10.0.0.1/x` from your program')).toEqual([])
  expect(at('')).toEqual([])
})

describe('a letter to somebody outside', () => {
  const JIRA = 'https://lamps.atlassian.net/browse/SUP-12'
  const look = (text: string, { answers = [], told = [], said = [], now = NOW }: { answers?: any[]; told?: string[]; said?: string[]; now?: number } = {}) => new KeptForColleagues({ answers, told, said, now }).in([{ path: '/text', text }])
  test('the page that a system has given with the record', () => {
    expect(look(`We look into it: ${JIRA}`, { answers: [{ key: 'SUP-12', url: JIRA }] })).toEqual([{ path: '/text', written: JIRA, from: 'link', where: 'Jira', why: 'it is a page in Jira, and only colleagues can open it', asks: true }])
    expect(look('Your order: http://erp:8080/orders/4711')).toEqual([{ path: '/text', written: 'http://erp:8080/orders/4711', from: 'link', where: null, why: 'it leads into the network of your company, and nobody outside can open it', asks: true }])
    // not sure: whoever has written it hears it, and no person is asked
    expect(look('Your offer: https://docs.google.com/document/d/1abcdefghij/edit')[0]).toMatchObject({ where: 'Google Docs', asks: false })
  })
  test('what the company has written itself, and what they have sent', () => {
    expect(look(`We look into it: ${JIRA}`, { told: [`Customers of the pilot have an account in our Jira. Their page is ${JIRA}.`] })).toEqual([])
    expect(look(`We look into it: ${JIRA}`, { told: ['Customers of the pilot open their ticket at https://lamps.atlassian.net/browse/<key>.'] })).toEqual([])
    expect(look(`You ask about ${JIRA}`, { said: [`Who works on ${JIRA}?`] })).toEqual([])
    // that another page of it stands there says nothing of this one
    expect(look(`We look into it: ${JIRA}`, { told: ['Read the rules at https://lamps.atlassian.net/wiki/spaces/RULES before you answer.'] })).toHaveLength(1)
  })
  test('the router at home stands on a help page that it has read', () => {
    const help = { title: 'Set up your router', body: 'Open http://192.168.1.1 in your browser.' }
    expect(look('Please open http://192.168.1.1 in your browser.', { answers: [help] })).toEqual([])
    expect(look('Please open http://192.168.1.1 in your browser.', { answers: [{ url: 'http://192.168.1.1' }] })).toMatchObject([{ asks: false }])
    expect(look('Your order: http://erp:8080/orders/4711', { answers: [{ note: 'The order is at http://erp:8080/orders/4711 now.' }] })).toHaveLength(1)
  })
  test('beside something else that is for colleagues, each once, and at most ten', () => {
    const found = look(`It costs us 31.20 EUR: ${JIRA} and again ${JIRA}`, { answers: [{ purchase_price: '31.20 EUR' }] })
    expect(found.map(({ from, written }) => [from, written])).toEqual([['link', JIRA], ['field', '31.20 EUR']])
    expect(look(Array.from({ length: 30 }, (_, at) => `https://lamps.atlassian.net/browse/SUP-${at + 1}`).join('\n'))).toHaveLength(10)
  })
  test('nobody has asked for links', () => expect(new KeptForColleagues({ answers: [], told: [], said: [] }).in([{ path: '', text: JIRA }])).toEqual([]))
})

test('the words for whoever has written it', () => {
  const says = (link: string) => whyClosed(is(link)!)
  expect(says('https://docs.google.com/document/d/1abcdefghij/edit')).toBe('it is a page in Google Docs, and nothing says that somebody without an account can open it')
  expect(says('https://erp.lamps.example/orders/4711')).toBe('it looks like a page for colleagues, and whoever gets this may not be able to open it')
  expect(says('http://localhost:3000/x')).toBe('it leads to a machine beside whoever opens it, and to no page on the internet')
  expect(says('https://lamps.example/api/orders')).toBe('what stands there is for programs, and it is no page for people')
  expect(says(`https://cdn.lamps.example/a?Expires=${NOW / 1000 + 3600}&Signature=abc`)).toBe('it works only until 2027-01-02T15:00:00.000Z, and your text does not say so')
})

test('a text of two megabytes takes no time', () => {
  const began = performance.now()
  closedLinksIn(`${'https://lamps.example/a-b_c '.repeat(20_000)}${'x'.repeat(1_400_000)}`, NOW)
  closedLinksIn(`https://${'a.'.repeat(300_000)}`, NOW)
  closedLinksIn(`https://lamps.example/${'web?#'.repeat(300_000)}`, NOW)
  expect(performance.now() - began).toBeLessThan(3_000)
})
