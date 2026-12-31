/**
 * What the menu of a project asks for: the numbers beside its places (SHL-1) and the steps to the first change (HLP-1). It stands on
 * every page of the project, so these two routes have a file of their own: with all of the home (`specs-home.ts`, which hands them on)
 * came the schemas of a hundred other files, before a list could ask for its rows (PRF, #2286). Put a schema here only when one of the
 * two answers needs it. They are described in `specs-home.ts`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'

const Count = z.number().int().min(0)

/** What a long run has written, in three numbers, on the home of the project and in its menu: features with a page, all that it writes (null: nobody knows before), helpers at work. */
export const RecoveryWriting = z.strictObject({ written: Count, all: Count.nullable(), helpers: Count })
export type RecoveryWriting = z.infer<typeof RecoveryWriting>

/** SHL-1: what waits for the person behind three places of the side menu. */
export const ProjectMenuCounts = z.strictObject({
  /** Open comment threads that wait for them (as `needsAttention.comments` has them) in the specs, the features and the product documents. */
  requirements: z.number().int().min(0),
  /** Work items that are theirs and in progress. */
  work: z.number().int().min(0),
  /** Feedback with the status New; null for somebody with a part of the project, and for a guest, who have none. */
  feedback: z.number().int().min(0).nullable(),
  /** WHL-4: a long run writes the specification of the project now. */
  writing: RecoveryWriting.optional(),
})
export type ProjectMenuCounts = z.infer<typeof ProjectMenuCounts>

/**
 * HLP-1: the six steps from an empty project to its first change that is built, in the order they show. Each is read from the
 * project as it is now, so one that is undone is open again:
 * - `documents`: a knowledge file, a note or a recording is in (being read, or read), also one that a connected source shares;
 * - `code`: a repository is connected, or code was uploaded;
 * - `requirement`: a spec's requirements (or bug report) are written, or approved;
 * - `design`: the design of a spec is approved, or somebody wrote one;
 * - `work_items`: there is a work item that is not canceled;
 * - `build`: Cowork finished a work item, or one of them has a pull request.
 */
export const PROJECT_FIRST_STEPS = ['documents', 'code', 'requirement', 'design', 'work_items', 'build'] as const
export type ProjectFirstStep = (typeof PROJECT_FIRST_STEPS)[number]

/** The names of the people who may connect code that somebody without that right reads. */
export const FIRST_STEPS_CONNECTORS = 3

const FirstStepsSpec = z.strictObject({
  slug: z.string().max(200),
  title: z.string().max(200),
  /** DPH-7: it is the page of a feature, and `slug` its name. */
  isFeature: z.literal(true).optional(),
})
export const ProjectFirstSteps = z.strictObject({
  /** The six in their order; none for somebody who may not write in the whole project, and could do none of them. */
  steps: z.array(z.strictObject({ step: z.enum(PROJECT_FIRST_STEPS), done: z.boolean() })).max(PROJECT_FIRST_STEPS.length),
  /** The files behind `documents`. */
  files: z.number().int().min(0),
  /**
   * Where the person goes on: the spec whose requirements somebody began, the one whose requirements are written and that has no
   * design yet, the one with a design and without work items, and the key of the work item that can be built. The newest of each;
   * null when there is none.
   */
  next: z.strictObject({
    /** `begins`: the document that comes first; a bug fix begins with its report. */
    requirement: FirstStepsSpec.extend({ begins: z.enum(['requirements', 'bugfix']) }).nullable(),
    design: FirstStepsSpec.nullable(),
    /** `hasTasks`: its plan has tasks, which become the work items with one press. */
    workItems: FirstStepsSpec.extend({ hasTasks: z.boolean() }).nullable(),
    build: z.string().max(40).nullable(),
  }),
  /** Who may connect code; empty when the person may do it. */
  connectors: z.array(z.string().max(200)).max(FIRST_STEPS_CONNECTORS),
  /** QAL: the project had finished work before the person got a role on it, so its first change is not theirs to build. */
  cameLater: z.literal(true).optional(),
})
export type ProjectFirstSteps = z.infer<typeof ProjectFirstSteps>

export const SPECS_MENU_ROUTES = {
  /** SHL-1: the numbers in the side menu. */
  'specs.projects.menuCounts': defineRoute({
    id: 'specs.projects.menuCounts',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/menu-counts',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    response: ProjectMenuCounts,
    auth: 'session',
    scope: 'org',
  }),
  /** HLP-1: the six steps to the first change that is built. */
  'specs.projects.firstSteps': defineRoute({
    id: 'specs.projects.firstSteps',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/first-steps',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    response: ProjectFirstSteps,
    auth: 'session',
    scope: 'org',
  }),
} as const
