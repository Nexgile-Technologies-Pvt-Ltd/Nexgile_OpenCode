/**
 * GRN-1.1: the progress of a guided workflow of the Specs agent in a project (GRN-1's Get started, BRN-1's Reverse
 * engineering), kept per project and workflow (`spec_workflow_runs`, migration 0120) so that a later chat resumes it. The Ask the agent chat reads and
 * saves it with the Specs tools `get_workflow_state` and `set_workflow_state` (`mcp-tools.ts`). Imported as
 * `@nexgile/platform-client/schemas/specs-workflows`, out of the main entry (the web app reads what it shows of a run
 * with `specs.workflows.get` of `specs-workflow-view.ts`, which holds the step only). The
 * state holds step names, the features' names and the names of what was made for them, never a document's text; a
 * save replaces it whole.
 */
import { z } from 'zod'
import { Id, Timestamp } from './common.ts'

/** The guided workflows: GRN-1's Get started, BRN-1's Reverse engineering. */
export const SPEC_AGENT_WORKFLOWS = ['get_started', 'reverse_engineering'] as const
export type SpecAgentWorkflow = (typeof SPEC_AGENT_WORKFLOWS)[number]
export const SpecAgentWorkflowSchema = z.enum(SPEC_AGENT_WORKFLOWS)

/**
 * Get started's steps, in order (GRN-1): read the knowledge base, interview for the product documents, choose the
 * features, then per feature its requirements, design and work items; `done` once every chosen feature is done. RPL-4:
 * a product that is partly built and partly new goes from `knowledge` to `areas` (what happens with each area) and then
 * to `done`: each area's next step is on the project's home.
 */
export const GET_STARTED_STEPS = ['knowledge', 'areas', 'product', 'features', 'requirements', 'design', 'work_items', 'done'] as const
export type GetStartedStep = (typeof GET_STARTED_STEPS)[number]
/** How far one chosen feature got. */
export const GET_STARTED_FEATURE_STEPS = ['requirements', 'design', 'work_items', 'done'] as const
export type GetStartedFeatureStep = (typeof GET_STARTED_FEATURE_STEPS)[number]

export const WORKFLOW_STATE_LIMITS = {
  /** Features of one run. */
  features: 50,
  /** A feature's name, a spec's slug or a feature document's name. */
  nameChars: 200,
  /** The note left for the next chat. */
  noteChars: 2000,
  /**
   * The whole state as JSON, in UTF-8 bytes. RPO-5.2: 48 KB, 16 KB before: the scope of 12 repositories takes 4 KB, and a
   * run over them with 36 features 18 KB; one over 40 repositories with a feature and a link each takes 33 KB. The table
   * takes more, for `jsonb` writes a space after each colon and comma.
   */
  bytes: 49_152,
  /** BRN-1: areas of a reverse engineering run's scope, and what it leaves out. RPO-5.2: 60, 30 before: 40 repositories have one each at least. */
  areas: 60,
  /** BRN-1: folders or files of one area or feature. */
  pathsPerEntry: 20,
  /** BRN-1: characters of one such path. */
  pathChars: 300,
  /** RPL-4: areas of a product that is partly built and partly new. */
  productAreas: 15,
  /** RPO-5.2: links between the repositories that a run found, and the characters of what one calls. */
  links: 60,
  linkChars: 200,
} as const

const CONTROL = /[\u0000-\u001f\u007f]/
const CONTROL_BUT_BREAKS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
const OneLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !CONTROL.test(v), { message: 'must not contain control characters' })

export const GetStartedFeature = z.strictObject({
  name: OneLine(WORKFLOW_STATE_LIMITS.nameChars).describe("The feature's name, as people say it"),
  step: z.enum(GET_STARTED_FEATURE_STEPS).describe('How far the feature got'),
  spec: OneLine(WORKFLOW_STATE_LIMITS.nameChars).optional().describe("The slug of the feature's spec, once it exists"),
  featureDocument: OneLine(WORKFLOW_STATE_LIMITS.nameChars).optional().describe("The name of the feature's document, once it exists"),
})
export type GetStartedFeature = z.infer<typeof GetStartedFeature>

/**
 * RPL-4: what happens with an area of a product that is partly built and partly new, as the person answered: it stays as
 * it is (its documents are written from its code), it is being replaced (its features are compared with the new one's),
 * it is new (it gets a first spec), or they do not know yet (no next step).
 */
export const PRODUCT_AREA_ANSWERS = ['stays', 'replaced', 'new', 'unknown'] as const
export type ProductAreaAnswer = (typeof PRODUCT_AREA_ANSWERS)[number]

/** A day as the state keeps it: 2024-03-18. */
const Day = z.string().refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toJSON()?.slice(0, 10) === v, { message: 'must be a day such as 2024-03-18' })

/** Whether two names are the same to a person (upper and lower case, accents and the way they are encoded aside). */
export const sameName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' }) === 0

const Paths = z
  .array(OneLine(WORKFLOW_STATE_LIMITS.pathChars))
  .max(WORKFLOW_STATE_LIMITS.pathsPerEntry)
  .optional()
  .describe('Its folders or files (owner/name//path when the project has several repositories)')

export const ProductArea = z.strictObject({
  name: OneLine(WORKFLOW_STATE_LIMITS.nameChars).describe("The area's name, as people say it"),
  answer: z.enum(PRODUCT_AREA_ANSWERS).describe('What the person said happens with it; replaced: it is being replaced; unknown: they do not know yet'),
  paths: Paths,
  lastChanged: Day.optional().describe('The day its code was last changed (get_code_coverage with lastChanged says it), such as 2024-03-18'),
  document: OneLine(WORKFLOW_STATE_LIMITS.nameChars).optional().describe("The name of its folder in the feature tree: the area's feature document, once proposed"),
})
export type ProductArea = z.infer<typeof ProductArea>

export const GetStartedState = z
  .strictObject({
    step: z.enum(GET_STARTED_STEPS).describe('The step the workflow is at; areas: a product partly built, partly new'),
    product: z.enum(['new', 'existing', 'mixed']).optional().describe('What the person said they have: a new product, an existing one, or mixed: partly built, partly new'),
    areas: z
      .array(ProductArea)
      .max(WORKFLOW_STATE_LIMITS.productAreas)
      .optional()
      .describe("With product mixed only: the product's areas, each with what happens with it, as the person answered"),
    scope: z.enum(['one', 'all']).optional().describe('One feature first, or all of them, as the person chose'),
    features: z
      .array(GetStartedFeature)
      .max(WORKFLOW_STATE_LIMITS.features)
      .optional()
      .describe('The features chosen for the first release, each with how far it got'),
    note: z
      .string()
      .trim()
      .min(1)
      .max(WORKFLOW_STATE_LIMITS.noteChars)
      .refine((v) => !CONTROL_BUT_BREAKS.test(v), { message: 'must not contain control characters other than line breaks and tabs' })
      .optional()
      .describe('What the next chat should know to carry on, for people to read too'),
  })
  .refine((s) => (s.features ?? []).every((f, i, all) => all.findIndex((g) => sameName(g.name, f.name)) === i), { message: 'each feature is named once', path: ['features'] })
  // RPL-4: the areas are those of a product that is partly built, partly new
  .refine((s) => (s.areas ?? []).every((a, i, all) => all.findIndex((b) => sameName(b.name, a.name)) === i), { message: 'each area is named once', path: ['areas'] })
  .refine((s) => s.areas === undefined || s.product === 'mixed', { message: 'areas go with product mixed', path: ['areas'] })
  .refine((s) => s.step !== 'areas' || s.product === 'mixed', { message: 'the step areas needs product mixed', path: ['step'] })
  .refine((s) => new TextEncoder().encode(JSON.stringify(s)).length <= WORKFLOW_STATE_LIMITS.bytes, { message: `is over ${WORKFLOW_STATE_LIMITS.bytes} bytes as JSON` })
export type GetStartedState = z.infer<typeof GetStartedState>

/**
 * BRN-1: Reverse engineering's steps, in order: check that code is connected and indexed (`get_code_index_status`),
 * ask cooperative or autonomous, settle the scope and then the feature tree (cooperative mode shows each as a card and
 * writes nothing before both are confirmed), write the product and steering documents, then per feature its feature
 * document and design document; BRN-2.2's `report` once every feature of the tree is proposed (the person creates the
 * documents, then the run comments on them and proposes its report, a knowledge note); `done` once the report is.
 */
export const REVERSE_ENGINEERING_STEPS = ['preconditions', 'mode', 'scope', 'feature_tree', 'steering', 'features', 'report', 'done'] as const
export type ReverseEngineeringStep = (typeof REVERSE_ENGINEERING_STEPS)[number]
/** The steps at which the run writes: only once its scope and feature tree are confirmed. */
const WRITING_STEPS: readonly ReverseEngineeringStep[] = ['steering', 'features', 'report', 'done']
/** SCP-13: `prototype` is a run about code that nobody works with yet: it writes specs, and no document of what is live. */
export const REVERSE_ENGINEERING_MODES = ['cooperative', 'autonomous', 'prototype'] as const
export type ReverseEngineeringMode = (typeof REVERSE_ENGINEERING_MODES)[number]
/** The product and steering documents a run writes (BRN-1). */
export const REVERSE_ENGINEERING_STEERING = ['product', 'tech', 'structure', 'problem', 'users'] as const
/** How far one feature of the tree got: its feature document, its design document, or done. */
export const REVERSE_ENGINEERING_FEATURE_STEPS = ['feature_document', 'design', 'done'] as const

export const ReverseEngineeringArea = z.strictObject({
  name: OneLine(WORKFLOW_STATE_LIMITS.nameChars).describe("The area's name, as people say it"),
  repository: OneLine(WORKFLOW_STATE_LIMITS.nameChars).optional().describe('With several repositories, the one it is in (owner/name); without paths, all of it'),
  paths: Paths,
  files: z.number().int().min(0).max(10_000_000).optional().describe('How many files it has, from the code index'),
})
export type ReverseEngineeringArea = z.infer<typeof ReverseEngineeringArea>

/** BRN-2.2: what a run leaves out, an area for a later run (one area a run) or what no run analyses. */
export const ReverseEngineeringLeftOut = ReverseEngineeringArea.extend({
  later: z.boolean().optional().describe('True for an area left for a later run (one area a run); false or absent for what no run analyses'),
})
export type ReverseEngineeringLeftOut = z.infer<typeof ReverseEngineeringLeftOut>

export const ReverseEngineeringScope = z.strictObject({
  areas: z.array(ReverseEngineeringArea).max(WORKFLOW_STATE_LIMITS.areas).describe('The areas the run analyses'),
  covered: z
    .array(OneLine(WORKFLOW_STATE_LIMITS.nameChars))
    .max(WORKFLOW_STATE_LIMITS.areas)
    .optional()
    .describe('What the project already covers, by the names of its documents'),
  leftOut: z.array(ReverseEngineeringLeftOut).max(WORKFLOW_STATE_LIMITS.areas).optional().describe('What the run leaves out: areas for a later run, and what no run analyses'),
  budgetUsd: z.number().min(0).max(1000).optional().describe("The run's estimated cost in US dollars, from the scope's file counts"),
  confirmed: z.boolean().describe('True once the person confirmed the scope (cooperative), or the run settled it (autonomous)'),
})
export type ReverseEngineeringScope = z.infer<typeof ReverseEngineeringScope>

export const ReverseEngineeringFeature = z.strictObject({
  name: OneLine(WORKFLOW_STATE_LIMITS.nameChars).describe("The feature's name: the name of its feature document (its title in lower case with dashes, such as billing-and-plans), which its design document's name starts with"),
  parent: OneLine(WORKFLOW_STATE_LIMITS.nameChars).optional().describe('The name of the feature it belongs under in the tree; none for a top-level feature'),
  paths: Paths,
  step: z.enum(REVERSE_ENGINEERING_FEATURE_STEPS).describe('How far the feature got'),
  featureDocument: OneLine(WORKFLOW_STATE_LIMITS.nameChars).optional().describe("The name of its feature document, once proposed"),
  designDocument: OneLine(WORKFLOW_STATE_LIMITS.nameChars).optional().describe("The name of its design document, once proposed"),
})
export type ReverseEngineeringFeature = z.infer<typeof ReverseEngineeringFeature>

/** RPO-5.2: where a link between two repositories is read: `owner/name//path`, with its line. */
const LinkEnd = OneLine(WORKFLOW_STATE_LIMITS.pathChars).refine((v) => /^[^\s/]+(?:\/[^\s/]+)+\/\/[^/]/.test(v), { message: 'must name a file of a repository, such as acme/web//src/pay.ts#L12' })
/** The repository a path names (`owner/name//…`), in lower case, or null. */
const repositoryOfPath = (path: string): string | null => (path.includes('//') ? path.slice(0, path.indexOf('//')).toLowerCase() : null)

/** RPO-5.2: a call, a message or a file format that links two of the project's repositories, as a run read it at both ends. */
export const ReverseEngineeringLink = z.strictObject({
  from: LinkEnd.describe('Where the one side calls or reads: owner/name//path#L12'),
  to: LinkEnd.optional().describe('Where the other side answers or writes it; none while it was not found'),
  what: OneLine(WORKFLOW_STATE_LIMITS.linkChars).describe('What goes between them, such as POST /charges or the topic order.paid'),
})
export type ReverseEngineeringLink = z.infer<typeof ReverseEngineeringLink>

/** A feature whose parents lead back to itself, or to a name the tree does not have (the first one found), or null. */
function treeProblem(features: readonly ReverseEngineeringFeature[]): string | null {
  const byName = (name: string) => features.find((f) => sameName(f.name, name))
  for (const f of features) {
    if (f.parent === undefined) continue
    if (!byName(f.parent)) return `the parent of ${JSON.stringify(f.name)} is not a feature of the tree`
    let at: ReverseEngineeringFeature | undefined = f
    for (let depth = 0; at?.parent !== undefined; depth++) {
      at = byName(at.parent)
      if (!at || depth > features.length) break
      if (sameName(at.name, f.name)) return `${JSON.stringify(f.name)} is its own parent`
    }
  }
  return null
}

export const ReverseEngineeringState = z
  .strictObject({
    step: z.enum(REVERSE_ENGINEERING_STEPS).describe('The step the run is at'),
    mode: z.enum(REVERSE_ENGINEERING_MODES).optional().describe('cooperative (the person confirms the scope and the feature tree) or autonomous (no cards; questions become comments)'),
    scope: ReverseEngineeringScope.optional().describe('The scope: the areas analysed, what is covered and what is left out'),
    featureTreeConfirmed: z.boolean().optional().describe('True once the person confirmed the feature tree (cooperative), or the run settled it (autonomous)'),
    features: z
      .array(ReverseEngineeringFeature)
      .max(WORKFLOW_STATE_LIMITS.features)
      .optional()
      .describe('The feature tree, each feature with how far it got'),
    steering: z
      .array(z.enum(REVERSE_ENGINEERING_STEERING))
      .max(REVERSE_ENGINEERING_STEERING.length)
      .optional()
      .describe('The product and steering documents proposed so far'),
    links: z.array(ReverseEngineeringLink).max(WORKFLOW_STATE_LIMITS.links).optional().describe("The links between the project's repositories found so far, for the run's Overview design"),
    overview: OneLine(WORKFLOW_STATE_LIMITS.nameChars).optional().describe('The name of the Overview design that has the links, once proposed'),
    report: OneLine(WORKFLOW_STATE_LIMITS.nameChars).optional().describe("The name of the run's report, a knowledge note, once proposed"),
    note: z
      .string()
      .trim()
      .min(1)
      .max(WORKFLOW_STATE_LIMITS.noteChars)
      .refine((v) => !CONTROL_BUT_BREAKS.test(v), { message: 'must not contain control characters other than line breaks and tabs' })
      .optional()
      .describe('What the next chat should know to carry on, for people to read too'),
  })
  .refine((s) => (s.features ?? []).every((f, i, all) => all.findIndex((g) => sameName(g.name, f.name)) === i), { message: 'each feature is named once', path: ['features'] })
  .superRefine((s, ctx) => {
    const problem = treeProblem(s.features ?? [])
    if (problem) ctx.addIssue({ code: 'custom', message: problem, path: ['features'] })
  })
  .refine((s) => new Set(s.steering ?? []).size === (s.steering ?? []).length, { message: 'each document is named once', path: ['steering'] })
  // BRN-1: nothing is written before the scope and the feature tree are confirmed
  .refine((s) => !WRITING_STEPS.includes(s.step) || (s.mode !== undefined && s.scope?.confirmed === true && s.featureTreeConfirmed === true), {
    message: 'the steps steering, features, report and done need the mode, a confirmed scope and a confirmed feature tree',
    path: ['step'],
  })
  .refine((s) => new TextEncoder().encode(JSON.stringify(s)).length <= WORKFLOW_STATE_LIMITS.bytes, { message: `is over ${WORKFLOW_STATE_LIMITS.bytes} bytes as JSON` })
export type ReverseEngineeringState = z.infer<typeof ReverseEngineeringState>

/**
 * The epic BRN (#615): what a save of a Reverse engineering state must also be, after a real model's runs put five
 * areas in one cooperative scope and saved its tree without the scope. Only a save is checked: a run saved before these
 * rules is still read (`get_workflow_state` answers `ReverseEngineeringState`), and its next save says what to change.
 */
export const ReverseEngineeringSave = ReverseEngineeringState
  // the tree follows the confirmed scope
  .refine((s) => s.step !== 'feature_tree' || (s.mode !== undefined && s.scope?.confirmed === true), {
    message: 'the step feature_tree needs the mode and the confirmed scope: save them with the tree',
    path: ['step'],
  })
  // BRN-2: a cooperative run analyses one area
  .refine((s) => s.mode !== 'cooperative' || (s.scope?.areas.length ?? 0) <= 1, {
    message: 'a cooperative run analyses one area: keep the one the person named (else the first not covered) and save each other area in leftOut with later: true, for a later run',
    path: ['scope', 'areas'],
  })
  // SCP-13: nothing of a prototype is live, so its run has no document that says what the product does
  .refine((s) => s.mode !== 'prototype' || (s.step !== 'steering' && (s.steering?.length ?? 0) === 0), {
    message: 'a run about a prototype writes no product or steering document: nothing of it is live. After the confirmed scope comes the step features',
    path: ['step'],
  })
  .refine((s) => s.mode !== 'prototype' || (s.overview === undefined && (s.features ?? []).every((f) => f.featureDocument === undefined && f.designDocument === undefined)), {
    message: "a run about a prototype writes one spec for each feature, and no feature or design document: a feature's name is the spec's address",
    path: ['features'],
  })
  // RPO-5.2: an area is one repository or a part of it, where it names one
  .superRefine((s, ctx) => {
    for (const list of ['areas', 'leftOut'] as const) {
      for (const [i, a] of (s.scope?.[list] ?? []).entries()) {
        const other = a.repository === undefined ? undefined : a.paths?.find((p) => (repositoryOfPath(p) ?? a.repository!.toLowerCase()) !== a.repository!.toLowerCase())
        if (other !== undefined) ctx.addIssue({ code: 'custom', message: `${JSON.stringify(other)} is not in ${a.repository}: an area is one repository or a part of it, so make another area of it`, path: ['scope', list, i, 'paths'] })
      }
    }
  })
  .refine((s) => (s.links ?? []).every((l) => l.to === undefined || repositoryOfPath(l.to) !== repositoryOfPath(l.from)), { message: 'a link is between two repositories: leave out what one repository calls in itself', path: ['links'] })

/** Each workflow's state as a save must be (`set_workflow_state`); a stored state is read as `WorkflowState`. */
export const WORKFLOW_STATE_SCHEMAS = { get_started: GetStartedState, reverse_engineering: ReverseEngineeringSave } as const satisfies Record<SpecAgentWorkflow, z.ZodType>

/** The `path: message` lines of a refused state (at most 3). */
const firstIssues = (issues: readonly { path: readonly PropertyKey[]; message: string }[]) =>
  issues
    .slice(0, 3)
    .map((i) => `${i.path.map(String).join('.') || '(state)'}: ${i.message}`)
    .join('; ')

/**
 * A workflow's state: Get started's or Reverse engineering's. Which one a run takes is its workflow's
 * (`WORKFLOW_STATE_SCHEMAS`); a state that fits neither says why for each.
 */
export const WorkflowState = z.union([GetStartedState, ReverseEngineeringState], {
  error: (iss) => {
    if (iss.code !== 'invalid_union') return undefined
    const errors = (iss as { errors?: Array<Array<{ path: PropertyKey[]; message: string }>> }).errors ?? []
    return `fits no workflow's state (${SPEC_AGENT_WORKFLOWS.map((w, i) => `as ${w}: ${firstIssues(errors[i] ?? [])}`).join('; ')})`
  },
})
export type WorkflowState = GetStartedState | ReverseEngineeringState

/** A person named on a run: null once they are deleted. */
const RunPerson = z.strictObject({ id: Id, name: z.string().max(200) }).nullable()

/** A project's run of a workflow. */
export const SpecAgentWorkflowRun = z.strictObject({
  workflow: SpecAgentWorkflowSchema,
  state: WorkflowState,
  startedBy: RunPerson,
  startedAt: Timestamp,
  updatedBy: RunPerson,
  updatedAt: Timestamp,
})
export type SpecAgentWorkflowRun = z.infer<typeof SpecAgentWorkflowRun>

/**
 * BRN-2.2: where a document a saved Reverse engineering run names is now: `created` (a project document of that name,
 * or the report's knowledge note), `proposed` (in an answer that finished or still streams, not created yet: the person
 * presses Create on it), or `missing` (neither: its answer was stopped or failed, or the document was deleted).
 */
export const WORKFLOW_HELD_STATUSES = ['created', 'proposed', 'missing'] as const
export const WorkflowHeldStatus = z.enum(WORKFLOW_HELD_STATUSES)
export type WorkflowHeldStatus = z.infer<typeof WorkflowHeldStatus>

export const WorkflowHeldDocuments = z.strictObject({
  documents: z
    .array(z.strictObject({ name: OneLine(WORKFLOW_STATE_LIMITS.nameChars), status: WorkflowHeldStatus }))
    .max(WORKFLOW_STATE_LIMITS.features * 2 + 1 + REVERSE_ENGINEERING_STEERING.length)
    .describe("Each product and steering document the run proposed, each feature and design document its features name, and its overview, once, as the state spells it"),
  report: WorkflowHeldStatus.nullable().describe("The run's report, a knowledge note; null when the run names none"),
})
export type WorkflowHeldDocuments = z.infer<typeof WorkflowHeldDocuments>

