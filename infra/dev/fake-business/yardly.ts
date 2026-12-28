/**
 * Yardly: the made-up system of a freight company (CNX-13, #2021), older than JSON. It is what the example package `freight` calls
 * (packages/agent-spec/fixtures/v1/freight), and the same work is reached in three ways, as such systems grow:
 *
 * - `POST /services/delivery` (SOAP 1.1) reads a delivery, `POST /services/planning` (SOAP 1.2) moves one and cancels a move. Each service
 *   describes itself at `?wsdl`. A move with a `MessageID` of WS-Addressing is done once: the same number gives the first answer again, and the
 *   same number with other words is refused. Without a number, each message that arrives moves the delivery.
 * - `/deliveries/{number}` is XML without an envelope, with two elements called `Id` in two namespaces. `PUT …/note` answers in JSON.
 * - `/export/…` and `/notes/…` are files: tables with `;` or a tab between the values and a comma in the amounts, and plain texts. Some of them
 *   are not in UTF-8, as the files of such a system are.
 *
 * It is strict where the documents are: the version of the envelope, the content type, `SOAPAction`, the order of the elements and their
 * namespace, and a head that it has to understand and does not. How it lets somebody in stands in `yardly-sign-ins.ts`.
 */
import { BadStart, basicOf, isRecord, money, type Answer, type Call, type MadeUpSystem } from './core.ts'
import { childOf, inXml, NotXml, readXmlStrictly, type XmlNode } from './xml.ts'
import { createYardlySignIns } from './yardly-sign-ins.ts'

export const DEV_YARDLY = {
  /** `Authorization: Basic`. */
  basic: { user: 'dispatch-agent', password: 'made-up-yardly-password' },
  /** `X-Api-Key`. */
  apiKey: 'made-up-yardly-key',
} as const

/** The namespace of its messages, and that of the customers. */
export const YARDLY_SPACE = 'http://freight.example/2009'
export const YARDLY_CUSTOMERS = 'http://freight.example/customers'
const ADDRESSING = 'http://www.w3.org/2005/08/addressing'
const ENVELOPES = { '1.1': 'http://schemas.xmlsoap.org/soap/envelope/', '1.2': 'http://www.w3.org/2003/05/soap-envelope' } as const
type Version = keyof typeof ENVELOPES

export type DeliveryState = 'planned' | 'on the way' | 'delivered'
export interface YardlyItem { article: string; pieces: number }
export interface Delivery { number: string; customer: string; town: string; day: string; state: DeliveryState; weight: string; items: YardlyItem[]; note: string | null; driver: string }
export interface Move { id: number; number: string; from: string; to: string; messageId: string | null; cancelled: boolean; at: string }
export interface Note { number: string; text: string; language: string | null; phone: string | null; key: string | null; at: string }
export interface YardlyState { deliveries: Delivery[]; moves: Move[]; notes: Note[] }

/** So many deliveries have room on one day. */
export const YARDLY_ROOM = 12
const TOWNS = ['Hamburg', 'Köln', 'Lüneburg', 'Lyon', 'Malmö', 'Leeds']
const DAY = /^\d{4}-\d{2}-\d{2}$/
const isDay = (text: string): boolean => DAY.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text)

function seed(): Delivery[] {
  return Array.from({ length: 24 }, (_, i): Delivery => ({
    number: `D-${4701 + i}`,
    customer: `C-${100 + (i % 7)}`,
    town: TOWNS[i % TOWNS.length] as string,
    day: `2027-03-0${1 + (i % 5)}`,
    state: i % 8 === 6 ? 'on the way' : i % 8 === 7 ? 'delivered' : 'planned',
    weight: money(1250 + i * 733),
    // one delivery of three has one article only: a list with one entry is a list
    items: Array.from({ length: (i % 3) + 1 }, (_, k) => ({ article: `ART-${10 + i + k}`, pieces: ((i + k) % 6) + 1 })),
    note: i % 4 === 0 ? 'Bitte klingeln & warten <5 Minuten>' : null,
    driver: `Tor ist hinter dem Haus.\r\nGrüße an ${TOWNS[i % TOWNS.length]}: Schlüssel für 5 € Pfand.\r\n`,
  }))
}

const START_FIELDS = ['number', 'customer', 'town', 'day', 'state', 'weight', 'items', 'note', 'driver'] as const

/** `{ deliveries: [{ number: 'D-1', day: '2027-03-01' }] }`: a field that is left out gets a plain value. */
export function readYardlyStart(start: unknown): Delivery[] {
  const stop = (message: string): never => {
    throw new BadStart(`yardly: ${message}`)
  }
  if (!isRecord(start) || Object.keys(start).some(name => name !== 'deliveries')) return stop('it starts with { "deliveries": […] }')
  const rows = start.deliveries ?? []
  if (!Array.isArray(rows) || rows.length > 10_000) return stop('deliveries is a list of at most 10000 rows')
  const seen = new Set<string>()
  return rows.map((row: unknown): Delivery => {
    if (!isRecord(row)) return stop('a delivery is a JSON object')
    const unknown = Object.keys(row).filter(name => !(START_FIELDS as readonly string[]).includes(name))
    if (unknown.length > 0) return stop(`a delivery has no field ${unknown.join(', ')}: the fields are ${START_FIELDS.join(', ')}`)
    const textOf = (name: (typeof START_FIELDS)[number], plain?: string): string => {
      const value = row[name] ?? plain
      return typeof value === 'string' && value.length <= 2000 ? value : stop(`${name} of a delivery is a text`)
    }
    const number = textOf('number')
    if (number === '' || seen.has(number)) return stop(`the number ${JSON.stringify(number)} is empty or there twice`)
    seen.add(number)
    const day = textOf('day', '2027-03-01')
    if (!isDay(day)) return stop(`${JSON.stringify(day)} is not a day`)
    const state = textOf('state', 'planned')
    if (state !== 'planned' && state !== 'on the way' && state !== 'delivered') return stop('state is planned, on the way or delivered')
    const items = row.items ?? [{ article: 'ART-1', pieces: 1 }]
    if (!Array.isArray(items) || !items.every((item): item is YardlyItem => isRecord(item) && typeof item.article === 'string' && Number.isInteger(item.pieces))) return stop('items is a list of { article, pieces }')
    return { number, customer: textOf('customer', 'C-100'), town: textOf('town', 'Hamburg'), day, state, weight: textOf('weight', '12.50'), items, note: row.note === null || row.note === undefined ? null : textOf('note'), driver: textOf('driver', '') }
  })
}

// ── What it takes and gives in SOAP: the checks and the WSDL both come from here ─────────────────────────────────────

interface Field { name: string; type: string; longest?: number }
interface SoapOperation { name: string; title: string; takes: Field[]; gives: string }
interface SoapService { path: string; name: string; version: Version; operations: SoapOperation[] }

const NUMBER: Field = { name: 'Number', type: 'DeliveryNumber', longest: 40 }
export const YARDLY_SERVICES: readonly SoapService[] = [
  {
    path: '/services/delivery', name: 'DeliveryService', version: '1.1',
    operations: [{ name: 'GetDelivery', title: 'Reads one delivery. A number that nobody knows comes back with the state UNKNOWN.', takes: [NUMBER], gives: '<xs:element name="Number" type="f:DeliveryNumber"/><xs:element name="Day" type="xs:date" nillable="true"/><xs:element name="State" type="f:DeliveryState"/><xs:element name="Weight" type="f:Weight" minOccurs="0"/><xs:element name="Item" type="f:Item" minOccurs="0" maxOccurs="unbounded"/>' }],
  },
  {
    path: '/services/planning', name: 'PlanningService', version: '1.2',
    operations: [
      { name: 'MoveDelivery', title: 'Moves a delivery to another day.', takes: [NUMBER, { name: 'Day', type: 'xs:date' }], gives: '<xs:element name="Number" type="f:DeliveryNumber"/><xs:element name="Day" type="xs:date"/>' },
      { name: 'CancelMove', title: 'Takes back the last move of a delivery.', takes: [NUMBER], gives: '<xs:element name="Number" type="f:DeliveryNumber"/><xs:element name="Day" type="xs:date"/>' },
    ],
  },
]
const actionOf = (operation: SoapOperation): string => `http://freight.example/${operation.name}`

/** The description of one service, in WSDL 1.1 (https://www.w3.org/TR/2001/NOTE-wsdl-20010315). */
export function yardlyWsdl(service: SoapService, base: string): string {
  const { name, version, operations, path } = service
  const soap = version === '1.1' ? 'http://schemas.xmlsoap.org/wsdl/soap/' : 'http://schemas.xmlsoap.org/wsdl/soap12/'
  const typeOf = (field: Field) => (field.type.startsWith('xs:') ? field.type : `f:${field.type}`)
  return `<?xml version="1.0" encoding="utf-8"?>
<wsdl:definitions name="${name}" targetNamespace="${YARDLY_SPACE}" xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/" xmlns:soap="${soap}" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:f="${YARDLY_SPACE}">
  <wsdl:documentation>Yardly, a made-up system for tests of agents. ${version === '1.1' ? 'The deliveries.' : 'The plan of the days.'}</wsdl:documentation>
  <wsdl:types>
    <xs:schema targetNamespace="${YARDLY_SPACE}" elementFormDefault="qualified">
      <xs:simpleType name="DeliveryNumber"><xs:restriction base="xs:string"><xs:minLength value="1"/><xs:maxLength value="40"/></xs:restriction></xs:simpleType>
      <xs:simpleType name="DeliveryState"><xs:restriction base="xs:string"><xs:enumeration value="planned"/><xs:enumeration value="on the way"/><xs:enumeration value="delivered"/><xs:enumeration value="UNKNOWN"/></xs:restriction></xs:simpleType>
      <xs:complexType name="Weight"><xs:simpleContent><xs:extension base="xs:decimal"><xs:attribute name="unit" type="xs:string"/></xs:extension></xs:simpleContent></xs:complexType>
      <xs:complexType name="Item"><xs:sequence><xs:element name="Article" type="xs:string"/><xs:element name="Pieces" type="xs:int"/></xs:sequence></xs:complexType>
${operations.map(operation => `      <xs:element name="${operation.name}"><xs:complexType><xs:sequence>${operation.takes.map(field => `<xs:element name="${field.name}" type="${typeOf(field)}"/>`).join('')}</xs:sequence></xs:complexType></xs:element>
      <xs:element name="${operation.name}Response"><xs:complexType><xs:sequence>${operation.gives}</xs:sequence></xs:complexType></xs:element>`).join('\n')}
    </xs:schema>
  </wsdl:types>
${operations.map(operation => `  <wsdl:message name="${operation.name}In"><wsdl:part name="parameters" element="f:${operation.name}"/></wsdl:message>
  <wsdl:message name="${operation.name}Out"><wsdl:part name="parameters" element="f:${operation.name}Response"/></wsdl:message>`).join('\n')}
  <wsdl:portType name="${name}Port">
${operations.map(operation => `    <wsdl:operation name="${operation.name}"><wsdl:documentation>${inXml(operation.title)}</wsdl:documentation><wsdl:input message="f:${operation.name}In"/><wsdl:output message="f:${operation.name}Out"/></wsdl:operation>`).join('\n')}
  </wsdl:portType>
  <wsdl:binding name="${name}Binding" type="f:${name}Port">${version === '1.2' ? '\n    <wsaw:UsingAddressing xmlns:wsaw="http://www.w3.org/2006/05/addressing/wsdl"/>' : ''}
    <soap:binding style="document" transport="http://schemas.xmlsoap.org/soap/http"/>
${operations.map(operation => `    <wsdl:operation name="${operation.name}"><soap:operation soapAction="${actionOf(operation)}"/><wsdl:input><soap:body use="literal"/></wsdl:input><wsdl:output><soap:body use="literal"/></wsdl:output></wsdl:operation>`).join('\n')}
  </wsdl:binding>
  <wsdl:service name="${name}"><wsdl:port name="${name}" binding="f:${name}Binding"><soap:address location="${inXml(base + path)}"/></wsdl:port></wsdl:service>
</wsdl:definitions>
`
}

// ── The system ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** An error of SOAP: `code` in the words of 1.1, where 1.2 says Sender for Client and Receiver for Server. */
class SoapFault extends Error {
  constructor(readonly code: 'Client' | 'Server' | 'MustUnderstand' | 'VersionMismatch' | 'FailedAuthentication', message: string, readonly detail = '') {
    super(message)
  }
}

const xmlAnswer = (body: string, status = 200, contentType = 'text/xml; charset=utf-8'): Answer => ({ status, headers: { 'content-type': contentType }, body })
const latin1 = (text: string): Uint8Array => Buffer.from(text, 'latin1')

function faultAnswer(version: Version, { code, message, detail }: SoapFault): Answer {
  const space = ENVELOPES[version]
  // the code of WS-Security has a namespace of its own, and in 1.2 it stands below the one of SOAP
  const security = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd'
  if (code === 'FailedAuthentication' && version === '1.1') return xmlAnswer(`<?xml version="1.0"?><s:Envelope xmlns:s="${space}" xmlns:w="${security}"><s:Body><s:Fault><faultcode>w:FailedAuthentication</faultcode><faultstring>${inXml(message)}</faultstring></s:Fault></s:Body></s:Envelope>`, 500)
  if (code === 'FailedAuthentication') return xmlAnswer(`<?xml version="1.0"?><s:Envelope xmlns:s="${space}" xmlns:w="${security}"><s:Body><s:Fault><s:Code><s:Value>s:Sender</s:Value><s:Subcode><s:Value>w:FailedAuthentication</s:Value></s:Subcode></s:Code><s:Reason><s:Text xml:lang="en">${inXml(message)}</s:Text></s:Reason></s:Fault></s:Body></s:Envelope>`, 400, 'application/soap+xml; charset=utf-8')
  const more = detail === '' ? '' : `<f:Problem xmlns:f="${YARDLY_SPACE}"><f:Code>${inXml(detail)}</f:Code></f:Problem>`
  if (version === '1.1') return xmlAnswer(`<?xml version="1.0"?><s:Envelope xmlns:s="${space}"><s:Body><s:Fault><faultcode>s:${code}</faultcode><faultstring>${inXml(message)}</faultstring>${more && `<detail>${more}</detail>`}</s:Fault></s:Body></s:Envelope>`, 500)
  const name = { Client: 'Sender', Server: 'Receiver', MustUnderstand: 'MustUnderstand', VersionMismatch: 'VersionMismatch' }[code]
  return xmlAnswer(`<?xml version="1.0"?><s:Envelope xmlns:s="${space}"><s:Body><s:Fault><s:Code><s:Value>s:${name}</s:Value></s:Code><s:Reason><s:Text xml:lang="en">${inXml(message)}</s:Text></s:Reason>${more && `<s:Detail>${more}</s:Detail>`}</s:Fault></s:Body></s:Envelope>`, code === 'Client' ? 400 : 500, 'application/soap+xml; charset=utf-8')
}

/** The text of a body. It writes in the character sets of its time, and takes one alone. */
function textOf(call: Call): string {
  const charset = (/charset="?([\w-]+)/i.exec(call.headers['content-type'] ?? '')?.[1] ?? 'utf-8').toLowerCase()
  if (charset !== 'utf-8') throw new NotXml(`the character set is utf-8 and not ${charset}`)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(call.body)
  } catch {
    throw new NotXml('the body is not in utf-8')
  }
}

export interface Yardly extends MadeUpSystem {
  state(): YardlyState
}

export function createYardly(start?: unknown): Yardly {
  const first = start === undefined ? seed : () => readYardlyStart(start)
  let deliveries: Delivery[] = []
  let moves: Move[] = []
  let notes: Note[] = []
  /** What was asked under a number, and what was answered. */
  let answered = new Map<string, { print: string; answer: Answer }>()
  const signIns = createYardlySignIns()

  const reset = (): void => {
    deliveries = first()
    moves = []
    notes = []
    answered = new Map()
    signIns.reset()
  }
  reset()

  /** The same number once more gives the first answer, and changes nothing. */
  function once(key: string | null, print: string, work: () => Answer, clash: () => Answer): Answer {
    if (key === null) return work()
    const before = answered.get(key)
    if (before) return before.print === print ? before.answer : clash()
    const answer = work()
    answered.set(key, { print, answer })
    return answer
  }

  const signIn = (call: Call): Answer | null => {
    const signed = signIns.check(call)
    if (signed !== undefined) return signed
    const basic = basicOf(call.headers.authorization)
    if (basic && basic.user === DEV_YARDLY.basic.user && basic.password === DEV_YARDLY.basic.password) return null
    if (call.headers['x-api-key'] === DEV_YARDLY.apiKey) return null
    return { status: 401, headers: { 'www-authenticate': 'Basic realm="yardly"', 'content-type': 'text/plain; charset=utf-8' }, body: 'Yardly does not know this sign-in.' }
  }

  const operations: Record<string, (fields: Record<string, string>, call: Call, messageId: string | null) => string> = {
    GetDelivery({ Number: number = '' }) {
      const found = deliveries.find(delivery => delivery.number === number)
      if (!found) return `<f:Number>${inXml(number)}</f:Number><f:Day xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:nil="true"/><f:State>UNKNOWN</f:State>`
      return `<f:Number>${inXml(found.number)}</f:Number><f:Day>${found.day}</f:Day><f:State>${found.state}</f:State><f:Weight unit="kg">${found.weight}</f:Weight>${found.items.map(({ article, pieces }) => `<f:Item><f:Article>${inXml(article)}</f:Article><f:Pieces>${pieces}</f:Pieces></f:Item>`).join('')}`
    },
    MoveDelivery({ Number: number = '', Day: day = '' }, call, messageId) {
      if (!isDay(day)) throw new SoapFault('Client', 'Day is not a day of the form 2027-03-05.', 'BAD_DAY')
      const found = deliveries.find(delivery => delivery.number === number)
      if (!found) throw new SoapFault('Client', `There is no delivery ${number}.`, 'NO_DELIVERY')
      if (found.state !== 'planned') throw new SoapFault('Client', `The delivery ${number} is ${found.state} and cannot be moved.`, 'NOT_PLANNED')
      if (deliveries.filter(delivery => delivery.day === day).length >= YARDLY_ROOM) throw new SoapFault('Client', `${day} has no room.`, 'DAY_FULL')
      moves.push({ id: moves.length + 1, number, from: found.day, to: day, messageId, cancelled: false, at: call.now.toISOString() })
      found.day = day
      return `<f:Number>${inXml(number)}</f:Number><f:Day>${day}</f:Day>`
    },
    CancelMove({ Number: number = '' }) {
      const found = deliveries.find(delivery => delivery.number === number)
      const last = moves.findLast(move => move.number === number && !move.cancelled)
      if (!found || !last) throw new SoapFault('Client', `The delivery ${number} was not moved.`, 'NOT_MOVED')
      if (found.state !== 'planned') throw new SoapFault('Client', `The delivery ${number} is ${found.state} and cannot be moved.`, 'NOT_PLANNED')
      last.cancelled = true
      found.day = last.from
      return `<f:Number>${inXml(number)}</f:Number><f:Day>${found.day}</f:Day>`
    },
  }

  /** The values of a message: each element once, in the order of the schema, in its namespace, and none that nobody knows. */
  function fieldsOf(node: XmlNode, takes: readonly Field[]): Record<string, string> {
    const names = node.children.map(child => child.name)
    if (node.children.some(child => child.ns !== YARDLY_SPACE) || names.join() !== takes.map(field => field.name).join()) throw new SoapFault('Client', `${node.name} takes ${takes.map(field => field.name).join(', ')} in this order, and got ${names.join(', ') || 'nothing'}.`, 'BAD_MESSAGE')
    if (node.text.trim() !== '') throw new SoapFault('Client', `A text stands in ${node.name} beside its elements.`, 'BAD_MESSAGE')
    return Object.fromEntries(node.children.map((child, i) => {
      const { longest = 100 } = takes[i] as Field
      if (child.children.length > 0) throw new SoapFault('Client', `${child.name} holds a text and no elements.`, 'BAD_MESSAGE')
      if (child.text.trim() === '' || child.text.length > longest) throw new SoapFault('Client', `${child.name} is empty or longer than ${longest} characters.`, 'BAD_MESSAGE')
      return [child.name, child.text]
    }))
  }

  /** `refused`: what is said when the message does not sign in by itself either. */
  function soap(service: SoapService, call: Call, refused: Answer | null): Answer {
    const { version } = service
    const space = ENVELOPES[version]
    const type = call.headers['content-type'] ?? ''
    const answerOf = (fault: SoapFault): Answer => faultAnswer(version, fault)
    // only a message can still say who sends it
    const isMessage = call.method === 'POST' && type.toLowerCase().startsWith(version === '1.1' ? 'text/xml' : 'application/soap+xml')
    if (refused && (!isMessage || call.headers.authorization !== undefined)) return refused
    if (call.method !== 'POST') return { status: 405, headers: { allow: 'POST', 'content-type': 'text/plain; charset=utf-8' }, body: 'A message of SOAP comes with POST. ?wsdl describes the service.' }
    if (!isMessage) return { status: 415, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: `This service speaks SOAP ${version}: the content type is ${version === '1.1' ? 'text/xml' : 'application/soap+xml'}.` }
    try {
      const envelope = readXmlStrictly(textOf(call))
      if (envelope.name !== 'Envelope' || !(Object.values(ENVELOPES) as string[]).includes(envelope.ns)) throw new SoapFault('Client', 'The first element is not the envelope of SOAP.')
      if (envelope.ns !== space) throw new SoapFault('VersionMismatch', `This service speaks SOAP ${version}.`)
      const [header, body] = [childOf(envelope, 'Header', space), childOf(envelope, 'Body', space)]
      if (!body || envelope.children.some(child => child !== header && child !== body) || envelope.children.at(-1) !== body) throw new SoapFault('Client', 'The envelope holds "Header" and then "Body", and nothing else.')
      for (const head of header?.children ?? []) {
        if (head.ns === ADDRESSING && head.name === 'MessageID') continue
        if (head.name === 'Security') {
          const why = signIns.checkMessage(head, call.now)
          if (why !== null) throw new SoapFault('FailedAuthentication', `Yardly does not take this sign-in: ${why}.`)
          refused = null
          continue
        }
        if (['1', 'true'].includes(head.attributes[`{${space}}mustUnderstand`] ?? '')) throw new SoapFault('MustUnderstand', `Nobody here understands the head ${head.name}.`)
      }
      if (refused) return refused
      const [message, second] = body.children
      if (!message || second) throw new SoapFault('Client', 'The body holds one message.')
      const operation = service.operations.find(({ name }) => name === message.name && message.ns === YARDLY_SPACE)
      if (!operation) throw new SoapFault('Client', `${service.name} has no operation ${message.name} in the namespace "${message.ns}".`, 'NO_OPERATION')
      const action = version === '1.1' ? call.headers.soapaction : /;\s*action=("[^"]*"|[^;\s]+)/i.exec(type)?.[1]
      if (action === undefined) throw new SoapFault('Client', version === '1.1' ? 'The head SOAPAction is missing.' : 'The content type names no action.', 'NO_ACTION')
      if (action.replace(/^"|"$/g, '') !== actionOf(operation)) throw new SoapFault('Client', `The action ${action} does not belong to ${operation.name}.`, 'WRONG_ACTION')
      const id = childOf(header, 'MessageID', ADDRESSING)
      if (id && id.text.trim() === '') throw new SoapFault('Client', 'MessageID is empty.', 'NO_MESSAGE_ID')
      const messageId = id?.text.trim() ?? null
      const fields = fieldsOf(message, operation.takes)
      const isRead = operation.name === 'GetDelivery'
      const work = (): Answer => {
        try {
          const inside = (operations[operation.name] as (typeof operations)[string])(fields, call, messageId)
          const related = messageId === null ? '' : `<s:Header><a:RelatesTo xmlns:a="${ADDRESSING}">${inXml(messageId)}</a:RelatesTo></s:Header>`
          // the older of the two answers in the character set of its time
          const head = version === '1.1' ? 'ISO-8859-1' : 'utf-8'
          const answer = `<?xml version="1.0" encoding="${head}"?>\n<s:Envelope xmlns:s="${space}">${related}<s:Body><f:${operation.name}Response xmlns:f="${YARDLY_SPACE}">${inside}</f:${operation.name}Response></s:Body></s:Envelope>`
          const contentType = version === '1.1' ? 'text/xml; charset=ISO-8859-1' : 'application/soap+xml; charset=utf-8'
          return { status: 200, headers: { 'content-type': contentType }, body: version === '1.1' ? latin1(answer.replace(/[^\u0000-\u00FF]/gu, sign => `&#${sign.codePointAt(0)};`)) : answer }
        } catch (error) {
          if (error instanceof SoapFault) return answerOf(error)
          throw error
        }
      }
      return once(isRead ? null : messageId, JSON.stringify([operation.name, fields]), work, () => answerOf(new SoapFault('Client', `The MessageID ${messageId} was used for another message.`, 'MESSAGE_ID_USED')))
    } catch (error) {
      if (refused && !(error instanceof SoapFault && error.code === 'FailedAuthentication')) return refused
      if (error instanceof SoapFault) return answerOf(error)
      if (error instanceof NotXml) return answerOf(new SoapFault('Client', `The message cannot be read: ${error.message}.`))
      throw error
    }
  }

  const problem = (status: number, message: string): Answer => xmlAnswer(`<?xml version="1.0" encoding="utf-8"?><Error><Code>${status}</Code><Message>${inXml(message)}</Message></Error>`, status, 'application/xml')

  function readDelivery(number: string): Answer {
    const found = deliveries.find(delivery => delivery.number === number)
    if (!found) return problem(404, `There is no delivery ${number}.`)
    const note = notes.findLast(one => one.number === number)?.text ?? found.note
    return xmlAnswer(`<?xml version="1.0" encoding="utf-8"?>\n<!-- of the year 2009 -->\n<Delivery xmlns="${YARDLY_SPACE}" xmlns:c="${YARDLY_CUSTOMERS}">\n  <Id>${inXml(found.number)}</Id>\n  <c:Id>${found.customer}</c:Id>\n  <Town>${inXml(found.town)}</Town>\n${note === null ? '' : `  <Note>${inXml(note)}</Note>\n`}</Delivery>\n`)
  }

  function writeNote(number: string, call: Call): Answer {
    if (!/^(?:text|application)\/xml\b/i.test(call.headers['content-type'] ?? '')) return problem(415, 'A note is sent as text/xml.')
    if (!deliveries.some(delivery => delivery.number === number)) return problem(404, `There is no delivery ${number}.`)
    try {
      const note = readXmlStrictly(textOf(call))
      const names = note.children.map(child => child.name).join()
      if (note.name !== 'Note' || (names !== 'Text' && names !== 'Text,Phone')) return problem(400, 'A note is <Note language="en"><Text>…</Text><Phone>…</Phone></Note>, and Phone can be left out.')
      const text = childOf(note, 'Text')?.text ?? ''
      if (text.trim() === '' || text.length > 500) return problem(422, 'A note has 1 to 500 characters.')
      const key = call.headers['idempotency-key'] ?? null
      const [language, phone] = [note.attributes.language ?? null, childOf(note, 'Phone')?.text ?? null]
      return once(key, JSON.stringify([number, text, language, phone]), () => {
        notes.push({ number, text, language, phone, key, at: call.now.toISOString() })
        return { status: 200, body: { ok: true, notes: notes.filter(one => one.number === number).length } }
      }, () => problem(409, `The Idempotency-Key ${key} was used for another note.`))
    } catch (error) {
      if (error instanceof NotXml) return problem(400, `The note cannot be read: ${error.message}.`)
      throw error
    }
  }

  /** What each day costs: a day of the week has its price, and what is left of the room. In the character set of an old office program. */
  function prices(day: string | null): Answer {
    if (day !== null && !isDay(day)) return problem(400, 'day is a day of the form 2027-03-05.')
    const days = day === null ? [...new Set(deliveries.map(delivery => delivery.day))].sort() : [day]
    const lines = days.map(one => {
      const cents = 100_000 + (new Date(`${one}T00:00:00Z`).getUTCDay() * 23_450)
      return `${one};"${String(Math.floor(cents / 100_000))}.${String(Math.floor(cents / 100) % 1000).padStart(3, '0')},${String(cents % 100).padStart(2, '0')}";${Math.max(0, YARDLY_ROOM - deliveries.filter(delivery => delivery.day === one).length)}`
    })
    return { status: 200, headers: { 'content-type': 'text/csv; charset=windows-1252' }, body: latin1(['Liefertag;Preis (EUR);Freie Plätze', ...lines, ''].join('\r\n')) }
  }

  /** A line for each stop of a day, without a head: the number, the town and the pieces, with a tab between them. */
  function stops(call: Call): Answer {
    try {
      const asked = readXmlStrictly(textOf(call))
      const day = childOf(asked, 'Day')?.text ?? ''
      if (asked.name !== 'Stops' || !isDay(day)) return problem(400, 'The stops of a day: <Stops><Day>2027-03-05</Day></Stops>.')
      const lines = deliveries.filter(delivery => delivery.day === day).map(({ number, town, items }) => `${number}\t${town}\t${items.reduce((sum, item) => sum + item.pieces, 0)}\n`)
      return { status: 200, headers: { 'content-type': 'text/tab-separated-values; charset=utf-8' }, body: lines.join('') }
    } catch (error) {
      if (error instanceof NotXml) return problem(400, `The question cannot be read: ${error.message}.`)
      throw error
    }
  }

  function handle(call: Call): Answer {
    const service = YARDLY_SERVICES.find(({ path }) => path === call.path)
    if (service && call.method === 'GET' && [...call.query.keys()].some(name => name.toLowerCase() === 'wsdl')) return xmlAnswer(yardlyWsdl(service, call.base))
    const given = signIns.service(call)
    if (given) return given
    const refused = signIn(call)
    if (service) return soap(service, call, refused)
    if (refused) return refused
    const isRead = call.method === 'GET' || call.method === 'HEAD'
    let parts: string[]
    try {
      parts = call.path.split('/').slice(1).map(decodeURIComponent)
    } catch {
      return problem(400, 'A part of the path is not encoded as a URL asks.')
    }
    const [area, name = '', more] = parts
    if (area === 'deliveries' && parts.length === 2 && isRead) return readDelivery(name)
    if (area === 'deliveries' && parts.length === 3 && more === 'note' && call.method === 'PUT') return writeNote(name, call)
    if (area === 'export' && name === 'prices.csv' && parts.length === 2 && isRead) return prices(call.query.get('day'))
    if (area === 'export' && name === 'stops' && parts.length === 2 && call.method === 'POST') return stops(call)
    if (area === 'notes' && name.endsWith('.txt') && parts.length === 2 && isRead) {
      const found = deliveries.find(delivery => `${delivery.number}.txt` === name)
      return found ? { status: 200, headers: { 'content-type': 'text/plain; charset=windows-1252' }, body: Buffer.from(found.driver.replaceAll('€', '\u0080'), 'latin1') } : problem(404, `There is no file ${name}.`)
    }
    return problem(404, `There is nothing at ${call.method} ${call.path.slice(0, 120)}.`)
  }

  return {
    name: 'yardly',
    handle,
    failure: (status, message) => (status === 500 ? faultAnswer('1.1', new SoapFault('Server', message)) : problem(status, message)),
    state: () => structuredClone({ deliveries, moves, notes }),
    reset,
  }
}
