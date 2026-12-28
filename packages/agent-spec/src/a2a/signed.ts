/**
 * What a signature of a card covers (A2A 1.0, section 8.4): the card without its signatures, as one text (RFC 8785).
 *
 * The document leaves out each field that has its usual value and is not required. The kits of the protocol leave out everything that is empty,
 * required or not. The two texts differ for a card with an empty list, so a signature counts when it fits one of them: neither says more than
 * the card does.
 */
import { canonical, isObject, type JsonObject } from '../mcp/canonical.ts'
import type { Json } from '../schema/values.ts'

/** Of each part of a card: the fields that stay although they have their usual value, and the parts inside it. `[]`: a list of them. `{}`: by name. */
interface Shape {
  stays: string
  parts?: Record<string, string>
}
const SHAPES: Record<string, Shape> = {
  Card: {
    stays: 'name description supportedInterfaces version capabilities defaultInputModes defaultOutputModes skills documentationUrl iconUrl',
    parts: { supportedInterfaces: 'Interface[]', provider: 'Provider', capabilities: 'Capabilities', securitySchemes: 'Scheme{}', securityRequirements: 'Requirement[]', skills: 'Skill[]' },
  },
  Interface: { stays: 'url protocolBinding protocolVersion' },
  Provider: { stays: 'url organization' },
  Capabilities: { stays: 'streaming pushNotifications extendedAgentCard', parts: { extensions: 'Extension[]' } },
  Extension: { stays: '' },
  Skill: { stays: 'id name description tags', parts: { securityRequirements: 'Requirement[]' } },
  Requirement: { stays: '', parts: { schemes: 'Names{}' } },
  Names: { stays: '' },
  Scheme: {
    stays: '',
    parts: { apiKeySecurityScheme: 'Key', httpAuthSecurityScheme: 'Http', oauth2SecurityScheme: 'Oauth', openIdConnectSecurityScheme: 'OpenId', mtlsSecurityScheme: 'Names' },
  },
  Key: { stays: 'location name' },
  Http: { stays: 'scheme' },
  Oauth: { stays: 'flows', parts: { flows: 'Flows' } },
  OpenId: { stays: 'openIdConnectUrl' },
  Flows: { stays: '', parts: { authorizationCode: 'CodeFlow', clientCredentials: 'ProgramFlow', deviceCode: 'DeviceFlow', implicit: 'Names', password: 'Names' } },
  CodeFlow: { stays: 'authorizationUrl tokenUrl scopes' },
  ProgramFlow: { stays: 'tokenUrl scopes' },
  DeviceFlow: { stays: 'deviceAuthorizationUrl tokenUrl scopes' },
}

const isUsual = (value: Json, isMap: boolean): boolean =>
  value === null || value === '' || value === false || value === 0 || (Array.isArray(value) && value.length === 0) || (isMap && isObject(value) && Object.keys(value).length === 0)

function withoutUsual(name: string, value: JsonObject): JsonObject {
  const { stays, parts = {} } = SHAPES[name]!
  const kept = stays.split(' ')
  return Object.fromEntries(
    Object.entries(value).flatMap(([field, given]): Array<[string, Json]> => {
      const part = Object.hasOwn(parts, field) ? /^(\w+)(\[\]|\{\})?$/.exec(parts[field]!)! : null
      const inside = (one: Json): Json => (part && isObject(one) ? withoutUsual(part[1]!, one) : one)
      const own = part?.[2] === '[]' && Array.isArray(given) ? given.map(inside) : part?.[2] === '{}' && isObject(given) ? Object.fromEntries(Object.entries(given).map(([key, one]) => [key, inside(one)])) : inside(given)
      return isUsual(own, part?.[2] === '{}' || field === 'scopes') && !kept.includes(field) ? [] : [[field, own]]
    }),
  )
}

function withoutEmpty(value: Json): Json | undefined {
  if (Array.isArray(value)) {
    const kept = value.map(withoutEmpty).filter((one): one is Json => one !== undefined)
    return kept.length > 0 ? kept : undefined
  }
  if (isObject(value)) {
    const kept = Object.entries(value).flatMap(([name, one]): Array<[string, Json]> => {
      const own = withoutEmpty(one)
      return own === undefined ? [] : [[name, own]]
    })
    return kept.length > 0 ? Object.fromEntries(kept) : undefined
  }
  return value === '' || value === null ? undefined : value
}

/** The texts of which a signature may cover one, the one of the document first. */
export function signedTexts(card: JsonObject): string[] {
  const { signatures: _, ...rest } = card
  return [...new Set([canonical(withoutUsual('Card', rest)), canonical(withoutEmpty(rest) ?? {})])]
}
