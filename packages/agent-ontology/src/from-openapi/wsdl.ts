/**
 * The WSDL file of a service with SOAP, in the form that everything behind it reads: a path with a `post` for each operation. All operations
 * of such a service have one address, so the name of what is sent stands behind it: `POST /services/delivery#GetDelivery`.
 *
 * Nothing is loaded: neither another WSDL file nor another file with types. What stands there is said to be missing.
 *
 * https://www.w3.org/TR/wsdl.html (1.1), its form for SOAP 1.2 https://www.w3.org/Submission/wsdl11soap12/ and the rules by which programs
 * agree on both, http://ws-i.org/profiles/BasicProfile-1.2-2010-11-09.html. Read on 28 December 2026.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { attributeOf, childrenOf, qualifiedName, readXml, type XmlElement } from '@nexgile/agent-spec/xml'
import type { Fields, FileRefusal } from './file.ts'
import { holdsSecret, isSecretName } from './keep-out.ts'
import type { TakenOut } from './requests.ts'
import { readsByName } from './signs.ts'
import { TooManyFields, wordsOfXml, XmlTypes, XSD, type XmlField } from './xsd.ts'

const WSDL = 'http://schemas.xmlsoap.org/wsdl/'
const WSDL_2 = 'http://www.w3.org/ns/wsdl'
/** How a binding says which SOAP it speaks. */
const VERSIONS: ReadonlyMap<string, '1.1' | '1.2'> = new Map([['http://schemas.xmlsoap.org/wsdl/soap/', '1.1'], ['http://schemas.xmlsoap.org/wsdl/soap12/', '1.2']])
/** A sentence of the binding that says that it knows WS-Addressing, and with it a number for each message. */
const ADDRESSING = new Set(['http://www.w3.org/2006/05/addressing/wsdl', 'http://www.w3.org/2006/02/addressing/wsdl', 'http://www.w3.org/2007/05/addressing/metadata', 'http://schemas.xmlsoap.org/ws/2004/09/policy/addressing'])
const POLICY = 'http://www.w3.org/ns/ws-policy http://schemas.xmlsoap.org/ws/2004/09/policy'.split(' ')
const WS_SECURITY = /\/ws-?s(?:x|ecurity)|securitypolicy/i

export const looksLikeXml = (text: string): boolean => /^\s*<[?!A-Za-z_]/.test(text.slice(0, 5_000))

/** How one operation is called, beside the shapes that stand in the path. */
export interface SoapOperation {
  /** Of the address, without the host. */
  path: string
  query: Record<string, string>
  version: '1.1' | '1.2'
  action: string | null
  /** The one element inside of the body, or why no call can send it. */
  body: XmlField | { cannot: string }
  /** Its name says that it only reads. The file itself never says it. */
  isRead: boolean
  /** Elements that the file wants in the header. */
  headers: string[]
  /** `needed`: a message without its headers is refused. */
  addressing: 'needed' | 'known' | null
  /** The file names no address that can be called. */
  hasNoAddress: boolean
}
export interface Wsdl {
  root: Fields
  /** By the key of `paths`. */
  operations: Map<string, SoapOperation>
  types: XmlTypes
  /** Keys that stood behind an address and are gone. */
  taken: TakenOut[]
}

const refuse = (code: FileRefusal, message: string) => ({ ok: false as const, code, message })
const local = (element: XmlElement, value: string | undefined) => (value === undefined ? null : qualifiedName(element, value))
/** What a sentence of the file says, in a line or in several. */
const documentationOf = (element: XmlElement | undefined): string => (element ? childrenOf(element, 'documentation', WSDL).map(wordsOfXml).join(' ').trim() : '')

export function readWsdl(text: string): ({ ok: true } & Wsdl) | { ok: false; code: FileRefusal; message: string } {
  if (/^\s*(?:<!--[^>]*-->\s*)?<(?:!DOCTYPE\s+html|html)\b/i.test(text.slice(0, 5_000))) return refuse('not_readable', 'This file is neither JSON nor YAML. It is a web page. The page has a link to the file, or a button that downloads it.')
  const read = readXml(text, { keepSpaces: true })
  if (!read.ok) {
    if (read.why === 'doctype') return refuse('not_readable', `This file has a document type (<!DOCTYPE) in line ${read.line}. It can lead to other files, so it is not read. A WSDL file needs none.`)
    if (read.why === 'too_large') return refuse('too_large', 'This file has too many elements, or they stand too deep in one another.')
    return refuse('not_readable', `This file begins as XML, and line ${read.line} is not well formed.`)
  }
  const { root } = read
  if (root.space === WSDL_2) return refuse('other_version', 'This file is written in version 2.0 of WSDL. Version 1.1 can be read, and most systems give it too.')
  if (root.space === XSD && root.name === 'schema') return refuse('only_types', 'This file has only types and no operation. The WSDL file of the service names it: put its types into that file.')
  if (root.space !== WSDL || root.name !== 'definitions') return refuse('not_openapi', `This file is XML and does not describe a service: a WSDL file begins with "definitions", and this one with "${startOf(root.name, 100)}".`)
  try {
    return { ok: true, ...new Definitions(root).read() }
  } catch (error) {
    if (!(error instanceof TooManyFields)) throw error
    return refuse('too_large', 'The types of this file have too many fields.')
  }
}

type Names = Map<string, XmlElement>

class Definitions {
  private readonly space: string
  private readonly types: XmlTypes
  private readonly messages: Names
  private readonly portTypes: Names
  private readonly bindings: Names
  private readonly paths: Fields = {}
  private readonly operations = new Map<string, SoapOperation>()
  private readonly servers = new Set<string>()
  private readonly taken = new Map<string, TakenOut>()
  /** Sign-ins that the file asks for: only the names. */
  private readonly security: Fields = {}

  constructor(private readonly root: XmlElement) {
    this.space = attributeOf(root, 'targetNamespace') ?? ''
    this.types = new XmlTypes(childrenOf(root, 'types', WSDL).flatMap((types) => childrenOf(types, 'schema', XSD)))
    const named = (name: string): Names => new Map(childrenOf(root, name, WSDL).toReversed().map((element) => [attributeOf(element, 'name') ?? '', element]))
    this.messages = named('message')
    this.portTypes = named('portType')
    this.bindings = named('binding')
  }

  read(): Wsdl {
    const services = childrenOf(this.root, 'service', WSDL)
    const used = new Set<XmlElement>()
    for (const service of services) {
      for (const port of childrenOf(service, 'port', WSDL)) {
        const name = local(port, attributeOf(port, 'binding'))
        const address = port.children.find(({ name: one, space }) => one === 'address' && VERSIONS.has(space))
        // a port of the same service for browsers, or for a queue
        if (!address) continue
        const binding = name === null ? undefined : this.bindings.get(name.name)
        const where = this.placeOf(attributeOf(address, 'location') ?? '')
        if (where.server !== null) this.servers.add(where.server)
        if (binding) { used.add(binding); this.binding(binding, where, attributeOf(service, 'name') ?? '') }
        else if (!Object.hasOwn(this.paths, where.path)) this.paths[where.path] = { $ref: this.elsewhere(name?.space ?? '') }
      }
    }
    // some files have no service, because each customer has an address of its own
    for (const binding of this.bindings.values()) if (!used.has(binding) && services.length === 0) this.binding(binding, this.placeOf(''), attributeOf(this.root, 'name') ?? '')
    if (Object.keys(this.paths).length === 0 && childrenOf(this.root, 'import', WSDL).length > 0) this.paths['/'] = { $ref: this.elsewhere(null) }
    const title = attributeOf(services[0] ?? this.root, 'name') ?? attributeOf(this.root, 'name')
    const words = documentationOf(this.root) || documentationOf(services[0])
    return {
      types: this.types,
      operations: this.operations,
      taken: [...this.taken.values()],
      root: {
        openapi: '3.0.3',
        info: { ...(title === undefined ? {} : { title }), ...(words === '' ? {} : { description: words }) },
        servers: [...this.servers].map((url) => ({ url })),
        paths: this.paths,
        components: { schemas: this.types.schemas.output, requests: this.types.schemas.input, securitySchemes: this.security },
      },
    }
  }

  /** The address of a service: the host, and what each call has behind it. */
  private placeOf(address: string): Place {
    const url = URL.canParse(address.trim()) ? new URL(address.trim()) : null
    // an example instead of an address: "REPLACE_WITH_ACTUAL_URL"
    if (!url || !/^https?:$/.test(url.protocol)) return { server: null, path: '/', query: {} }
    const query: Record<string, string> = {}
    for (const [name, value] of url.searchParams) {
      if (isSecretName(name) || holdsSecret(value)) this.taken.set(name, { where: 'query', name })
      else if (value.trim() !== '' && !value.includes('${')) query[name] = value
    }
    if (url.username !== '') this.taken.set(' user', { where: 'address', name: 'user' })
    return { server: url.origin, path: url.pathname, query }
  }

  /** Another file that this one names: of the namespace, or the first one. */
  private elsewhere(space: string | null): string {
    const imports = childrenOf(this.root, 'import', WSDL)
    const found = imports.find((one) => attributeOf(one, 'namespace') === space) ?? imports[0]
    return found ? (attributeOf(found, 'location') ?? 'another WSDL file') : 'another WSDL file'
  }

  private binding(binding: XmlElement, { path, query, server }: Place, service: string): void {
    const soap = binding.children.find(({ name, space }) => name === 'binding' && VERSIONS.has(space))
    if (!soap) return
    const version = VERSIONS.get(soap.space)!
    const style = attributeOf(soap, 'style') ?? 'document'
    const type = local(binding, attributeOf(binding, 'type'))
    const portType = type === null ? undefined : this.portTypes.get(type.name)
    if (!portType) { this.paths[path] ??= { $ref: this.elsewhere(type?.space ?? null) }; return }
    this.signIn(binding)
    const addressing = this.addressing(binding)
    for (const operation of childrenOf(binding, 'operation', WSDL)) {
      const name = attributeOf(operation, 'name') ?? ''
      const said = operation.children.find(({ name: one, space }) => one === 'operation' && VERSIONS.has(space))
      const described = this.describedIn(portType, operation, name)
      const [asked, given] = ['input', 'output'].map((way) => ({ in: childrenOf(operation, way, WSDL)[0], of: described && childrenOf(described, way, WSDL)[0] })) as [Way, Way]
      const [takes, gives] = [asked, given].map((way) => this.message(way, (said && attributeOf(said, 'style')) ?? style, name, way === given)) as [Message, Message]
      const cannot = 'cannot' in takes ? takes.cannot : 'cannot' in gives ? gives.cannot : null
      const body = 'field' in takes ? takes.field : null
      const key = `${path}#${body?.name ?? name}`
      // the same service in both versions of SOAP, or over two lines, is one service
      if (Object.hasOwn(this.paths, key)) continue
      const words = documentationOf(described) || documentationOf(operation)
      const raw: Fields = {
        operationId: name,
        ...(words === '' ? {} : { description: words }),
        tags: [service],
        ...(body ? { requestBody: { required: true, content: asJson(this.types.schemaOf(body, 'input')) } } : {}),
        responses: { 200: { description: '', ...('field' in gives && gives.field ? { content: asJson(this.types.schemaOf(gives.field, 'output')) } : {}) } },
      }
      this.paths[key] = { post: raw }
      const ofAddressing = asked.of?.attributes.find((one) => one.name === 'Action' && ADDRESSING.has(one.space))?.value.trim()
      const action = (said && attributeOf(said, 'soapAction')?.trim()) || ofAddressing || null
      this.operations.set(key, { path, query, version, action, body: cannot === null && body ? body : { cannot: cannot ?? '' }, isRead: readsByName(name), headers: this.headersOf(asked.in), addressing, hasNoAddress: server === null })
    }
  }

  /** The operation of the `portType`: with a name that is there twice, the one with the same message. */
  private describedIn(portType: XmlElement, operation: XmlElement, name: string): XmlElement | undefined {
    const all = childrenOf(portType, 'operation', WSDL).filter((one) => attributeOf(one, 'name') === name)
    const [input] = childrenOf(operation, 'input', WSDL)
    const said = input && attributeOf(input, 'name')
    return (all.length > 1 && said !== undefined ? all.find((one) => childrenOf(one, 'input', WSDL).some((way) => attributeOf(way, 'name') === said)) : undefined) ?? all[0]
  }

  /** The one element that stands in the body, or why no call can have it. */
  private message(way: Way, style: string, operation: string, isAnswer: boolean): Message {
    const { in: how, of: what } = way
    if (!what) return isAnswer ? { field: null } : { cannot: 'The file does not say what it takes.' }
    const name = local(what, attributeOf(what, 'message'))
    const message = name === null ? undefined : this.messages.get(name.name)
    if (!message) return { cannot: `Its message "${startOf(name?.name ?? '', 200)}" is not described in this file.` }
    // an answer with a file beside it has its body one level deeper
    const body = how && firstIn(how, (one) => one.name === 'body' && VERSIONS.has(one.space))
    if (body && attributeOf(body, 'use') === 'encoded') return { cannot: 'It wants an old form of SOAP that writes the type of each value into the message ("encoded"). Only the form "literal" can be sent and read.' }
    if (!isAnswer && how && firstIn(how, ({ name: one, space }) => one === 'content' && space === `${WSDL}mime/`)) return { cannot: 'It takes a file beside the message, which a call cannot send.' }
    const wanted = body && attributeOf(body, 'parts')?.split(/\s+/).filter((one) => one !== '')
    const inHeader = new Set((how?.children ?? []).filter(({ name: one, space }) => one === 'header' && VERSIONS.has(space)).filter((one) => local(one, attributeOf(one, 'message'))?.name === name!.name).map((one) => attributeOf(one, 'part')))
    const parts = childrenOf(message, 'part', WSDL).filter((part) => (wanted ? wanted.includes(attributeOf(part, 'name') ?? '') : !inHeader.has(attributeOf(part, 'name'))))
    if (style === 'rpc') {
      const fields = parts.map((part) => { const type = local(part, attributeOf(part, 'type')); return type && this.types.part(attributeOf(part, 'name') ?? '', type) })
      if (fields.includes(null)) return { cannot: 'One of its parts has no type.' }
      return { field: this.types.wrapper(`${operation}${isAnswer ? 'Response' : ''}`, body ? (attributeOf(body, 'namespace') ?? this.space) : this.space, fields as XmlField[]) }
    }
    if (isAnswer && parts.length === 0) return { field: null }
    if (parts.length !== 1) return { cannot: parts.length === 0 ? 'It sends an empty message, which a call cannot do.' : 'It sends several elements beside each other, which a call cannot do.' }
    const element = local(parts[0]!, attributeOf(parts[0]!, 'element'))
    if (element === null) return { cannot: 'The file names no element for what it takes, only a type.' }
    const field = this.types.element(element)
    return field ? { field } : { cannot: `"${startOf(element.name, 200)}" is not described in this file (${startOf(this.types.missing(element), 200)}). Put all types into one file. Many systems give it at an address that ends in "?singleWsdl".` }
  }

  private headersOf(how: XmlElement | undefined): string[] {
    return (how?.children ?? []).filter(({ name, space }) => name === 'header' && VERSIONS.has(space)).flatMap((header) => {
      const message = this.messages.get(local(header, attributeOf(header, 'message'))?.name ?? '')
      const part = message && childrenOf(message, 'part', WSDL).find((one) => attributeOf(one, 'name') === attributeOf(header, 'part'))
      return part ? [local(part, attributeOf(part, 'element'))?.name ?? attributeOf(part, 'name') ?? ''] : []
    }).filter((name) => name !== '')
  }

  /** The policies that a binding holds, or names. */
  private policiesOf(binding: XmlElement): XmlElement[] {
    const own = binding.children.filter(({ name, space }) => name === 'Policy' && POLICY.includes(space))
    const named = binding.children.filter(({ name, space }) => name === 'PolicyReference' && POLICY.includes(space)).flatMap((one) => attributeOf(one, 'URI') ?? [])
    return [...own, ...this.root.children.filter(({ name, space, attributes }) => name === 'Policy' && POLICY.includes(space) && attributes.some((one) => one.name === 'Id' && named.includes(`#${one.value}`)))]
  }

  private addressing(binding: XmlElement): SoapOperation['addressing'] {
    const is = ({ name, space }: XmlElement) => (name === 'UsingAddressing' || name === 'Addressing') && ADDRESSING.has(space)
    const own = binding.children.find(is)
    if (own) return own.attributes.some(({ name, space, value }) => name === 'required' && space === WSDL && /^(?:true|1)$/.test(value)) ? 'needed' : 'known'
    const found = this.policiesOf(binding).map((policy) => firstIn(policy, is)).find((one) => one !== undefined)
    return found ? (found.attributes.some(({ name, value }) => name === 'Optional' && value === 'true') ? 'known' : 'needed') : null
  }

  /** A name and a password in the message, or a certificate: what the policy of the file says. */
  private signIn(binding: XmlElement): void {
    for (const policy of this.policiesOf(binding)) {
      const has = (name: string) => firstIn(policy, (one) => one.name === name && WS_SECURITY.test(one.space)) !== undefined
      if (has('UsernameToken')) this.security['UsernameToken'] = { type: 'apiKey', in: 'soap', name: 'UsernameToken' }
      if (has('HttpsToken') && firstIn(policy, (one) => one.name === 'RequireClientCertificate' || (one.name === 'HttpsToken' && one.attributes.some(({ name, value }) => name === 'RequireClientCertificate' && value === 'true')))) this.security['certificate'] = { type: 'mutualTLS' }
    }
  }
}

interface Way { in: XmlElement | undefined; of: XmlElement | undefined }
type Message = { field: XmlField | null } | { cannot: string }


/** The shapes stand where those of JSON stand, so that everything behind reads them alike. */
const asJson = (schema: Fields): Fields => ({ 'application/json': { schema } })

function firstIn(element: XmlElement, is: (one: XmlElement) => boolean): XmlElement | undefined {
  for (const child of element.children) {
    if (is(child)) return child
    const found = firstIn(child, is)
    if (found) return found
  }
  return undefined
}

interface Place { server: string | null; path: string; query: Record<string, string> }
