/**
 * SRC-15 (#918): what a confidentiality label lets happen to a knowledge file. The labels of an organisation are its own, which
 * people give, and those that its sources send: Microsoft's sensitivity labels and the labels of Confluence pages. Each has one
 * rule, and of several labels of a file the strictest holds.
 *
 * GET    /api/v1/orgs/:orgId/knowledge-labels               specs.knowledgeLabels.list      every member
 * POST   /api/v1/orgs/:orgId/knowledge-labels               specs.knowledgeLabels.create    knowledge.connect (201)
 * PATCH  /api/v1/orgs/:orgId/knowledge-labels/:labelId      specs.knowledgeLabels.update    knowledge.connect (its rule, its name, its place in the order)
 * DELETE /api/v1/orgs/:orgId/knowledge-labels/:labelId      specs.knowledgeLabels.delete    knowledge.connect (204; one that a person added and no file has)
 * PUT    /api/v1/orgs/:orgId/knowledge-label-settings       specs.knowledgeLabels.settings  knowledge.connect
 * PUT    /api/v1/orgs/:orgId/knowledge/:fileId/label        specs.knowledgeLabels.setOnFile knowledge.manage (a less strict one: also knowledge.connect)
 *
 * `no_copy` takes the text and the stored bytes of files away, which nobody can undo here. A change that does this to files that
 * have both answers 409 `conflict` with `reason: 'takes_contents'` and `files`, until it comes with that number in `takesContentsOf`.
 */
import { z } from 'zod'
import { BIDI_CONTROLS_MESSAGE, Id, isOneLine, noBidiControls, ONE_LINE_MESSAGE, Timestamp } from './common.ts'

/**
 * From the strictest:
 * - `no_copy`: neither the text nor the bytes of its files are kept here;
 * - `search_only`: people find and read them, and no model gets them;
 * - `connections`: only a model on one of the label's AI connections gets them;
 * - `allow`: as a file without a label.
 */
export const KNOWLEDGE_LABEL_RULES = ['no_copy', 'search_only', 'connections', 'allow'] as const
export type KnowledgeLabelRule = (typeof KNOWLEDGE_LABEL_RULES)[number]
export const KnowledgeLabelRule = z.enum(KNOWLEDGE_LABEL_RULES)
/** What may hold for labels that nobody decided on: `connections` names connections, and is a decision. */
export const KNOWLEDGE_LABEL_DEFAULT_RULES = ['no_copy', 'search_only', 'allow'] as const satisfies readonly KnowledgeLabelRule[]
export const KnowledgeLabelDefaultRule = z.enum(KNOWLEDGE_LABEL_DEFAULT_RULES)
export type KnowledgeLabelDefaultRule = z.infer<typeof KnowledgeLabelDefaultRule>

/** Whether `rule` lets less happen than `other`. */
export const stricterLabelRule = (rule: KnowledgeLabelRule, other: KnowledgeLabelRule): boolean => KNOWLEDGE_LABEL_RULES.indexOf(rule) < KNOWLEDGE_LABEL_RULES.indexOf(other)

/** Whose label it is: the organisation's own, a sensitivity label of Microsoft Purview, or a label of Confluence pages. */
export const KNOWLEDGE_LABEL_ORIGINS = ['own', 'microsoft', 'confluence'] as const
export type KnowledgeLabelOrigin = (typeof KNOWLEDGE_LABEL_ORIGINS)[number]
export const KnowledgeLabelOrigin = z.enum(KNOWLEDGE_LABEL_ORIGINS)

/** Labels that people add (`limit_reached`, `details.limit`: `knowledge_labels`). */
export const KNOWLEDGE_LABELS_ADDED_MAX = 100
/** Labels that the sources of an organisation bring. What comes after them has the label `KNOWLEDGE_LABEL_OTHER`. */
export const KNOWLEDGE_LABELS_FOUND_MAX = 500
export const KNOWLEDGE_LABELS_MAX = KNOWLEDGE_LABELS_ADDED_MAX + KNOWLEDGE_LABELS_FOUND_MAX + 2
export const KNOWLEDGE_LABEL_NAME_MAX_CHARS = 200
/** The name of the label that stands for all that the sources sent after `KNOWLEDGE_LABELS_FOUND_MAX`. */
export const KNOWLEDGE_LABEL_OTHER = '*'
/** AI connections of one label. */
export const KNOWLEDGE_LABEL_CONNECTIONS_MAX = 100
/** Nexgile's own model among `connections` (ACC-5): it is no connection of the organisation. */
export const KNOWLEDGE_LABEL_NEXGILE_MODEL = 'nexgile'
/** Labels of one file that an answer names. */
export const KNOWLEDGE_FILE_LABELS_SHOWN = 20

const LabelName = z.string().trim().min(1).max(KNOWLEDGE_LABEL_NAME_MAX_CHARS).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }).refine(isOneLine, { message: ONE_LINE_MESSAGE })
const ConnectionId = z.union([Id, z.literal(KNOWLEDGE_LABEL_NEXGILE_MODEL)])
const Connections = z.array(ConnectionId).max(KNOWLEDGE_LABEL_CONNECTIONS_MAX)

/** A label of a file, as each person who may read the file sees it. */
export const KnowledgeFileLabel = z.strictObject({
  id: Id,
  name: z.string().max(KNOWLEDGE_LABEL_NAME_MAX_CHARS),
  origin: KnowledgeLabelOrigin,
  /** Who says so: a person here, the file's source, the file itself (an Office document carries its label inside), or the page or email it is attached to. */
  from: z.enum(['person', 'source', 'file', 'attached_to']),
  /** The rule that holds: the label's, or the organisation's for labels nobody decided on. */
  rule: KnowledgeLabelRule,
})
export type KnowledgeFileLabel = z.infer<typeof KnowledgeFileLabel>

export const KnowledgeFileLabels = z.strictObject({
  /** The strictest first. */
  labels: z.array(KnowledgeFileLabel).min(1).max(KNOWLEDGE_FILE_LABELS_SHOWN),
  /** The strictest rule of them. */
  rule: KnowledgeLabelRule,
  /** Who gave the label of a person, and when; null without one. */
  set: z.strictObject({ personName: z.string().max(200).nullable(), at: Timestamp }).nullable(),
})
export type KnowledgeFileLabels = z.infer<typeof KnowledgeFileLabels>

export const KnowledgeLabel = z.strictObject({
  id: Id,
  name: z.string().max(KNOWLEDGE_LABEL_NAME_MAX_CHARS),
  origin: KnowledgeLabelOrigin,
  /** Null: nobody decided yet, and `defaultRule` holds. */
  rule: KnowledgeLabelRule.nullable(),
  /** For `connections`: the AI connections, by id. One that was deleted since is not named. */
  connections: Connections,
  /** TRC-9: before an agent's text that rests on a file with it is shown to a project the person is asked, and the document says that it rests on one. */
  asks: z.boolean(),
  /** Who decided last, and when. */
  decided: z.strictObject({ personName: z.string().max(200).nullable(), at: Timestamp }).nullable(),
  /** How many files have it; null for a person who does not decide on labels. */
  files: z.number().int().min(0).nullable(),
  /** A person added it, so it can go again. */
  added: z.boolean(),
  /** Its name is a GUID, as files carry it inside: what the source calls the label of the same files. */
  seenAs: z.string().max(KNOWLEDGE_LABEL_NAME_MAX_CHARS).optional(),
})
export type KnowledgeLabel = z.infer<typeof KnowledgeLabel>

export const KnowledgeLabelList = z.strictObject({
  /** In the organisation's order, from the strictest. */
  labels: z.array(KnowledgeLabel).max(KNOWLEDGE_LABELS_MAX),
  /** What holds for a label without a rule. */
  defaultRule: KnowledgeLabelDefaultRule,
  /** Every label of a Confluence page counts, and not only those whose name speaks of confidentiality. */
  everyConfluenceLabel: z.boolean(),
  /** What a label can be allowed for: the organisation's AI connections, and Nexgile's own model where it is offered. */
  connections: z.array(z.strictObject({ id: ConnectionId, name: z.string().max(200) })).max(KNOWLEDGE_LABEL_CONNECTIONS_MAX + 1),
  /** Whether the person decides on labels (an Owner or Admin of the organisation). */
  mayDecide: z.boolean(),
})
export type KnowledgeLabelList = z.infer<typeof KnowledgeLabelList>

/** The files whose text and bytes go, as the person was told. */
const TakesContentsOf = z.number().int().min(0)
const needsConnections = <T extends { rule?: KnowledgeLabelRule | null | undefined; connections?: string[] | undefined }>(b: T) => (b.rule === 'connections' ? (b.connections?.length ?? 0) > 0 : b.connections === undefined)
const CONNECTIONS_RULE = { message: 'connections come with the rule connections, at least one', path: ['connections'] }

/** `confluence`: this label of Confluence pages counts, whatever its name says. */
export const KnowledgeLabelCreateBody = z
  .strictObject({ name: LabelName, origin: z.enum(['own', 'confluence']), rule: KnowledgeLabelRule, connections: Connections.optional(), asks: z.boolean().optional() })
  .refine(needsConnections, CONNECTIONS_RULE)
export type KnowledgeLabelCreateBody = z.infer<typeof KnowledgeLabelCreateBody>

export const KnowledgeLabelUpdateBody = z
  .strictObject({
    /** Null, for a label of a source: `defaultRule` holds again. */
    rule: KnowledgeLabelRule.nullable().optional(),
    connections: Connections.optional(),
    asks: z.boolean().optional(),
    /** Only of the organisation's own. */
    name: LabelName.optional(),
    /** Its place in the order, from 0. */
    position: z.number().int().min(0).max(KNOWLEDGE_LABELS_MAX).optional(),
    takesContentsOf: TakesContentsOf.optional(),
    /** What the person saw: when somebody else gave another name or rule since, nothing changes, 409 `conflict` with the reason `changed_meanwhile` and what stands there `now`. */
    was: z.strictObject({ name: z.string().max(1000).optional(), rule: KnowledgeLabelRule.nullable().optional(), connections: z.array(z.string().max(200)).max(500).optional() }).optional(),
  })
  .refine((b) => b.rule !== undefined || b.name !== undefined || b.position !== undefined || b.asks !== undefined, { message: 'must change something' })
  .refine(needsConnections, CONNECTIONS_RULE)
export type KnowledgeLabelUpdateBody = z.infer<typeof KnowledgeLabelUpdateBody>

export const KnowledgeLabelSettingsBody = z
  .strictObject({ defaultRule: KnowledgeLabelDefaultRule.optional(), everyConfluenceLabel: z.boolean().optional(), takesContentsOf: TakesContentsOf.optional() })
  .refine((b) => b.defaultRule !== undefined || b.everyConfluenceLabel !== undefined, { message: 'must change something' })
export type KnowledgeLabelSettingsBody = z.infer<typeof KnowledgeLabelSettingsBody>

/** Null takes the label of a person away; those of its source and of the file itself stay. */
export const KnowledgeFileLabelBody = z.strictObject({ labelId: Id.nullable(), takesContentsOf: TakesContentsOf.optional() })
export type KnowledgeFileLabelBody = z.infer<typeof KnowledgeFileLabelBody>
