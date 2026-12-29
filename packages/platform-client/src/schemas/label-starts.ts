/**
 * CWK-6: what came of a label that starts the coding agent on a work item (docs/specs/automations.md#build-it). An automation
 * whose trigger is `work_item_labeled` and that builds the item (`buildsLabeledItems`) keeps one line for each time its label
 * was put on an item: it waits for a place, runs, or did not start and says why. `specs.cloudRuns.list` answers the newest of
 * the item beside its runs.
 */
import { z } from 'zod'
import { AUTOMATION_LABEL_STARTER_ROLES, AUTOMATION_LIMITS } from '../automations.ts'
import { Id, Timestamp } from './common.ts'
import { TRACKER_CONNECTION_KINDS } from './knowledge-connections.ts'

/** The label the item has while the agent works on it, in the place of the one that started it. */
export const AGENT_WORKS_LABEL = 'agent works'

/**
 * `waiting`: it starts by itself when there is room. `running`: the agent has it. `refused`: nothing started. `withdrawn`: the
 * label was taken off before it started. `ended`: the run is over, however it ended.
 */
export const LABEL_START_STATES = ['waiting', 'running', 'refused', 'withdrawn', 'ended'] as const
export type LabelStartState = (typeof LABEL_START_STATES)[number]

/**
 * What an item waits for: the hours of the day, one of the automation's own limits (items at once, items of a day, what a day and
 * a month may cost), one of the organisation's (the automation runs of an hour, the cloud runs that wait for a place), or
 * somebody who goes on with what was paused or turned off. A run that waits for a place in the cloud is made already: it says so itself.
 */
export const LABEL_START_WAITS = ['hours', 'at_once', 'day_items', 'day_cost', 'month_cost', 'org_hour', 'org_runs', 'org_paused', 'paused', 'off'] as const
export type LabelStartWait = (typeof LABEL_START_WAITS)[number]

/**
 * Why nothing started: who put the label on may not start it, is a program, is an account of the tracker that no member is linked
 * to, or the tracker did not say who it was; something is missing (`missing`); or the run could not be made.
 */
export const LABEL_START_REFUSALS = ['not_allowed', 'not_a_person', 'not_linked', 'not_known', 'not_ready', 'not_started'] as const
export type LabelStartRefusal = (typeof LABEL_START_REFUSALS)[number]

/**
 * What an item needs before an agent builds it: it is done or canceled (`closed`), its parts have parts of their own (`epic`),
 * nothing says when it is done (`criteria`), other items come first (`waits_for`), the project has no repository, or only ones
 * that are archived at their Git host (`repository_archived`), nobody said which one, no workspace holds it, or somebody's run of the item has not ended.
 */
export const LABEL_START_MISSING = ['closed', 'epic', 'criteria', 'waits_for', 'repository', 'repository_archived', 'which_repository', 'workspace', 'run_active'] as const
export type LabelStartMissing = (typeof LABEL_START_MISSING)[number]

export const LabelStart = z.strictObject({
  id: Id,
  state: z.enum(LABEL_START_STATES),
  /** The label as it is on the item. */
  label: z.string().max(64),
  automationId: Id,
  automationName: z.string().max(AUTOMATION_LIMITS.nameChars),
  /** Who put the label on; null for an account that nobody is linked to, and once that person's account is deleted. */
  askedBy: z.strictObject({ id: Id, name: z.string().max(200).nullable() }).nullable(),
  /** The tracker the label came from; null: it was put on here. */
  askedIn: z.enum(TRACKER_CONNECTION_KINDS).nullable(),
  askedAt: Timestamp,
  /** While it waits. */
  waitsFor: z.enum(LABEL_START_WAITS).nullable(),
  /** The limit it waits for, and how much of it is used; null where there is no number. */
  limit: z.strictObject({ used: z.number().min(0), max: z.number().min(0) }).nullable(),
  /** When there may be room again; null: when somebody or something else is done. */
  roomAt: Timestamp.nullable(),
  /** Items of the same automation that wait before it. */
  before: z.number().int().min(0),
  /** For `refused`. */
  refusal: z.enum(LABEL_START_REFUSALS).nullable(),
  missing: z.array(z.strictObject({ what: z.enum(LABEL_START_MISSING), names: z.array(z.string().max(300)).max(20) })).max(LABEL_START_MISSING.length),
  /** Who may start it with the label: roles of the project, and names of people. */
  mayStart: z.strictObject({ roles: z.array(z.enum(AUTOMATION_LABEL_STARTER_ROLES)), people: z.array(z.string().max(200)).max(AUTOMATION_LIMITS.labelStarters) }).nullable(),
  /** The run in the cloud, once there is one. */
  runId: Id.nullable(),
})
export type LabelStart = z.infer<typeof LabelStart>

/** The label that started a run, and who put it on (null: their account is deleted). */
export const LabelOfRun = z.strictObject({ label: z.string().max(64), byName: z.string().max(200).nullable() })
