import type { RouteId } from '@nexgile/platform-client'
import { AREA_ROUTES } from './area-routes.ts'

/**
 * SGN-10: the routes that are made for a guest with a role on a whole project (docs/adr/0028-guests-of-a-project.md, docs/specs/guests.md).
 * On any other route such a guest is answered 404, as somebody outside is, so a new route is closed until it is put here.
 *
 * As with `AREA_ROUTES`, the list is one of two locks. The other is the database: `area_limit` shows a transaction of theirs no
 * other project, and `guest_limit` nothing of the organisation, its members, settings and connections. The three rules at
 * the head of area-routes.ts hold here too, and a route that is here must not name people who have nothing to do with the project.
 * `test/guest-project-routes.integration.ts` calls each of them as a guest Editor and looks for what is not theirs.
 *
 * What a guest never does, whatever the role: members, settings, guests and approvals of a project; its repositories, trackers and
 * automations; and anything that leaves the project (requests to other projects, programmes, the organisation's library).
 */
const MORE = [
  // which features are switched on for them
  'flags.org',

  // their own API tokens, which reach what they do and end with it
  'me.apiTokens.create',
  'me.apiTokens.revoke',

  // specs, features and the documents of the project
  'specs.specs.create',
  'specs.specs.update',
  'specs.workflows.get',
  'specs.projectDocs.create',
  'specs.projectDocs.update',
  'specs.designDocs.list',
  'specs.designCategories.list',
  'specs.features.setForSpec',
  'specs.features.connected',
  'specs.features.move',
  'specs.featureRules.list',
  'specs.versions.timeline',
  'specs.approvals.get',
  'specs.terms.list',

  // open points
  'specs.openPoints.list',
  'specs.openPoints.create',
  'specs.openPoints.get',
  'specs.openPoints.update',
  'specs.openPoints.log',
  'specs.openPoints.comment',

  // work items
  'specs.workItems.bulk',
  'specs.workItems.contextTargets',
  'specs.workItems.addContext',
  'specs.workItems.removeContext',

  // tests
  'specs.testCases.create',
  'specs.testCases.criteria',
  'specs.testCases.update',
  'specs.testCases.executions',
  'specs.testRuns.list',
  'specs.testRuns.create',
  'specs.testRuns.get',
  'specs.testRuns.update',
  'specs.testRuns.addCases',
  'specs.testRuns.start',
  'specs.testRuns.end',
  'specs.testRuns.executions',
  'specs.testRuns.assign',
  'specs.testRuns.export',
  'specs.testExecutions.get',
  'specs.testExecutions.attachments',
  'specs.testExecutions.update',
  'specs.testBugs.list',
  'specs.testBugs.create',
  'specs.testBugs.get',
  'specs.testBugs.update',
  'specs.testBugs.history',
  'specs.testBugs.comments',
  'specs.testBugs.comment',
  'specs.testBugs.attachments',

  // knowledge
  'specs.knowledge.project.folders.list',
] as const satisfies readonly RouteId[]

export const GUEST_PROJECT_ROUTES: ReadonlySet<string> = new Set([...AREA_ROUTES, ...MORE])
