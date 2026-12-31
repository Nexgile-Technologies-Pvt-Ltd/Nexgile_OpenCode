/**
 * Everything connected to one thing of a project (LNK-1): what a requirement was decided in and who asked for it, its
 * design, the work, the pull requests, the code and the tests, in one answer for every kind of page.
 *
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/connections?of=<kind>:<id>&depth=   specs.connections.get   specs.document.read
 *
 * - **`of`** names the thing, as `ref` of a node does: `spec:<spec id>`, `feature:`, `design:` or `page:<document id>`,
 *   `requirement:` or `criterion:<document id>/<its number>`, `work_item:`, `theme:`, `knowledge:` and `test:<id>`,
 *   `pull_request:<host>/<owner/name>#<number>`. `document:<document id>` stands for whichever page the document is.
 *   A work item, a test and a theme can be named by their key too: `work_item:SHOP-2`, `test:TC-1`, `theme:THM-3`.
 *   What is not there, is of another project or may not be opened is 404.
 * - **`nodes`** holds the thing itself first, then each connected thing once. One the person may not open is
 *   `{ ref, kind, hidden: true }`: its `ref` counts within the answer and says nothing.
 * - **`edges`** say how two of them hang together, read from `from` to `to`: a criterion is *decided in* a meeting, *asked
 *   by* a theme, *designed in* a design, *built by* a work item, *proved by* a test; a feature is *changed by* a spec.
 *   `refers_to` is a link that says no more than that. `contradicts` has no direction.
 * - **`depth`** 1 is one step away. With 3 each step goes on from the last one, towards the source or towards the code and
 *   the tests, never back and across, so that the answer stays with the thing.
 * - Over {@link CONNECTIONS_MAX_NODES} things the largest kinds are cut: `groups` says how many there are of each and in
 *   which state, and `group=<kind>&offset=` answers them page by page, with their edges.
 * - `missing` names what could not be read just now, `closed` what the person may not read at all (tests, feedback).
 *
 * GET …/connections/evidence?of=&paper=&timeZone=      specs.connections.evidence        specs.document.read   (LNK-4)
 * GET …/connections/evidence/check?sha256=             specs.connections.checkEvidence   specs.document.read
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { EvidenceCheck, EvidenceCheckQuery } from './specs-evidence.ts'
import { AcceptRestrictedQuery } from './specs-restricted.ts'
import { REQUIREMENT_SOURCE_KINDS } from './specs-sources.ts'
import { TimeZone } from './workspaces.ts'

export const CONNECTION_KINDS = ['knowledge', 'source', 'theme', 'feedback', 'feature', 'spec', 'page', 'requirement', 'criterion', 'design', 'work_item', 'pull_request', 'code', 'test'] as const
export type ConnectionKind = (typeof CONNECTION_KINDS)[number]

/** The kinds that `of` can name; the others are only ends of an answer. */
export const CONNECTION_STARTS = ['knowledge', 'theme', 'feature', 'spec', 'page', 'requirement', 'criterion', 'design', 'work_item', 'pull_request', 'test'] as const satisfies readonly ConnectionKind[]

export const CONNECTION_MEANINGS = ['decided_in', 'asked_by', 'designed_in', 'built_by', 'proved_by', 'changed_by', 'contradicts', 'refers_to'] as const
export type ConnectionMeaning = (typeof CONNECTION_MEANINGS)[number]

/** What is read apart from the rest: each can be `missing` or `closed` without the others. */
export const CONNECTION_PARTS = ['documents', 'sources', 'feedback', 'work', 'tests', 'code'] as const
export type ConnectionPart = (typeof CONNECTION_PARTS)[number]

/**
 * Whether a criterion holds, or what a test says of it: a test passed on what it says today (`proved`) or on what it said
 * before (`was_proved`), the last result is a failure, none has run, or there is none.
 */
export const PROOF_STATES = ['failed', 'proved', 'was_proved', 'not_run', 'no_test'] as const
export type ProofState = (typeof PROOF_STATES)[number]

export const CONNECTIONS_MAX_NODES = 200
/** `of` as people and programs write it: a repository's name and a heading's slug are the longest. */
export const CONNECTION_REF_MAX_CHARS = 600
/** The places of a document that one edge names. */
export const CONNECTION_PLACES_MAX = 20

/** The one thing a box says besides its title; the words are the screen's own. */
export const ConnectionFact = z.discriminatedUnion('code', [
  /** The last result of a test that says something, and when that was. */
  z.strictObject({ code: z.literal('result'), result: z.enum(['pass', 'fail', 'blocked']), at: Timestamp }),
  /** Of `total` tests or work items `done` passed or are done. */
  z.strictObject({
    code: z.enum(['tests', 'items']),
    total: z.number().int().min(0),
    done: z.number().int().min(0),
    /** Drafts of tests beside them: nobody runs one, and it proves nothing. */
    drafts: z.number().int().min(1).optional(),
  }),
  /** How many people a theme comes from. */
  z.strictObject({ code: z.literal('people'), count: z.number().int().min(0) }),
  /** In how many places of the thing asked about (a file) or of the code. */
  z.strictObject({ code: z.literal('places'), count: z.number().int().min(1) }),
  /** The heading the words stand under. */
  z.strictObject({ code: z.literal('heading'), text: z.string().max(300) }),
  /** The lines of a file of code. */
  z.strictObject({ code: z.literal('lines'), from: z.number().int().min(1), to: z.number().int().min(1).nullable() }),
  /** Who said it, and when. */
  z.strictObject({ code: z.literal('said'), name: z.string().max(200).nullable(), at: Timestamp }),
  /** SOU-5: how well a ticket or a change request fits the rule that it may be the reason of, 0 to 100. Compared, and not said by a person. */
  z.strictObject({ code: z.literal('fits'), fit: z.number().int().min(0).max(100) }),
  /** In a recorded meeting: so many seconds after its beginning. */
  z.strictObject({ code: z.literal('minute'), second: z.number().int().min(0) }),
  /** The project's own name of a status. */
  z.strictObject({ code: z.literal('status'), name: z.string().max(40) }),
  /** A work item that was finished before the project was planned here (PAS-2). */
  z.strictObject({ code: z.literal('from_past') }),
])
export type ConnectionFact = z.infer<typeof ConnectionFact>

/** What an address of the web app, or of another system, is made of. */
export const ConnectionPlace = z.strictObject({
  documentId: Id.optional(),
  documentKind: z.string().max(40).optional(),
  /** The spec, by its slug, of a document that belongs to one. */
  spec: z.string().max(64).optional(),
  /** The name of a document that belongs to none. */
  name: z.string().max(64).optional(),
  /** The title of the page or the spec that a place, or a spec's design, belongs to. */
  page: z.string().max(400).optional(),
  /** The place in the text: `1.2`, `REQ-CHK-003`, `#payment-rules`. */
  anchor: z.string().max(200).optional(),
  url: z.string().max(2048).optional(),
  repository: z.string().max(512).optional(),
  path: z.string().max(400).optional(),
  /** The commit at which the lines of code were read. */
  commit: z.string().max(64).optional(),
})
export type ConnectionPlace = z.infer<typeof ConnectionPlace>

const Ref = z.string().min(1).max(CONNECTION_REF_MAX_CHARS)

export const ConnectionNode = z.union([
  z.strictObject({ ref: Ref, kind: z.enum(CONNECTION_KINDS), hidden: z.literal(true) }),
  z.strictObject({
    ref: Ref,
    kind: z.enum(CONNECTION_KINDS),
    /** `SHOP-2`, `TC-1`, `THM-3`, `OP-7`, `1.2`, `#219`; null for a thing without one. */
    key: z.string().max(200).nullable(),
    title: z.string().max(1200),
    /**
     * A proof (`PROOF_STATES`) for a requirement, a criterion and a test; the status of a work item, a theme, a feedback item
     * and a pull request; `open`, `approved`, `empty` (nothing is written yet) or `retired` for a document, `open` or `finished` for a
     * spec; `ok`, `unchecked`, `earlier` (named for words that the rule no longer has), `changed` or `gone` for code; `here`, `withdrawn`, `deleted`, `removed` or `not_in_project` for a knowledge file.
     */
    state: z.string().max(40).nullable(),
    fact: ConnectionFact.nullable(),
    /** What kind of source a `source` is. */
    source: z.enum(REQUIREMENT_SOURCE_KINDS).optional(),
    place: ConnectionPlace,
  }),
])
export type ConnectionNode = z.infer<typeof ConnectionNode>
export type OpenConnectionNode = Exclude<ConnectionNode, { hidden: true }>

/** Words of a knowledge file. In the text of a recorded meeting they have a minute, and somebody who says them. */
export const ConnectionWords = z.strictObject({
  /** The sentence in the file's text, as the `passage` of the file's page and of `specs.knowledge.text` names it. */
  passage: Id,
  quote: z.string().max(1000),
  /** Null: nobody knows who. Only with `second`. */
  speaker: z.string().max(200).nullable().optional(),
  /** So many seconds after the beginning of the meeting. */
  second: z.number().int().min(0).optional(),
})
export type ConnectionWords = z.infer<typeof ConnectionWords>

export const ConnectionEdge = z.strictObject({
  from: Ref,
  to: Ref,
  meaning: z.enum(CONNECTION_MEANINGS),
  /** Which places of a whole document it is about, in the order they were found; left out where the thing itself is the place. */
  places: z.array(z.string().max(200)).max(CONNECTION_PLACES_MAX).optional(),
  /** The words it rests on; the first of `words`, where it has them. */
  quote: z.string().max(1000).optional(),
  /** Every sentence of the knowledge file that it rests on, a meeting's in the order they were said. */
  words: z.array(ConnectionWords).min(1).max(CONNECTION_PLACES_MAX).optional(),
})
export type ConnectionEdge = z.infer<typeof ConnectionEdge>

export const ConnectionGroup = z.strictObject({
  kind: z.enum(CONNECTION_KINDS),
  /** All of this kind, and how many of them are in `nodes`. */
  count: z.number().int().min(1),
  shown: z.number().int().min(0),
  /** How many are in which state (`failed: 2`); things without a state, and hidden ones, are only counted. */
  states: z.record(z.string().max(40), z.number().int().min(1)),
})
export type ConnectionGroup = z.infer<typeof ConnectionGroup>

export const ConnectionsQuery = z.strictObject({
  of: Ref,
  depth: z.coerce.number().int().min(1).max(3).default(1),
  /** Only the things of this kind, from `offset` on. */
  group: z.enum(CONNECTION_KINDS).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})
export type ConnectionsQuery = z.infer<typeof ConnectionsQuery>

export const Connections = z.strictObject({
  /** The thing asked about, as the first node names it. */
  of: Ref,
  nodes: z.array(ConnectionNode).min(1).max(CONNECTIONS_MAX_NODES + 1),
  edges: z.array(ConnectionEdge),
  groups: z.array(ConnectionGroup).max(CONNECTION_KINDS.length),
  missing: z.array(z.enum(CONNECTION_PARTS)).max(CONNECTION_PARTS.length),
  closed: z.array(z.enum(CONNECTION_PARTS)).max(CONNECTION_PARTS.length),
})
export type Connections = z.infer<typeof Connections>

// ── the file of evidence (LNK-4) ────────────────────────────────────────────

/** The requirements that one file holds, a part for each: about twenty pages. */
export const EVIDENCE_MAX_PARTS = 30
export const EVIDENCE_PAPERS = ['a4', 'letter'] as const
export type EvidencePaper = (typeof EVIDENCE_PAPERS)[number]
export const EVIDENCE_MEDIA_TYPE = 'application/pdf'
/** `place`: code is named by its file, its lines and its commit; `lines`: the lines themselves stand there too. */
export const EVIDENCE_CODE = ['place', 'lines'] as const
export type EvidenceCode = (typeof EVIDENCE_CODE)[number]
/** How often a person may have one made in a minute. */
export const EVIDENCE_PER_MINUTE = 20

export const EvidenceQuery = AcceptRestrictedQuery.extend({
  /** A page (`document:`, `feature:`, `design:`, `page:`), a spec (its requirements), or a `requirement:` or `criterion:` of one. */
  of: Ref,
  paper: z.enum(EVIDENCE_PAPERS).default('a4'),
  /** The file is for somebody outside: whoever makes it says whether the code itself goes with it. */
  code: z.enum(EVIDENCE_CODE).default('place'),
  /** The time zone the days are said in (IANA); else UTC. */
  timeZone: TimeZone.optional(),
})
export type EvidenceQuery = z.infer<typeof EvidenceQuery>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })

export const SPECS_CONNECTION_ROUTES = {
  'specs.connections.get': defineRoute({
    id: 'specs.connections.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/connections',
    params: ProjectParams,
    query: ConnectionsQuery,
    response: Connections,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  /**
   * Everything connected as a PDF that can be kept: what was true when it was made, for somebody outside. 422 `limit_reached` with
   * `details` `{ limit: 'evidence_parts', count, max }` for a page of more than `EVIDENCE_MAX_PARTS` requirements.
   */
  'specs.connections.evidence': defineRoute({
    id: 'specs.connections.evidence',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/connections/evidence',
    params: ProjectParams,
    query: EvidenceQuery,
    response: { kind: 'stream', contentTypes: [EVIDENCE_MEDIA_TYPE] },
    // the largest page takes a few seconds, and files are made one after the other
    answerSeconds: 90,
    auth: 'session',
    scope: 'org',
  }),
  /** Whether a file of evidence is as it was made here. */
  'specs.connections.checkEvidence': defineRoute({
    id: 'specs.connections.checkEvidence',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/connections/evidence/check',
    params: ProjectParams,
    query: EvidenceCheckQuery,
    response: EvidenceCheck,
    auth: 'session',
    scope: 'org',
  }),
} as const
