/**
 * The two calls of the older interface (SOAP 1.1, the partner WSDL) that the newer one does not have: a lead becomes a customer, and a template gets
 * its values. The token of the sign-in is the session.
 *
 * - https://developer.salesforce.com/docs/atlas.en-us.api.meta/api/sforce_api_calls_convertlead.htm
 * - https://developer.salesforce.com/docs/atlas.en-us.api.meta/api/sforce_api_calls_renderemailtemplate.htm
 * - What a fault looks like: https://developer.salesforce.com/docs/atlas.en-us.api.meta/api/sforce_api_calls_concepts_core_data_objects.htm
 */
import type { Answer, AppCall } from '../core.ts'
import { childOf, inXml, NotXml, readXmlStrictly, type XmlNode } from '../../fake-business/xml.ts'
import { No, type Row } from './no.ts'
import type { Value } from './soql.ts'

const ENVELOPE = 'http://schemas.xmlsoap.org/soap/envelope/'
const SPACE = 'urn:partner.soap.sforce.com'

export interface SoapWorld {
  row(id: Value | undefined): Row | null
  kindOf(id: Value | undefined): string | null
  /** The value of a field as it stands in a mail. Undefined: there is no such field, or this account may not see it. */
  valueOf(row: Row, kind: string, field: string): string | undefined
  /** Turns one lead into a customer. */
  convert(lead: Readonly<Record<string, string>>): { accountId: string; contactId: string; opportunityId: string | null }
  /** Those who are called: `Contact`, `Lead` or `User`. */
  company: string
}
const textOf = (node: XmlNode): string => node.text
const fieldsOf = (node: XmlNode): Record<string, string> => Object.fromEntries(node.children.map((one) => [one.name, textOf(one)]))

const whole = (body: string): string => `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="${ENVELOPE}" xmlns="${SPACE}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>`
const answer = (status: number, body: string): Answer => ({ status, headers: { 'content-type': 'text/xml;charset=UTF-8' }, body: whole(body) })
const element = (name: string, value: string | boolean | null): string => (value === null ? `<${name} xsi:nil="true"/>` : `<${name}>${inXml(String(value))}</${name}>`)
const errorOf = (code: string, message: string, more = ''): string => `<errors><message>${inXml(message)}</message>${more}<statusCode>${code}</statusCode></errors>`
export const fault = (code: string, message: string): Answer =>
  answer(500, `<soapenv:Fault><faultcode xmlns:sf="urn:fault.partner.soap.sforce.com">sf:${code}</faultcode><faultstring>${inXml(`${code}: ${message}`)}</faultstring><detail><sf:UnexpectedErrorFault xmlns:sf="urn:fault.partner.soap.sforce.com" xsi:type="sf:UnexpectedErrorFault"><sf:exceptionCode>${code}</sf:exceptionCode><sf:exceptionMessage>${inXml(message)}</sf:exceptionMessage></sf:UnexpectedErrorFault></detail></soapenv:Fault>`)

/** The one call in a message, with the token in its header. Text: the fault. */
export function callIn({ method, headers, body }: AppCall): { session: string; call: XmlNode } | Answer {
  if (method !== 'POST') return { status: 405, body: '' }
  if (!/^text\/xml\b/.test(headers['content-type'] ?? '')) return { status: 415, body: '' }
  if (headers.soapaction === undefined) return fault('INVALID_OPERATION', 'SOAPAction HTTP header missing')
  let root: XmlNode
  try {
    root = readXmlStrictly(Buffer.from(body).toString('utf8'))
  } catch (error) {
    if (error instanceof NotXml) return fault('INVALID_SOAP', error.message)
    throw error
  }
  const [head, inside] = [childOf(root, 'Header', ENVELOPE), childOf(root, 'Body', ENVELOPE)]
  const [call] = inside?.children ?? []
  if (root.name !== 'Envelope' || root.ns !== ENVELOPE || !call || inside!.children.length !== 1) return fault('INVALID_SOAP', 'The message has no Envelope with one call in its Body.')
  if (call.ns !== SPACE) return fault('INVALID_SOAP', `No operation available for request {${call.ns}}${call.name}`)
  const session = childOf(childOf(head, 'SessionHeader', SPACE), 'sessionId', SPACE)?.text ?? ''
  if (session === '') return fault('INVALID_SESSION_ID', 'Invalid Session ID found in SessionHeader: Illegal Session. Session not found, missing session')
  return { session, call }
}

const PEOPLE = ['Contact', 'Lead', 'User']
/** `{!Contact.FirstName}`: a person comes from "whoId", and everything else from "whatId". */
function merged(text: string, who: Row | null, what: Row | null, world: SoapWorld): { text: string } | { field: string; message: string } {
  let wrong: { field: string; message: string } | null = null
  const made = text.replace(/\{!([^{}]*)\}/g, (whole, inside: string) => {
    const [kind = '', field = '', ...others] = inside.trim().split('.')
    const no = (message: string): string => { wrong ??= { field: inside.trim(), message }; return whole }
    if (field === '' || others.length > 0 || !/^\w+$/.test(kind) || !/^\w+$/.test(field)) return no(`Error: Syntax error. Unexpected "${inside.trim().slice(0, 20)}"`)
    if (kind === 'Organization' && field === 'Name') return world.company
    const row = PEOPLE.includes(kind) ? who : what
    // of another kind than the record that stands behind it: nothing takes its place
    if (!row || world.kindOf(row.get('Id')) !== kind) return ''
    return world.valueOf(row, kind, field) ?? no(`Field ${kind}.${field} does not exist. Check spelling.`)
  })
  return wrong ?? { text: made }
}
function render(call: XmlNode, world: SoapWorld): Answer {
  const requests = call.children.filter(({ name }) => name === 'renderRequests')
  if (requests.length > 10) return fault('EXCEEDED_MAX_SIZE_REQUEST', 'renderEmailTemplate takes at most 10 requests')
  const results = requests.map((request) => {
    const bodies = request.children.filter(({ name }) => name === 'templateBodies').map(textOf)
    const [what, who] = ['whatId', 'whoId'].map((name) => childOf(request, name)?.text || undefined)
    const [whatRow, whoRow] = [world.row(what), world.row(who)]
    const no = (code: string, message: string) => `<result>${errorOf(code, message)}<success>false</success></result>`
    if (bodies.length > 10) return no('EXCEEDED_MAX_SIZE_REQUEST', 'A request has at most 10 bodies')
    if (who && (!whoRow || !PEOPLE.includes(world.kindOf(who)!))) return no('INVALID_ID_FIELD', 'WhoId is not a valid ID of a contact, a lead or a user')
    if (what && (!whatRow || PEOPLE.includes(world.kindOf(what)!))) return no('INVALID_ID_FIELD', 'WhatId is not a valid ID of a record that is no person')
    return `<result>${bodies.map((body) => {
      const one = merged(body, whoRow, whatRow, world)
      return `<bodyResults>${'text' in one ? '' : `<errors><fieldName>${inXml(one.field)}</fieldName><message>${inXml(one.message)}</message><offset>0</offset><statusCode>EMAIL_TEMPLATE_MERGEFIELD_ERROR</statusCode></errors>`}${element('mergedBody', 'text' in one ? one.text : null)}${element('success', 'text' in one)}</bodyResults>`
    }).join('')}<success>true</success></result>`
  })
  return answer(200, `<renderEmailTemplateResponse>${results.join('')}</renderEmailTemplateResponse>`)
}
function convert(call: XmlNode, world: SoapWorld): Answer {
  const leads = call.children.filter(({ name }) => name === 'leadConverts').map(fieldsOf)
  if (leads.length > 100) return fault('EXCEEDED_MAX_SIZE_REQUEST', 'convertLead takes at most 100 leads')
  const results = leads.map((lead) => {
    try {
      const { accountId, contactId, opportunityId } = world.convert(lead)
      return `<result>${element('accountId', accountId)}${element('contactId', contactId)}${element('leadId', lead.leadId!)}${element('opportunityId', opportunityId)}${element('relatedPersonAccountId', null)}<success>true</success></result>`
    } catch (error) {
      if (!(error instanceof No)) throw error
      return `<result>${element('accountId', null)}${element('contactId', null)}${errorOf(error.code, error.message)}${element('leadId', lead.leadId ?? null)}${element('opportunityId', null)}<success>false</success></result>`
    }
  })
  return answer(200, `<convertLeadResponse>${results.join('')}</convertLeadResponse>`)
}
export function called(call: XmlNode, world: SoapWorld): Answer {
  if (call.name === 'renderEmailTemplate') return render(call, world)
  if (call.name === 'convertLead') return convert(call, world)
  return fault('INVALID_OPERATION', `This made-up service does not play ${call.name}`)
}
