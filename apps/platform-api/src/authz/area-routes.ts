import type { RouteId } from '@nexgile/platform-client'

/**
 * SGN-7: the routes of a project that are made for somebody who has a role on a part of it only (docs/adr/0027-project-areas.md,
 * docs/specs/areas.md). On any other route of the project such a person is answered 404, as one without a role is, so a new
 * route is closed until it is put here.
 *
 * Being here is one of two locks. The other is the database: the policy `area_limit` shows a transaction of theirs only what
 * belongs to their parts. A route that joins this list therefore needs no filter of its own, but it must not
 * - answer something that is not from a table with that policy (a file by its key, an outside service, a cache),
 * - read in a transaction that names somebody else, or in a job of the platform, without asking for the person,
 * - work something out from everything and keep it for everybody (`wholeProject` of packages/db is for that).
 * `test/area-routes.integration.ts` calls each of them as a supplier and looks for what is outside.
 *
 * A route of the organisation that reads across its projects is here too, so that `viewableProjectCondition` lists theirs. On the
 * others their projects are not there at all.
 */
const ROUTES = [
  // across projects
  'specs.projects.list',
  'specs.search.query',
  // EAS-5: of a project that they see a part of, neither its files nor its messages nor what is found by its name
  'specs.search.everywhere',
  'specs.workItems.myWork',

  // the project, who works on it, and what happened
  'specs.projects.getByKey',
  'specs.projects.get',
  'specs.projects.home',
  'specs.projects.stage',
  'specs.projects.waits',
  'specs.projects.opened',
  'specs.projects.wait',
  'specs.projects.putOff',
  'specs.projects.menuCounts',
  'specs.projects.firstSteps',
  'specs.members.list',
  'specs.activity.list',
  'specs.events.stream',

  // the form of a requirement's number and the language of the documents
  'specs.writingStandard.get',
  // DPH-3: the cases that every requirement goes through, and how those of their pages stand
  'specs.requirementCases.get',

  // specs and documents
  'specs.specs.list',
  'specs.specs.getBySlug',
  'specs.specs.get',
  // DOC-7: what is theirs, in its folders, without numbers and without what a folder is for
  'specs.contents.get',
  'specs.contents.headings',
  'specs.contents.tree',
  'specs.contents.search',
  'specs.features.tree',
  // EAS-1: the numbers of the features that they see
  'specs.features.numbers',
  // DPH-7: what comes next for a feature of theirs
  'specs.features.next',
  // DGN-4: where the features that they see live: the names of those parts of the system, and boxes without a word for the rest
  'specs.mapFeatures.get',
  'specs.mapFeatures.about',
  'specs.features.ofSpec',
  'specs.features.changes',
  'specs.featureDesigns.list',
  // DGN-5: whose design somebody writes there: a feature of theirs
  'specs.featureDesigns.place',
  'specs.projectDocs.list',
  'specs.contracts.list',
  'specs.document.get',
  'specs.document.markdown',
  // the checks of a requirement leave out what nobody builds now
  'specs.scope.document',
  // which goals it serves: the product documents that have them are not of a part, so there are none to name
  'specs.goals.document',
  'specs.caseStates.get',
  // DPH-5: how complete a page of theirs is; nobody looks at it for them (specs/depth/check-start.ts)
  'specs.depthCheck.ofDocument',
  'specs.designDocs.links',
  'specs.designDocs.backlinks',
  'specs.designDocs.mentions',
  'specs.designDocs.mentionTargets',
  'specs.designDocs.mentionedIn',
  'specs.collab.ticket',
  'specs.versions.list',
  'specs.versions.get',
  'specs.versions.download',
  'specs.versions.compare',
  'specs.versions.create',
  'specs.versions.rename',
  'specs.documentFiles.createForDocument',
  'specs.documentFiles.get',
  'specs.documentFiles.download',

  // comments and suggestions
  'specs.comments.listThreads',
  'specs.comments.createThread',
  'specs.comments.reply',
  'specs.comments.edit',
  'specs.comments.delete',
  'specs.comments.resolve',
  'specs.comments.reopen',
  'specs.comments.setAudience',
  'specs.comments.setKind',
  'specs.comments.counts',
  'specs.comments.markRead',
  // RVW-4: the change that a finding of one of these documents offers; in another document only where they may suggest too
  'specs.offers.take',
  'specs.offers.takeBack',
  // PGE-6: what is open on one of these documents; a question that may quote another page, and who was told, are left out
  'specs.alerts.get',
  'specs.alerts.answer',
  'specs.alerts.tell',
  // a Word file of one of these documents that came back
  'specs.returnedFiles.read',
  'specs.returnedFiles.add',
  'specs.suggestions.list',
  'specs.suggestions.get',
  'specs.suggestions.create',
  'specs.suggestions.register',
  'specs.suggestions.write',
  'specs.suggestions.accept',
  'specs.suggestions.reject',
  'specs.suggestions.decide',
  'specs.suggestions.undo',
  'specs.suggestions.withdraw',
  // SOU-3: what changed on their pages; a place on another page is a number, and lines of code are not shown
  'specs.valueChanges.list',
  'specs.valueChanges.get',
  'specs.valueChanges.change',
  'specs.valueChanges.flag',
  'specs.valueChanges.other',
  'specs.valueChanges.back',

  // DFT-1: the differences with a passage in their parts; no repository is of a part, so what the code says is not there
  'specs.differences.list',
  'specs.differences.counts',
  'specs.differences.overview',
  'specs.differences.get',
  'specs.differences.decide',
  'specs.differences.handOver',
  'specs.differences.reopen',
  'specs.differences.work',
  'specs.differences.takeTest',
  // DFT-5: the answer names nobody to them
  'specs.differences.lookedAfter',
  'specs.differences.lookAfter',

  // work items
  'specs.workItems.list',
  'specs.workItems.groups',
  // CWK-8: out of the items of their parts
  'specs.workItems.next',
  'specs.workItems.plan',
  'specs.workItems.epics',
  'specs.workItems.export',
  'specs.workItems.get',
  'specs.workItems.events',
  'specs.workItems.comments',
  'specs.workItems.context',
  'specs.workItems.contextTargets',
  'specs.workItems.addContext',
  'specs.workItems.removeContext',
  'specs.workItems.create',
  'specs.workItems.update',
  'specs.workItems.bulk',
  // names and changes only the items that the person may see
  'specs.programWork.get',
  'specs.programWork.takeBack',
  'specs.workItems.move',
  'specs.workItems.cancel',
  'specs.workItems.restore',
  'specs.workItems.comment',
  'specs.workItems.addDependency',
  'specs.workItems.removeDependency',
  'specs.workItems.addLink',
  'specs.workItems.removeLink',
  'specs.workItems.tick',
  'specs.workItems.stillFits',
  'specs.workItemStatuses.list',
  'specs.phases.list',
  'specs.signatures.list',
  'specs.signatures.check',
  'specs.views.list',
  'specs.views.create',
  'specs.views.update',
  'specs.views.delete',

  // attachments
  'specs.attachments.create',
  'specs.attachments.read',
  'specs.attachments.info',
  'specs.attachments.html',
  'specs.attachments.listForItem',
  'specs.attachments.delete',

  // clickable designs and slides of their documents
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

  // tests
  'specs.testCases.list',
  'specs.testCases.get',
  'specs.testCases.history',
  'specs.testCases.comments',
  'specs.testCases.attachments',
  'specs.testCases.comment',
  'specs.lineTests.list',

  // knowledge
  'specs.knowledge.project.list',
  'specs.knowledge.search',
  'specs.knowledge.get',
  'specs.knowledge.text',
  'specs.knowledge.quotes',
  'specs.knowledge.download',
  'specs.knowledge.preview',
  'specs.knowledge.links.workItem.list',
  'specs.knowledge.links.document.list',

  // the agent's chat
  'specs.agentJobs.readiness',
  'specs.agentModels.list',
  'specs.modelWords.get',
  'specs.agentChats.list',
  'specs.agentChats.create',
  'specs.agentChats.get',
  'specs.agentChats.events',
  'specs.agentChats.export',
  'specs.agentChats.update',
  'specs.agentChats.memory',
  'specs.agentChats.goOn',
  'specs.agentChats.correctSummary',
  'specs.agentChats.delete',
  'specs.agentChats.read',
  'specs.agentChats.send',
  'specs.agentChats.cancel',
  'specs.agentChats.removeQueued',
  // TIM-4: their own requests in the line for a workspace, and how many wait; a guest learns nothing of who is busy
  'specs.projects.workspaceLine',
  'specs.agentChats.changeWaiting',
  'specs.agentChats.changes',
  'specs.agentChats.steps',
  'specs.agentChats.helper',
  'specs.agentChats.stopHelper',
  'specs.agentChats.decideChanges',
  'specs.agentChats.apply',
  'specs.pagesToTake.ofChat',
  'specs.pagesToTake.get',
  // BIG-3: a press on pages of their own answers, each made with the rights that they have
  'specs.pageTakes.create',
  'specs.pageTakes.get',
  'specs.pageTakes.again',
  'specs.pageTakes.undo',
  // … and pages that were sent to them; who has a part of the project sends to nobody, for they are not told who works on it
  'specs.sentPages.list',
  'specs.sentPages.people',
  'specs.sentPages.send',
  'specs.sentPages.get',
  'specs.sentPages.take',
  // WHL-5: of a long run the pages that they may open, and what is to be decided about these
  'specs.recovery.report.runs',
  'specs.recovery.report.get',
  'specs.agentChats.takeBack',
  'specs.agentChats.attachments',
  'specs.agentChats.attachment',
  'specs.agentChats.readAttachment',
  'specs.agentChats.createAttachment',
  'specs.agentChats.deleteAttachment',
  'specs.severalAnswers.offer',
  'specs.severalAnswers.get',
  'specs.severalAnswers.again',
  // TRC-9: what waits for the person who asked, and the mark of a document
  'specs.heldTexts.list',
  'specs.heldTexts.decide',
  'specs.documentMarks.get',
] as const satisfies readonly RouteId[]

export const AREA_ROUTES: ReadonlySet<string> = new Set(ROUTES)
