/**
 * A Figma for tests and the local stack (DSI-5, #1099): the calls of its REST API that Nexgile makes, answered as
 * developers.figma.com and Figma's published types (`@figma/rest-api-spec` 0.33) document them, read on 23 December 2026.
 *
 * | Call | |
 * |---|---|
 * | `GET /v1/files/:key/meta` | name and version of a file |
 * | `GET /v1/files/:key/nodes?ids=` | frames with everything in them, null for one that is not there |
 * | `GET /v1/images/:key?ids=&scale=&format=png` | addresses of pictures, at the host that keeps them |
 * | `GET /v1/files/:key/images`, `POST …/comments`, `POST /v1/dev_resources` | only their scope and their refusal |
 * | `POST /v2/webhooks`, `PUT` and `DELETE /v2/webhooks/:id`, `GET /v2/webhooks?context=file&context_id=` | a webhook of a file, for an account that may edit it |
 *
 * A test makes accounts, tokens with scopes, files and frames, and changes them as a designer does: each change gives the
 * file a new version. `limit` gives an account a number of the tightest calls, after which Figma asks for time. Nothing
 * here calls anything: `message` answers the body that Figma sends to a webhook, and the test sends it.
 */
import { deflateSync } from 'node:zlib'
import type { SourceAnswer, SourceFake, SourceRequest } from './source-server.ts'

export const FIGMA_HOSTS = { api: 'api.figma.com', pictures: 'figma-alpha-api.s3.us-west-2.amazonaws.com' } as const

type Json = Record<string, any>
/** A node as Figma's API has it. */
export type FigmaNode = Json & { id: string; name: string; type: string }

export interface FakeWebhook {
  id: string
  fileKey: string
  endpoint: string
  passcode: string
}

export interface FakeFigma extends SourceFake {
  account(name: string): string
  token(value: string, of: { account: string; scopes?: readonly string[]; expired?: boolean }): void
  file(key: string, name: string, of: { readers: readonly string[]; editors?: readonly string[] }): FakeFigmaFile
  /** This many of the tightest calls are left to the account; then 429 with `retryAfter` seconds. Null: no limit. */
  limit(account: string, calls: number | null, retryAfter?: number): void
  readonly webhooks: FakeWebhook[]
  /** What Figma sends to the webhook. */
  message(webhook: FakeWebhook, event?: 'PING' | 'FILE_UPDATE' | 'FILE_DELETE'): Json
  /** Tightest calls made, for a test that they are few. */
  readonly tightCalls: number
}

export interface FakeFigmaFile {
  readonly key: string
  readonly version: string
  name: string
  /** Puts a frame on the page; answers its id. */
  add(node: FigmaNode): string
  /** A node as it is now, wherever it lies; not for changing it. */
  node(id: string): FigmaNode
  /** Changes a node, wherever it lies, as a designer does. */
  change(id: string, change: Json | ((node: FigmaNode) => void)): void
  remove(id: string): void
  /** The frames on the page: their names and links. */
  frames(): Record<string, string>
  /** The frame's link, as **Copy link to selection** gives it. */
  link(id: string): string
  /** A change that no frame shows: a comment's pin, another page. */
  touch(): void
  /** Nobody sees the file any more, or these. */
  share(readers: readonly string[]): void
}

let ids = 100
const nextId = () => `1:${ids++}`
const color = (hex: string) => ({ r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255, a: 1 })
const fill = (hex: string) => [{ blendMode: 'NORMAL', type: 'SOLID', color: color(hex) }]
const box = (x: number, y: number, width: number, height: number) => ({ absoluteBoundingBox: { x, y, width, height }, absoluteRenderBounds: { x, y, width, height } })

type At = [x: number, y: number, width: number, height: number]
/** Nodes as a designer draws them: places are from the corner of the page. */
export const draw = {
  frame: (name: string, at: At, children: FigmaNode[] = [], over: Json = {}): FigmaNode => ({ id: nextId(), name, type: 'FRAME', scrollBehavior: 'SCROLLS', blendMode: 'PASS_THROUGH', fills: fill('#ffffff'), strokes: [], effects: [], ...box(...at), children, ...over }),
  text: (characters: string, at: At, over: Json = {}): FigmaNode => ({
    id: nextId(), name: characters, type: 'TEXT', blendMode: 'PASS_THROUGH', fills: fill('#111827'), strokes: [], effects: [], ...box(...at), characters,
    style: { fontFamily: 'Inter', fontWeight: 400, fontSize: 16, textAlignHorizontal: 'LEFT', letterSpacing: 0, lineHeightPx: 19.36 }, characterStyleOverrides: [], styleOverrideTable: {}, ...over,
  }),
  rectangle: (name: string, at: At, hex = '#e5e7eb', over: Json = {}): FigmaNode => ({ id: nextId(), name, type: 'RECTANGLE', blendMode: 'PASS_THROUGH', fills: fill(hex), strokes: [], effects: [], cornerRadius: 6, ...box(...at), ...over }),
  /** An instance of a component; `props`: its variant, such as `{ State: 'Error' }`. */
  instance: (component: string, props: Record<string, string>, at: At, children: FigmaNode[] = [], over: Json = {}): FigmaNode => ({
    id: nextId(), name: component, type: 'INSTANCE', blendMode: 'PASS_THROUGH', fills: fill('#dbeafe'), strokes: [], effects: [], ...box(...at), componentId: `component:${component}`,
    componentProperties: Object.fromEntries(Object.entries(props).map(([k, value]) => [k, { value, type: 'VARIANT', boundVariables: {} }])), children, ...over,
  }),
}

/** A frame to pay on: a title, a field in a state, and a button. */
export function payFrame(name = 'Pay', [x, y]: readonly [number, number] = [100, 100], state = 'Default'): FigmaNode {
  return draw.frame(name, [x, y, 375, 300], [
    draw.text(`${name} by card`, [x + 24, y + 24, 200, 24]),
    draw.instance('Field', { State: state }, [x + 24, y + 80, 327, 44], [draw.text('Card number', [x + 36, y + 92, 120, 20])], state === 'Error' ? { fills: fill('#fecaca') } : {}),
    draw.instance('Button', { State: 'Enabled' }, [x + 24, y + 220, 327, 48], [draw.text('Pay now', [x + 140, y + 232, 90, 24])]),
  ])
}

/** The id of the node with these words. */
export function wordsIn(node: FigmaNode, words: string): string {
  for (const { node: n } of everyNode([node])) if (n.characters === words) return n.id
  throw new Error(`the frame has no words ${words}`)
}

/** The scope that each call needs, and how tight Figma's limit of it is. */
const CALLS: ReadonlyArray<{ method: string; path: RegExp; scope: string; tight?: true }> = [
  { method: 'GET', path: /^\/v1\/files\/([^/]+)\/meta$/, scope: 'file_metadata:read' },
  { method: 'GET', path: /^\/v1\/files\/([^/]+)\/nodes$/, scope: 'file_content:read', tight: true },
  { method: 'GET', path: /^\/v1\/files\/([^/]+)\/images$/, scope: 'file_content:read' },
  { method: 'GET', path: /^\/v1\/images\/([^/]+)$/, scope: 'file_content:read', tight: true },
  { method: 'POST', path: /^\/v1\/files\/([^/]+)\/comments$/, scope: 'file_comments:write' },
  { method: 'POST', path: /^\/v1\/dev_resources$/, scope: 'file_dev_resources:write' },
  { method: 'POST', path: /^\/v2\/webhooks$/, scope: 'webhooks:write' },
  { method: 'GET', path: /^\/v2\/webhooks$/, scope: 'webhooks:read' },
  { method: 'PUT', path: /^\/v2\/webhooks\/([^/]+)$/, scope: 'webhooks:write' },
  { method: 'DELETE', path: /^\/v2\/webhooks\/([^/]+)$/, scope: 'webhooks:write' },
]
const READING = ['current_user:read', 'file_content:read', 'file_metadata:read'] as const

const error = (status: number, err: string): SourceAnswer => ({ status, body: { status, err } })

interface StoredFile {
  key: string
  name: string
  version: number
  readers: Set<string>
  editors: Set<string>
  page: FigmaNode[]
  changedAt: string
}

/** Each node under these, with the list it is in. */
function* everyNode(nodes: FigmaNode[]): Generator<{ node: FigmaNode; in: FigmaNode[] }> {
  for (const node of nodes) {
    yield { node, in: nodes }
    if (Array.isArray(node.children)) yield* everyNode(node.children)
  }
}

export function createFakeFigma(options: { now?: () => number } = {}): FakeFigma {
  const now = options.now ?? Date.now
  const files = new Map<string, StoredFile>()
  const tokens = new Map<string, { account: string; scopes: ReadonlySet<string>; expired: boolean }>()
  const limits = new Map<string, { left: number; retryAfter: number }>()
  const pictures = new Map<string, FigmaNode & { scale: number }>()
  const webhooks: FakeWebhook[] = []
  let versions = 2_100_000_000
  let tightCalls = 0

  const moved = (file: StoredFile) => {
    file.version = ++versions
    file.changedAt = new Date(now()).toISOString()
  }
  const find = (file: StoredFile, id: string) => {
    for (const found of everyNode(file.page)) if (found.node.id === id) return found
    return null
  }
  const seenBy = (key: string, account: string) => {
    const file = files.get(key)
    return file && (file.readers.has(account) || file.editors.has(account)) ? file : null
  }

  function nodesOf(file: StoredFile, wanted: string[]): SourceAnswer {
    const nodes: Record<string, Json | null> = {}
    for (const id of wanted) {
      const node = find(file, id)?.node
      if (!node) {
        nodes[id] = null
        continue
      }
      const components: Json = {}
      const componentSets: Json = {}
      for (const { node: n } of everyNode([node])) {
        if (n.type !== 'INSTANCE') continue
        const set = `set:${n.componentId}`
        components[n.componentId] = { key: '8b1a', name: Object.entries(n.componentProperties as Json).map(([k, v]) => `${k}=${v.value}`).join(', ') || n.componentId.slice('component:'.length), description: '', remote: false, componentSetId: set, documentationLinks: [] }
        componentSets[set] = { key: '9c2b', name: n.componentId.slice('component:'.length), description: '', remote: false }
      }
      nodes[id] = { document: structuredClone(node), components, componentSets, schemaVersion: 0, styles: {} }
    }
    return { status: 200, body: { name: file.name, lastModified: file.changedAt, thumbnailUrl: `https://${FIGMA_HOSTS.pictures}/thumbnails/${file.key}`, version: String(file.version), role: 'viewer', editorType: 'figma', linkAccess: 'view', nodes } }
  }

  function picturesOf(file: StoredFile, wanted: string[], scale: number): SourceAnswer {
    const images: Record<string, string | null> = {}
    for (const id of wanted) {
      const node = find(file, id)?.node
      if (!node || node.visible === false) {
        images[id] = null
        continue
      }
      const name = crypto.randomUUID()
      pictures.set(name, { ...structuredClone(node), scale } as FigmaNode & { scale: number })
      images[id] = `https://${FIGMA_HOSTS.pictures}/images/${name}`
    }
    return { status: 200, body: { err: null, images } }
  }

  function makeHook(account: string, body: Json): SourceAnswer {
    if (typeof body.event_type !== 'string' || typeof body.endpoint !== 'string' || typeof body.passcode !== 'string') return error(400, 'Missing required field')
    if (body.passcode.length > 100 || body.context !== 'file') return error(400, 'Invalid parameter')
    const file = seenBy(body.context_id, account)
    if (!file) return error(404, 'Not found')
    if (!file.editors.has(account)) return error(403, 'You need edit access to this file')
    if (webhooks.filter((w) => w.fileKey === file.key).length >= 3) return error(400, 'This file has too many webhooks')
    const hook = { id: String(700 + webhooks.length + versions), fileKey: file.key, endpoint: body.endpoint, passcode: body.passcode }
    webhooks.push(hook)
    return { status: 200, body: { id: hook.id, event_type: body.event_type, team_id: '', context: 'file', context_id: file.key, plan_api_id: '1', status: 'ACTIVE', client_id: null, passcode: '', endpoint: hook.endpoint, description: body.description ?? null } }
  }

  const fake: FakeFigma = {
    answersFor: (host) => host === FIGMA_HOSTS.api || host === FIGMA_HOSTS.pictures,

    handle(request: SourceRequest): SourceAnswer {
      const { pathname, searchParams } = request.url
      if (request.host === FIGMA_HOSTS.pictures) {
        // a signed address: a token has no business here
        if (request.headers['x-figma-token'] || request.headers.authorization) return { status: 400, headers: { 'content-type': 'application/xml' }, body: '<Error><Code>InvalidArgument</Code></Error>' }
        const node = pictures.get(pathname.split('/').at(-1)!)
        return node ? { status: 200, headers: { 'content-type': 'image/png' }, body: pngOf(node, node.scale) } : { status: 403, headers: { 'content-type': 'application/xml' }, body: '<Error><Code>AccessDenied</Code></Error>' }
      }
      const token = tokens.get(request.headers['x-figma-token'] ?? '')
      if (!token) return error(403, 'Invalid token')
      if (token.expired) return error(403, 'Token expired')
      const call = CALLS.find((c) => c.method === request.method && c.path.test(pathname))
      if (!call) return error(404, 'Not found')
      if (!token.scopes.has(call.scope)) return error(403, `Invalid scope(s): ${[...token.scopes].join(', ')}. This endpoint requires the ${call.scope} scope`)
      const { account } = token
      if (call.tight) {
        const limit = limits.get(account)
        if (limit && limit.left <= 0) return { ...error(429, 'Rate limit exceeded'), headers: { 'retry-after': String(limit.retryAfter), 'x-figma-plan-tier': 'org', 'x-figma-rate-limit-type': 'low', 'x-figma-upgrade-link': 'https://www.figma.com/files?upgrade' } }
        if (limit) limit.left--
        tightCalls++
      }
      const key = decodeURIComponent(call.path.exec(pathname)?.[1] ?? '')
      let body: Json = {}
      if (request.body.length > 0) {
        try {
          body = JSON.parse(new TextDecoder().decode(request.body))
        } catch {
          return error(400, 'Invalid JSON')
        }
      }
      if (call.path.source.includes('webhooks')) {
        if (request.method === 'POST') return makeHook(account, body)
        if (request.method === 'GET') {
          const of = files.get(searchParams.get('context_id') ?? '')
          const seen = of?.editors.has(account) ? webhooks.filter((w) => w.fileKey === of.key) : []
          return { status: 200, body: { webhooks: seen.map((w) => ({ id: w.id, event_type: 'FILE_UPDATE', context: 'file', context_id: w.fileKey, endpoint: w.endpoint, passcode: '', status: 'ACTIVE' })), pagination: {} } }
        }
        const at = webhooks.findIndex((w) => w.id === key && files.get(w.fileKey)?.editors.has(account))
        if (at === -1) return error(404, 'Not found')
        if (request.method === 'DELETE') return { status: 200, body: webhooks.splice(at, 1)[0]! }
        const hook = webhooks[at]!
        if (typeof body.endpoint === 'string') hook.endpoint = body.endpoint
        if (typeof body.passcode === 'string') hook.passcode = body.passcode
        return { status: 200, body: { id: hook.id, event_type: 'FILE_UPDATE', context: 'file', context_id: hook.fileKey, endpoint: hook.endpoint, passcode: '', status: 'ACTIVE' } }
      }
      if (request.method === 'POST') return error(400, 'Missing required field')
      const file = seenBy(key, account)
      if (!file) return error(404, 'Not found')
      const wanted = (searchParams.get('ids') ?? '').split(',').filter(Boolean)
      if (pathname.endsWith('/meta')) {
        const user = { id: '1', handle: 'Dana Designer', img_url: '' }
        return { status: 200, body: { file: { name: file.name, folder_name: 'Shop', last_touched_at: file.changedAt, creator: user, last_touched_by: user, editorType: 'figma', role: 'viewer', link_access: 'view', url: `https://www.figma.com/design/${file.key}`, version: String(file.version) } } }
      }
      if (pathname.endsWith('/images')) return { status: 200, body: { error: false, status: 200, meta: { images: {} } } }
      if (wanted.length === 0) return error(400, 'ids is a required parameter')
      return pathname.startsWith('/v1/images/') ? picturesOf(file, wanted, Number(searchParams.get('scale') ?? 1)) : nodesOf(file, wanted)
    },

    failure(status) {
      if (status === 429) return error(429, 'Rate limit exceeded')
      return error(status, status >= 500 ? 'Internal server error' : status === 403 ? 'Invalid token' : 'Not found')
    },

    account: (name) => name,
    token(value, { account, scopes = READING, expired = false }) {
      tokens.set(value, { account, scopes: new Set(scopes), expired })
    },
    file(key, name, { readers, editors = [] }) {
      const file: StoredFile = { key, name, version: ++versions, readers: new Set(readers), editors: new Set(editors), page: [], changedAt: new Date(now()).toISOString() }
      files.set(key, file)
      return {
        key,
        get version() {
          return String(file.version)
        },
        get name() {
          return file.name
        },
        set name(to: string) {
          file.name = to
          moved(file)
        },
        add(node) {
          file.page.push(node)
          moved(file)
          return node.id
        },
        node(id) {
          const found = find(file, id)
          if (!found) throw new Error(`the made-up file has no node ${id}`)
          return found.node
        },
        change(id, change) {
          const found = find(file, id)
          if (!found) throw new Error(`the made-up file has no node ${id}`)
          if (typeof change === 'function') change(found.node)
          else Object.assign(found.node, change)
          moved(file)
        },
        remove(id) {
          const found = find(file, id)
          if (!found) throw new Error(`the made-up file has no node ${id}`)
          found.in.splice(found.in.indexOf(found.node), 1)
          moved(file)
        },
        frames() {
          return Object.fromEntries(file.page.map((n) => [n.name, this.link(n.id)]))
        },
        link: (id) => `https://www.figma.com/design/${key}/${encodeURIComponent(name.replaceAll(' ', '-'))}?node-id=${id.replaceAll(':', '-')}&t=made-up-0`,
        touch: () => moved(file),
        share(readers) {
          file.readers = new Set(readers)
          file.editors = new Set()
        },
      }
    },
    limit(account, calls, retryAfter = 3600) {
      if (calls === null) limits.delete(account)
      else limits.set(account, { left: calls, retryAfter })
    },
    webhooks,
    message(webhook, event = 'FILE_UPDATE') {
      const base = { event_type: event, passcode: webhook.passcode, timestamp: new Date(now()).toISOString(), webhook_id: webhook.id }
      return event === 'PING' ? base : { ...base, file_key: webhook.fileKey, file_name: files.get(webhook.fileKey)?.name ?? '' }
    },
    get tightCalls() {
      return tightCalls
    },
  }
  return fake
}

/** Moves a node with everything in it. */
export function moveBy(node: FigmaNode, x: number, y: number): void {
  for (const { node: n } of everyNode([node])) for (const key of ['absoluteBoundingBox', 'absoluteRenderBounds']) n[key] = { ...n[key], x: n[key].x + x, y: n[key].y + y }
}

// ── pictures ─────────────────────────────────────────────────────────────────

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  let crc = 0xffffffff
  for (const b of body) crc = crcTable[(crc ^ b) & 0xff]! ^ (crc >>> 8)
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4)
  return out
}

/** A drawing of a frame: each part in its colour, and each word as a line. */
export function pngOf(node: FigmaNode, scale: number): Uint8Array {
  const at = node.absoluteBoundingBox
  const [width, height] = [Math.max(1, Math.round(at.width * scale)), Math.max(1, Math.round(at.height * scale))]
  const rows = Buffer.alloc((width * 3 + 1) * height, 0xff)
  for (let y = 0; y < height; y++) rows[y * (width * 3 + 1)] = 0
  const rectangle = (x: number, y: number, w: number, h: number, c: { r: number; g: number; b: number }) => {
    const [left, right] = [Math.max(0, Math.round(x)), Math.min(width, Math.round(x + w))]
    for (let row = Math.max(0, Math.round(y)); row < Math.min(height, Math.round(y + h)); row++) {
      for (let column = left; column < right; column++) rows.set([c.r * 255, c.g * 255, c.b * 255], row * (width * 3 + 1) + 1 + column * 3)
    }
  }
  for (const { node: n } of everyNode([node])) {
    const paint = n.fills?.find((f: Json) => f.type === 'SOLID' && f.visible !== false)
    if (!paint || n.visible === false) continue
    const b = n.absoluteBoundingBox
    const [x, y] = [(b.x - at.x) * scale, (b.y - at.y) * scale]
    if (n.type !== 'TEXT') rectangle(x, y, b.width * scale, b.height * scale, paint.color)
    else {
      let left = x
      for (const word of String(n.characters).split(/\s+/)) {
        rectangle(left, y + b.height * scale * 0.3, word.length * 7 * scale, b.height * scale * 0.4, paint.color)
        left += (word.length + 1) * 7 * scale
      }
    }
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}
