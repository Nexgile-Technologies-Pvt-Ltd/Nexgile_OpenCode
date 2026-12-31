/**
 * Says what the gRPC interface has, to tools such as grpcurl that ask for it (`grpc.reflection.v1.ServerReflection`): the same as the .proto file,
 * without its comments. It is there only when the settings allow it, and only for whoever may call something.
 */
import { CALLS, type Call, PACKAGE, SERVICES } from './calls.ts'
import { encode, MESSAGES, namesOf, type TableField } from './codec.ts'
import { KNOWN } from './known.ts'
import { camel, snake } from './names.ts'

export const HEALTH = 'grpc.health.v1.Health'
export const REFLECTION = 'grpc.reflection.v1.ServerReflection'
const OWN_FILE = 'nexgile/runtime/v1/runtime.proto'

/** The files of others, as their own compiler has written them. */
const OTHERS: Readonly<Record<string, string>> = {
  'google/protobuf/struct.proto': 'Chxnb29nbGUvcHJvdG9idWYvc3RydWN0LnByb3RvEg9nb29nbGUucHJvdG9idWYimAEKBlN0cnVjdBI7CgZmaWVsZHMYASADKAsyIy5nb29nbGUucHJvdG9idWYuU3RydWN0LkZpZWxkc0VudHJ5UgZmaWVsZHMaUQoLRmllbGRzRW50cnkSEAoDa2V5GAEgASgJUgNrZXkSLAoFdmFsdWUYAiABKAsyFi5nb29nbGUucHJvdG9idWYuVmFsdWVSBXZhbHVlOgI4ASKyAgoFVmFsdWUSOwoKbnVsbF92YWx1ZRgBIAEoDjIaLmdvb2dsZS5wcm90b2J1Zi5OdWxsVmFsdWVIAFIJbnVsbFZhbHVlEiMKDG51bWJlcl92YWx1ZRgCIAEoAUgAUgtudW1iZXJWYWx1ZRIjCgxzdHJpbmdfdmFsdWUYAyABKAlIAFILc3RyaW5nVmFsdWUSHwoKYm9vbF92YWx1ZRgEIAEoCEgAUglib29sVmFsdWUSPAoMc3RydWN0X3ZhbHVlGAUgASgLMhcuZ29vZ2xlLnByb3RvYnVmLlN0cnVjdEgAUgtzdHJ1Y3RWYWx1ZRI7CgpsaXN0X3ZhbHVlGAYgASgLMhouZ29vZ2xlLnByb3RvYnVmLkxpc3RWYWx1ZUgAUglsaXN0VmFsdWVCBgoEa2luZCI7CglMaXN0VmFsdWUSLgoGdmFsdWVzGAEgAygLMhYuZ29vZ2xlLnByb3RvYnVmLlZhbHVlUgZ2YWx1ZXMqGwoJTnVsbFZhbHVlEg4KCk5VTExfVkFMVUUQAEJ/ChNjb20uZ29vZ2xlLnByb3RvYnVmQgtTdHJ1Y3RQcm90b1ABWi9nb29nbGUuZ29sYW5nLm9yZy9wcm90b2J1Zi90eXBlcy9rbm93bi9zdHJ1Y3RwYvgBAaICA0dQQqoCHkdvb2dsZS5Qcm90b2J1Zi5XZWxsS25vd25UeXBlc2IGcHJvdG8z',
  'grpc/health/v1/health.proto': 'ChtncnBjL2hlYWx0aC92MS9oZWFsdGgucHJvdG8SDmdycGMuaGVhbHRoLnYxIiUKEkhlYWx0aENoZWNrUmVxdWVzdBIPCgdzZXJ2aWNlGAEgASgJIqkBChNIZWFsdGhDaGVja1Jlc3BvbnNlEkEKBnN0YXR1cxgBIAEoDjIxLmdycGMuaGVhbHRoLnYxLkhlYWx0aENoZWNrUmVzcG9uc2UuU2VydmluZ1N0YXR1cyJPCg1TZXJ2aW5nU3RhdHVzEgsKB1VOS05PV04QABILCgdTRVJWSU5HEAESDwoLTk9UX1NFUlZJTkcQAhITCg9TRVJWSUNFX1VOS05PV04QAyITChFIZWFsdGhMaXN0UmVxdWVzdCKuAQoSSGVhbHRoTGlzdFJlc3BvbnNlEkIKCHN0YXR1c2VzGAEgAygLMjAuZ3JwYy5oZWFsdGgudjEuSGVhbHRoTGlzdFJlc3BvbnNlLlN0YXR1c2VzRW50cnkaVAoNU3RhdHVzZXNFbnRyeRILCgNrZXkYASABKAkSMgoFdmFsdWUYAiABKAsyIy5ncnBjLmhlYWx0aC52MS5IZWFsdGhDaGVja1Jlc3BvbnNlOgI4ATL9AQoGSGVhbHRoElAKBUNoZWNrEiIuZ3JwYy5oZWFsdGgudjEuSGVhbHRoQ2hlY2tSZXF1ZXN0GiMuZ3JwYy5oZWFsdGgudjEuSGVhbHRoQ2hlY2tSZXNwb25zZRJNCgRMaXN0EiEuZ3JwYy5oZWFsdGgudjEuSGVhbHRoTGlzdFJlcXVlc3QaIi5ncnBjLmhlYWx0aC52MS5IZWFsdGhMaXN0UmVzcG9uc2USUgoFV2F0Y2gSIi5ncnBjLmhlYWx0aC52MS5IZWFsdGhDaGVja1JlcXVlc3QaIy5ncnBjLmhlYWx0aC52MS5IZWFsdGhDaGVja1Jlc3BvbnNlMAFCcAoRaW8uZ3JwYy5oZWFsdGgudjFCC0hlYWx0aFByb3RvUAFaLGdvb2dsZS5nb2xhbmcub3JnL2dycGMvaGVhbHRoL2dycGNfaGVhbHRoX3YxogIMR3JwY0hlYWx0aFYxqgIOR3JwYy5IZWFsdGguVjFiBnByb3RvMw==',
}

const TYPE = { double: 1, int64: 3, bool: 8, string: 9, message: 11, bytes: 12 } as const
const WELL_KNOWN: Readonly<Record<string, string>> = { Struct: '.google.protobuf.Struct', Value: '.google.protobuf.Value' }
const [ONE, LIST] = [1, 3]

const typeOf = (type: string): { type: number; typeName?: string } => {
  if (type.startsWith('.')) return { type: TYPE.message, typeName: `.${PACKAGE}${type}` }
  return WELL_KNOWN[type] === undefined ? { type: TYPE[type as keyof typeof TYPE] } : { type: TYPE.message, typeName: WELL_KNOWN[type] }
}
/** `people` → `PeopleEntry`: how the compiler calls what a map is made of. */
const entryOf = (field: string): string => `${camel(`_${field}`)}Entry`

function messageOf(name: string, fields: readonly TableField[]): object {
  const own: object[] = []
  const nested: object[] = []
  const choices: object[] = []
  for (const [number, jsonName, type, flags] of fields) {
    const field = snake(jsonName)
    const kind = typeOf(type)
    if (flags.includes('m')) {
      nested.push({ name: entryOf(field), field: [{ name: 'key', number: 1, label: ONE, type: TYPE.string, jsonName: 'key' }, { name: 'value', number: 2, label: ONE, ...kind, jsonName: 'value' }], options: { mapEntry: true } })
      own.push({ name: field, number, label: LIST, type: TYPE.message, typeName: `.${PACKAGE}.${name}.${entryOf(field)}`, jsonName })
      continue
    }
    const isOptional = flags.includes('o') && kind.typeName === undefined
    own.push({ name: field, number, label: flags.includes('l') ? LIST : ONE, ...kind, jsonName, ...(isOptional && { oneofIndex: choices.length, proto3Optional: true }) })
    if (isOptional) choices.push({ name: `_${field}` })
  }
  return { name: name.split('.').at(-1), field: own, nestedType: [...nested, ...below(name)], oneofDecl: choices }
}
const below = (parent: string): object[] => Object.entries(MESSAGES).filter(([name]) => (parent === '' ? !name.includes('.') : name.startsWith(`${parent}.`) && !name.slice(parent.length + 1).includes('.'))).map(([name, fields]) => messageOf(name, fields))

export const isStream = ({ kind }: Pick<Call, 'kind'>): { asks: boolean; answers: boolean } => ({ asks: kind === 'give', answers: kind === 'follow' || kind === 'talk' || kind === 'take' })

let own: Buffer | null = null
/** `runtime.proto` as a compiler hands it on. */
export function ownFile(): Buffer {
  return (own ??= encode('google.protobuf.FileDescriptorProto', {
    name: OWN_FILE, package: PACKAGE, dependency: ['google/protobuf/struct.proto'], syntax: 'proto3', messageType: below(''),
    service: Object.keys(SERVICES).map((service) => ({
      name: service,
      method: CALLS.filter((call) => call.service === service).map((call) => {
        const [request, answer] = namesOf(`${service}.${call.name}`)
        return { name: call.name, inputType: `.${PACKAGE}.${request}`, outputType: `.${PACKAGE}.${answer}`, clientStreaming: isStream(call).asks, serverStreaming: isStream(call).answers }
      }),
    })),
    options: { javaPackage: 'com.nexgile.runtime.v1', javaOuterClassname: 'RuntimeProto', javaMultipleFiles: true, goPackage: 'nexgile.com/runtime/v1;runtimev1', csharpNamespace: 'Nexgile.Runtime.V1' },
  }))
}

const fileNamed = (name: string): Buffer | null => (name === OWN_FILE ? ownFile() : OTHERS[name] === undefined ? null : Buffer.from(OTHERS[name], 'base64'))
function fileWith(symbol: string): string | null {
  if (symbol === HEALTH || symbol.startsWith(`${HEALTH}.`) || (symbol.startsWith('grpc.health.v1.') && KNOWN[symbol])) return 'grpc/health/v1/health.proto'
  if (/^google\.protobuf\.(Struct|Value|ListValue|NullValue)$/.test(symbol)) return 'google/protobuf/struct.proto'
  if (!symbol.startsWith(`${PACKAGE}.`)) return null
  const name = symbol.slice(PACKAGE.length + 1)
  return MESSAGES[name] || SERVICES[name] !== undefined || CALLS.some((call) => `${call.service}.${call.name}` === name) ? OWN_FILE : null
}

const NOT_FOUND = 5
const UNIMPLEMENTED = 12
/** The answer to one question. A file comes with those that it needs. */
export function reflected(asked: Record<string, unknown>): object {
  const answer = (more: object): object => ({ validHost: asked.host, originalRequest: asked, ...more })
  if (asked.listServices !== undefined) return answer({ listServicesResponse: { service: [...Object.keys(SERVICES).map((name) => `${PACKAGE}.${name}`), HEALTH, REFLECTION].map((name) => ({ name })) } })
  const wanted = typeof asked.fileByFilename === 'string' ? asked.fileByFilename : typeof asked.fileContainingSymbol === 'string' ? fileWith(asked.fileContainingSymbol) : undefined
  if (wanted === undefined) return answer({ errorResponse: { errorCode: UNIMPLEMENTED, errorMessage: 'These files have no extensions.' } })
  const file = wanted === null ? null : fileNamed(wanted)
  if (!file) return answer({ errorResponse: { errorCode: NOT_FOUND, errorMessage: 'There is no such file and no such name here.' } })
  return answer({ fileDescriptorResponse: { fileDescriptorProto: wanted === OWN_FILE ? [file, fileNamed('google/protobuf/struct.proto')!] : [file] } })
}
