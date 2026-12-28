/**
 * CAG-2's fake Specs MCP server: the tools of platform-api's `nexgile-specs` server, as its `tools/list` offers them
 * (the names, titles and descriptions of `SPECS_MCP_TOOLS`, each input as JSON Schema), over the plain JSON-RPC POST
 * that `infra/dev/fake-oauth-mcp.ts` speaks. One work item, held in memory, answers the tools the work item skill
 * uses: `get_work_item`, `read_spec_document`, `list_document_comments`, `update_work_item_status`,
 * `link_pull_request` and `add_comment`, and CAG-3's `search_knowledge` and `read_knowledge_file` over the knowledge
 * files given (the team's Agent operating guide). Every input is checked with the real input schema and every answer
 * with the real output schema, so a call the real server would refuse is refused here too (`invalid_input`, as
 * `runTool` does).
 *
 * The rules kept from SPC-10 and HND-01: each change raises the item's version; `expectedVersion` older than the item
 * answers `version_conflict`; In progress assigns an unassigned item to the caller and answers `assigned_to_other` on
 * someone else's item without `takeOver`; Blocked needs a note (`blocked_reason_required`); Done needs a merged linked
 * pull request (`needs_person`); `link_pull_request` takes a github.com pull request address only (`parsePullRequestUrl`,
 * `invalid_input` otherwise, as SPC-10's `addLink`), of one of the item's repositories (`repository_not_connected`), and
 * keeps it as `https://github.com/<owner>/<name>/pull/<number>`; comments and links leave the version as it is; a
 * `requestId` used again answers the first result without writing (`request_id_reused` when the tool differs).
 * `search_knowledge` finds a file whose name or text holds every word of the query (a "phrase" as one), in the item's
 * project or the organisation (`projectId` null), and `read_knowledge_file` reads it in pages of 50,000 characters
 * (`next`), or the part under one heading (`section`).
 * Any other tool answers `unavailable`. Not a model of the database: only what a coding agent's run needs.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { parsePullRequestUrl, WORK_ITEM_STATUS_NAMES } from '@nexgile/platform-client'
import { isSpecsMcpToolName, SPECS_MCP_SERVER_NAME, SPECS_MCP_TOOLS, type SpecsMcpErrorCode, type SpecsMcpToolName, type SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'

export interface FakeSpecsDocument {
  id: string
  kind: 'requirements' | 'design' | 'tasks'
  revision: number
  markdown: string
}

export interface FakeSpecsItem {
  key: string
  title: string
  brief: string
  acceptance: string[]
  /** `owner/name` of the spec's repository and the project's repositories. */
  repository: string
  defaultBranch: string
  spec: { slug: string; title: string; documents: FakeSpecsDocument[] }
  /** Assigned to someone else at first (to try `assigned_to_other`); the caller when null after a claim. */
  assignee?: { id: string; name: string } | null
  /** CAG-3: the knowledge files `search_knowledge` and `read_knowledge_file` serve (the project's, or the organisation's with `projectId` null). */
  knowledge?: FakeKnowledgeFile[]
}

export interface FakeKnowledgeFile {
  id: string
  name: string
  /** The item's project (`FAKE_SPECS_PROJECT.id`), or null for one of the organisation's own files. */
  projectId: string | null
  markdown: string
}

export interface FakeSpecsCall {
  tool: string
  arguments: unknown
  /** `ok` or the tool error's code. */
  result: string
}

export interface FakeSpecsMcp {
  /** The MCP endpoint, `http://127.0.0.1:<port>/mcp`. */
  url: string
  /** Every `tools/call`, oldest first. */
  calls: FakeSpecsCall[]
  /** The item as it is now (status, assignee, links, comments, version). */
  item(): Readonly<FakeItemState>
  /** Marks a linked pull request merged (a person merged it). */
  mergePullRequest(url: string): void
  /** A person (re)assigns the item, or unassigns it with null; raises the version. */
  assign(person: { id: string; name: string } | null): void
  /** CAG-3: the team changes its knowledge files (writes or deletes the Agent operating guide). */
  setKnowledge(files: FakeKnowledgeFile[]): void
  close(): Promise<void>
}

interface FakeItemState {
  id: string
  key: string
  status: 'ready' | 'in_progress' | 'in_review' | 'blocked' | 'done'
  assignee: { id: string; name: string } | null
  blockedReason: string | null
  links: Array<{ id: string; url: string; state: 'open' | 'merged' }>
  comments: Array<{ id: string; body: string }>
  version: number
}

/** The person the client signed in as. */
export const FAKE_SPECS_CALLER = { id: '0b5c1d36-2a6f-4c55-9a0f-2f0f6b1e5a11', name: 'Eddie Editor' }
const PROJECT = { id: '5d9a3f0e-8f3b-4d4b-9d71-0f4e6c2b7a10', key: 'SPD', name: 'Specs demo' }
/** The item's project, for knowledge files of the project. */
export const FAKE_SPECS_PROJECT: Readonly<typeof PROJECT> = PROJECT
const KNOWLEDGE_PAGE = 50_000
const ORGANISATION = 'acme-dev'
const WEB = 'https://app.nexgile.test/o/acme-dev/specs'

class ToolFailure extends Error {
  constructor(readonly code: SpecsMcpErrorCode, message: string) {
    super(message)
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', (c: Buffer) => { body += c.toString() })
    req.on('end', () => resolve(body))
    req.on('error', reject)
  })
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify(body))
}

/** The tools as platform-api's `tools/list` offers them. */
export function specsToolList(): Array<{ name: string; title: string; description: string; inputSchema: Record<string, unknown> }> {
  return Object.entries(SPECS_MCP_TOOLS).map(([name, def]) => {
    const { $schema: _drop, ...inputSchema } = z.toJSONSchema(def.input, { io: 'input' }) as Record<string, unknown>
    return { name, title: def.title, description: def.description, inputSchema }
  })
}

export async function startFakeSpecsMcp(given: FakeSpecsItem): Promise<FakeSpecsMcp> {
  const spec: FakeSpecsItem = { ...given }
  const calls: FakeSpecsCall[] = []
  const state: FakeItemState = {
    id: randomUUID(),
    key: spec.key,
    status: 'ready',
    assignee: spec.assignee ?? null,
    blockedReason: null,
    links: [],
    comments: [],
    version: 1,
  }
  const done = new Map<string, { tool: string; result: unknown }>()

  const itemAnswer = (): SpecsMcpToolOutput<'get_work_item'> => ({
    organisation: ORGANISATION,
    project: PROJECT,
    id: state.id,
    key: state.key,
    title: spec.title,
    status: state.status,
    // WI-4: the status's name (a project without its own statuses: the built-in one)
    statusName: WORK_ITEM_STATUS_NAMES[state.status],
    priority: 'medium',
    type: 'feature',
    assignee: state.assignee,
    blockedReason: state.blockedReason,
    labels: [],
    startDate: null,
    dueDate: null,
    brief: spec.brief,
    acceptance: spec.acceptance,
    dependencies: [],
    links: state.links.map(l => ({ kind: 'pull_request' as const, url: l.url, state: l.state, title: null })),
    context: [],
    spec: { slug: spec.spec.slug, title: spec.spec.title, repository: spec.repository, documents: spec.spec.documents.map(d => ({ id: d.id, kind: d.kind, revision: d.revision })) },
    repositories: [{ fullName: spec.repository, defaultBranch: spec.defaultBranch }],
    url: `${WEB}/${PROJECT.key}/items/${state.key}`,
    version: state.version,
  })

  const sameItem = (ref: string) => {
    if (ref !== state.key && ref !== state.id) throw new ToolFailure('not_found', `The work item ${ref} was not found, or you cannot open it.`)
  }

  const run = (name: SpecsMcpToolName, input: any): unknown => {
    switch (name) {
      case 'get_work_item':
        sameItem(input.item)
        return itemAnswer()
      case 'read_spec_document': {
        const doc = spec.spec.documents.find(d => (input.document ? d.id === input.document : input.spec === spec.spec.slug && d.kind === input.kind))
        if (!doc) throw new ToolFailure('not_found', 'The document was not found, or you cannot open it.')
        const offset = input.offset ?? 0
        const markdown = doc.markdown.slice(offset, offset + (input.limit ?? 100_000))
        return { id: doc.id, kind: doc.kind, revision: doc.revision, markdown, offset, total: doc.markdown.length, truncated: offset + markdown.length < doc.markdown.length }
      }
      case 'list_document_comments':
        if (!spec.spec.documents.some(d => d.id === input.document)) throw new ToolFailure('not_found', 'The document was not found, or you cannot open it.')
        return { threads: [], openFindings: { contradicts: 0, missing: 0, unclear: 0, twice: 0, differs: 0 }, nextCursor: null }
      case 'update_work_item_status': {
        sameItem(input.item)
        if (input.status === 'blocked' && !input.note) throw new ToolFailure('blocked_reason_required', 'Say what blocks the item: blocked needs a note, which becomes its reason.')
        if (input.expectedVersion !== undefined && input.expectedVersion !== state.version) throw new ToolFailure('version_conflict', `The item changed since version ${input.expectedVersion}: read it again.`)
        if (input.status === 'in_progress' && state.assignee && state.assignee.id !== FAKE_SPECS_CALLER.id && !input.takeOver) {
          throw new ToolFailure('assigned_to_other', `${state.key} is assigned to ${state.assignee.name}. Ask them, or take it over with takeOver.`)
        }
        if (input.status === 'done' && !state.links.some(l => l.state === 'merged')) throw new ToolFailure('needs_person', 'Done needs a merged linked pull request, or a person.')
        if (input.status === 'in_progress') state.assignee = FAKE_SPECS_CALLER
        if (state.status !== input.status) {
          state.status = input.status
          state.blockedReason = input.status === 'blocked' ? input.note : null
          if (input.note) state.comments.push({ id: randomUUID(), body: input.note })
          state.version++
        }
        return { key: state.key, status: state.status, statusName: WORK_ITEM_STATUS_NAMES[state.status], assignee: state.assignee, version: state.version }
      }
      case 'link_pull_request': {
        sameItem(input.item)
        const pr = parsePullRequestUrl(input.url)
        if (!pr) throw new ToolFailure('invalid_input', 'The request did not pass validation.')
        if (pr.repo.toLowerCase() !== spec.repository.toLowerCase()) throw new ToolFailure('repository_not_connected', "This pull request's repository is not connected to the project.")
        const url = `https://github.com/${spec.repository}/pull/${pr.number}`
        const existing = state.links.find(l => l.url === url)
        if (existing) return { link: { id: existing.id, url: existing.url, state: existing.state }, version: state.version }
        const link = { id: randomUUID(), url, state: 'open' as const }
        state.links.push(link)
        return { link, version: state.version }
      }
      case 'search_knowledge': {
        if (input.project !== undefined && input.project !== PROJECT.key && input.project !== PROJECT.id) throw new ToolFailure('not_found', `The project ${input.project} was not found, or you cannot open it.`)
        const terms = [...String(input.query).matchAll(/"([^"]+)"|(\S+)/g)].map(m => (m[1] ?? m[2]!).toLowerCase())
        const files = (spec.knowledge ?? []).filter(f => f.projectId === null || (input.project !== undefined && f.projectId === PROJECT.id))
        const hits = files
          .filter(f => terms.every(t => `${f.name}\n${f.markdown}`.toLowerCase().includes(t)))
          .slice(0, input.limit ?? 8)
          .map((f, i) => ({ organisation: ORGANISATION, fileId: f.id, name: f.name, version: 1, projectId: f.projectId, folderPath: [], headingPath: [], snippet: f.markdown.slice(0, 300), score: 1 / (i + 1) }))
        return { hits }
      }
      case 'read_knowledge_file': {
        const file = (spec.knowledge ?? []).find(f => f.id === input.fileId)
        if (!file) throw new ToolFailure('not_found', 'The knowledge file was not found, or you cannot open it.')
        let text = file.markdown
        if (input.section) {
          const at = text.split('\n').findIndex(l => /^#{1,6} /.test(l) && l.replace(/^#{1,6} /, '').trim() === input.section)
          if (at < 0) throw new ToolFailure('not_found', `The file has no heading "${input.section}".`)
          const lines = text.split('\n').slice(at)
          const level = /^#+/.exec(lines[0]!)![0].length
          const end = lines.findIndex((l, i) => i > 0 && new RegExp(`^#{1,${level}} `).test(l))
          text = lines.slice(0, end < 0 ? undefined : end).join('\n')
        }
        const from = input.cursor ? Number(input.cursor) : 0
        const page = text.slice(from, from + KNOWLEDGE_PAGE)
        const next = from + page.length < text.length ? String(from + page.length) : null
        return { fileId: file.id, name: file.name, folderPath: [], documentId: null, version: 1, status: 'ready', text: page, total: text.length, next }
      }
      case 'add_comment': {
        sameItem(input.item)
        const comment = { id: randomUUID(), body: input.body }
        state.comments.push(comment)
        return { comment: { id: comment.id, url: `${WEB}/${PROJECT.key}/items/${state.key}#comment-${comment.id}` } }
      }
      default:
        throw new ToolFailure('unavailable', `${name} is not offered by the fake Specs MCP server.`)
    }
  }

  const callTool = (name: string, args: unknown) => {
    const fail = (code: SpecsMcpErrorCode, message: string) => {
      calls.push({ tool: name, arguments: args, result: code })
      return { isError: true, content: [{ type: 'text', text: `${code}: ${message}` }], structuredContent: { code, message } }
    }
    if (!isSpecsMcpToolName(name)) return null
    const def = SPECS_MCP_TOOLS[name]
    const parsed = def.input.safeParse(args ?? {})
    if (!parsed.success) return fail('invalid_input', `The arguments are not valid: ${parsed.error.issues.slice(0, 10).map(i => `${i.path.join('.') || '(arguments)'}: ${i.message}`).join('; ')}`)
    const requestId = (parsed.data as { requestId?: string }).requestId
    const first = requestId ? done.get(requestId) : undefined
    if (first && first.tool !== name) return fail('request_id_reused', `requestId ${requestId} was used for ${first.tool}.`)
    let result: unknown
    try {
      result = first ? first.result : run(name, parsed.data)
    } catch (err) {
      if (err instanceof ToolFailure) return fail(err.code, err.message)
      throw err
    }
    // The fake's answer must be what the real Specs MCP would answer: a field the real schema gains (KB-2's folderPath,
    // KB-4's documentId) fails here loudly instead of passing a shape the runner would never see.
    const checked = def.output.parse(result)
    if (requestId && !first) done.set(requestId, { tool: name, result: checked })
    calls.push({ tool: name, arguments: args, result: 'ok' })
    return { content: [{ type: 'text', text: JSON.stringify(checked, null, 2) }], structuredContent: checked }
  }

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname !== '/mcp') return json(res, 404, { error: 'not_found' })
    if (req.method !== 'POST') {
      res.statusCode = 405
      res.end()
      return
    }
    let msg: { id?: number | string; method?: string; params?: { protocolVersion?: string; name?: string; arguments?: unknown } }
    try {
      msg = JSON.parse(await readBody(req))
    } catch {
      return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
    }
    if (msg.id === undefined) {
      res.statusCode = 202
      res.end()
      return
    }
    if (msg.method === 'initialize') {
      return json(res, 200, { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: SPECS_MCP_SERVER_NAME, version: '1.0.0' } } })
    }
    if (msg.method === 'tools/list') return json(res, 200, { jsonrpc: '2.0', id: msg.id, result: { tools: specsToolList() } })
    if (msg.method === 'tools/call') {
      let result: ReturnType<typeof callTool>
      try {
        result = callTool(String(msg.params?.name ?? ''), msg.params?.arguments)
      } catch (err) {
        // Answer at once, so a fake that no longer matches the real output schema fails the test with this message
        // instead of leaving the runner's call to time out.
        const message = `The fake Specs MCP could not answer ${msg.params?.name}: ${err instanceof Error ? err.message : String(err)}`
        console.error(message)
        return json(res, 200, { jsonrpc: '2.0', id: msg.id, error: { code: -32603, message } })
      }
      if (!result) return json(res, 200, { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: `Unknown tool ${msg.params?.name}` } })
      return json(res, 200, { jsonrpc: '2.0', id: msg.id, result })
    }
    json(res, 200, { jsonrpc: '2.0', id: msg.id, result: {} })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    calls,
    item: () => state,
    mergePullRequest(url) {
      const link = state.links.find(l => l.url === url)
      if (link) link.state = 'merged'
    },
    assign(person) {
      state.assignee = person
      state.version++
    },
    setKnowledge(files) {
      spec.knowledge = files
    },
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}
