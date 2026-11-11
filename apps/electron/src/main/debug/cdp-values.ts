/**
 * Display text for V8 Inspector values (Runtime.RemoteObject), in the style of a debugger's
 * variables view: strings quoted, objects as `{a: 1, b: {…}}`, arrays as `Array(3) [1, 2, 3]`.
 */

export interface CdpPropertyPreview {
  name: string
  type: string
  value?: string
  subtype?: string
}

export interface CdpObjectPreview {
  type: string
  subtype?: string
  description?: string
  overflow: boolean
  properties: CdpPropertyPreview[]
}

export interface CdpRemoteObject {
  type: string
  subtype?: string
  className?: string
  value?: unknown
  unserializableValue?: string
  description?: string
  objectId?: string
  preview?: CdpObjectPreview
}

const MAX_LENGTH = 200

function truncate(text: string): string {
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH - 1)}…` : text
}

/** `ƒ name` for a function's source text (its description) */
function functionLabel(description: string | undefined): string {
  const source = description ?? ''
  const match = /^(?:async\s+)?(?:function\s*\*?\s*([\w$]*)|class\s+([\w$]+)|([\w$]+)\s*\()/.exec(source)
  const name = match?.[1] || match?.[2] || match?.[3] || ''
  if (source.startsWith('class')) return `class ${name}`
  return `ƒ ${name}${name ? '' : 'anonymous'}()`
}

function previewValue(property: CdpPropertyPreview): string {
  switch (property.type) {
    case 'string':
      return JSON.stringify(property.value ?? '')
    case 'function':
      return 'ƒ'
    case 'object':
      if (property.subtype === 'null') return 'null'
      if (property.subtype === 'array') return property.value ?? 'Array'
      return property.value === 'Object' ? '{…}' : (property.value ?? '{…}')
    default:
      return property.value ?? property.type
  }
}

function formatPreview(preview: CdpObjectPreview, description: string | undefined): string {
  const more = preview.overflow ? ', …' : ''
  if (preview.subtype === 'array' || preview.subtype === 'typedarray') {
    const items = preview.properties.map(previewValue).join(', ')
    return `${description ?? 'Array'} [${items}${more}]`
  }
  if (['map', 'set', 'weakmap', 'weakset', 'regexp', 'date', 'error', 'promise', 'proxy', 'iterator', 'generator'].includes(preview.subtype ?? '')) {
    return description ?? preview.subtype ?? 'Object'
  }
  const items = preview.properties.map(p => `${p.name}: ${previewValue(p)}`).join(', ')
  const prefix = description && description !== 'Object' ? `${description} ` : ''
  return `${prefix}{${items}${more}}`
}

export function describeRemoteObject(object: CdpRemoteObject): string {
  switch (object.type) {
    case 'string':
      return truncate(JSON.stringify(String(object.value ?? '')))
    case 'undefined':
      return 'undefined'
    case 'number':
    case 'boolean':
      return object.unserializableValue ?? object.description ?? String(object.value)
    case 'bigint':
      return object.unserializableValue ?? object.description ?? `${String(object.value)}n`
    case 'symbol':
      return object.description ?? 'Symbol()'
    case 'function':
      return functionLabel(object.description)
    case 'object':
      if (object.subtype === 'null') return 'null'
      if (object.preview) return truncate(formatPreview(object.preview, object.description))
      return truncate(object.description ?? object.className ?? 'Object')
    default:
      return truncate(object.description ?? String(object.value))
  }
}

/** The type shown beside a value */
export function remoteObjectType(object: CdpRemoteObject): string {
  if (object.type === 'object') {
    if (object.subtype === 'null') return 'null'
    return object.className ?? object.subtype ?? 'Object'
  }
  return object.type
}

/** Whether the value has children worth expanding (objects and arrays, not functions) */
export function isExpandable(object: CdpRemoteObject): boolean {
  return object.type === 'object' && object.subtype !== 'null' && !!object.objectId
}
