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
  // what happens to personal data in what they write, which the page says before they send it
  'orgs.personalData.get',

  // their own API tokens, which reach what they do and end with it
  'me.apiTokens.create',
  'me.apiTokens.revoke',

  // specs, features and the documents of the project
  'specs.specs.create',
  'specs.specs.update',
  'specs.workflows.get',
  'specs.projectDocs.create',
  'specs.projectDocs.starterSet',
  'specs.projectDocs.update',
  'specs.designDocs.list',
  'specs.designCategories.list',
  'specs.features.setForSpec',
  'specs.features.connected',
  'specs.connections.get',
  'specs.designMap.get',
  'specs.designMap.marks',
  'specs.features.move',
  'specs.mapFeatures.place',
  'specs.featureRules.list',
  'specs.versions.timeline',
  'specs.approvals.get',
  'specs.terms.list',
  // what a word of the company map means, when the project shows it to its guests: never a source, a formula or a value (specs/map-words/words.ts)
  'specs.mapWords.list',

  // open points
  'specs.openPoints.list',
  'specs.openPoints.create',
  'specs.openPoints.get',
  'specs.openPoints.update',
  'specs.openPoints.log',
  'specs.openPoints.comment',
  'specs.openPoints.decide',
  'specs.openPoints.link',
  'specs.openPoints.unlink',
  'specs.openPoints.restsOnIt',
  'specs.openPoints.changes',
  'specs.openPoints.followUp',
  'specs.openPoints.fileBug',
  'specs.openPoints.holdTest',
  'specs.openPoints.suggestWording',
  'specs.openPoints.keepQuestions',

  // clickable designs and slides
  'specs.drawings.list',
  'specs.drawings.ofDocument',
  'specs.drawings.get',
  'specs.drawings.html',
  'specs.drawings.create',
  'specs.drawings.update',
  'specs.drawings.delete',
  'specs.drawings.addVersion',
  'specs.drawings.keep',
  'specs.drawings.drop',
  'specs.drawings.comment',
  'specs.drawings.changeComment',
  'specs.drawings.deleteComment',

  // the one-page summaries: what a page is about and rests on; who says that it is right is of the organisation
  'specs.summaries.get',
  'specs.summaries.list',

  // tests
  'specs.testCases.create',
  'specs.testCases.criteria',
  'specs.lineTests.list',
  'specs.lineTests.change',
  'specs.testCases.update',
  'specs.testCases.bulk',
  'specs.testCases.importTools',
  'specs.testCases.import',
  'specs.testCases.executions',
  'specs.testCaseRules.ofCase',
  'specs.testCaseRules.find',
  'specs.testCaseRules.link',
  'specs.testCaseRules.unlink',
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
  'specs.testRuns.exportCases',
  'specs.testRuns.importResults',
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
  'specs.testBugs.linkWorkItem',
  'specs.testBugs.unlinkWorkItem',
  'specs.testBugs.regressionCase',

  // knowledge
  'specs.knowledge.project.folders.list',
] as const satisfies readonly RouteId[]

export const GUEST_PROJECT_ROUTES: ReadonlySet<string> = new Set([...AREA_ROUTES, ...MORE])
