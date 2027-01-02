/**
 * Every route of Studio with what it needs, for the tests that ask all of them: with each right on a project (ORG-1), and with units (ORG-3).
 * A new route stands in one of these lists, or both tests fail.
 */
import { STUDIO_PROJECT_RIGHTS, type StudioProjectRight } from '@nexgile/platform-client'
import type { Action } from '../../../authz/actions.ts'

/** The right on the project that each route below a project needs, as docs/agents/project-members.md says it. */
export const NEEDS: Record<StudioProjectRight, string> = {
  look: `
    access.get locks.list branches.list promotions.list promotions.look promotions.compare promotions.files promotions.get promotions.request ways.get ways.values ways.settings projects.get versions.list versions.sittings versions.get versions.files versions.file versions.package versions.download versions.compare store.origin texts.ofProject readySkills.inProject readySkills.readers decisionTables.ofProject decisionTables.effect git.get
    map.list map.reviewers map.get map.history map.source pipeline.places tests.withRelease toolTexts.get toolTexts.calls rounds.list rounds.get rounds.talk improve.page improve.get modelChoice.get modelChoice.hints findings.get findings.people watches.list classes.list classes.get classes.case answers.ofChat answers.notRight examples.list tables.asked tables.places tables.work systems.places systems.work tests.get tests.files tests.cases tests.change tests.saved caseTests.list caseTests.get testReports.list testReports.get testReports.file judges.ofProject judges.runs judges.tried tries.list tries.look tries.chats tries.chat tryPins.list tries.input tryFiles.list releases.page releases.list releases.get releases.file pipeline.tests pipeline.release trial.release
    companyMap.ofProject companyMap.entries companyMap.effect companyMap.given companyMap.give`,
  change: `
    answers.mark answers.unmark locks.ask toolTexts.estimate toolTexts.start toolTexts.work toolTexts.take toolTexts.leave branches.make branches.rename branches.delete branches.bringBack branches.takeIn promotions.bring promotions.renew promotions.withdraw promotions.merge promotions.undo ways.addValue ways.putValue ways.removeValue projects.update versions.save versions.restore store.take texts.take readySkills.takeInto readySkills.newerIn readySkills.takeNewerIn decisionTables.take notes.people git.look git.decide map.drafts map.compare map.serviceFile map.checks tables.ask tables.stop systems.ask systems.stop documents.read
    assistant.get assistant.start assistant.addDocument assistant.removeDocument assistant.chat assistant.send assistant.events assistant.stop assistant.delete assistant.draft assistant.accept assistant.refuse
    judges.use judges.measure judges.stop judges.setSeverity judges.takeAll judges.propose judges.try judges.stopTry rounds.start rounds.stop rounds.judge improve.look improve.start improve.stop improve.take improve.refuse improve.allow modelChoice.ask modelChoice.try modelChoice.stop modelChoice.take findings.state findings.give watches.set classes.add classes.mark classes.delete classes.take classes.measure classes.stop caseTests.take caseTests.decline
    protect.try tests.make tests.createSet tests.lookPast tests.keepPast tests.ask tests.takeBack tests.lookSaved tests.keepSaved tries.start tries.say tries.stop tryFiles.add tryFiles.text tryFiles.delete tryPins.add tryPins.delete releases.ask releases.signAgain releases.withdraw releases.addReport releases.runTests releases.stopTests pipeline.send pipeline.check trial.send companyMap.take`,
  release: `
    promotions.answer answers.done locks.lock locks.unlock map.settings map.decide map.approve tests.updateSet tests.deleteSet tests.decide tests.lock tests.accept tests.decline releases.approve releases.refuse releases.allow releases.statement releases.sign releases.takeBack`,
  manage: `access.open access.find access.add access.change access.remove units.placeProject git.connect git.disconnect git.owners git.make branches.rules ways.choose projects.delete projects.bringBack`,
}
/** A route that asks for more when its request does, as the one of the isolation suite: the locked cases are for whoever may approve. */
export const FOR_MORE: Record<string, { right: StudioProjectRight; action: Action }> = {
  'studio.tests.files': { right: 'release', action: 'studio.entry.approve' },
  // somebody else has proposed what this takes back
  'studio.tests.takeBack': { right: 'release', action: 'studio.entry.approve' },
  // whoever the approved basis of a table names for a variant approves that one alone, all others need the right
  'studio.map.decide': { right: 'release', action: 'studio.entry.approve' },
  'studio.map.approve': { right: 'release', action: 'studio.entry.approve' },
}
/** What a role needs beside the right on the project, because the route reads or writes something that does not belong to it. */
export const BESIDE: Record<string, Action> = { 'studio.companyMap.given': 'company_map.write', 'studio.companyMap.give': 'company_map.write' }
const at = (right: StudioProjectRight) => STUDIO_PROJECT_RIGHTS.indexOf(right)
/** With which reason a route below a project refuses somebody whose role allows it, and who has `has` on the project. Null: it answers. */
export const refusalOf = (id: string, needs: StudioProjectRight, has: StudioProjectRight): 'project_right' | 'role' | null =>
  at(FOR_MORE[id]?.right ?? needs) <= at(has) ? null : id === 'studio.tests.takeBack' && at(needs) <= at(has) ? 'role' : 'project_right'
const idsOf = (words: string) => words.trim().split(/\s+/).map((id) => `studio.${id}`)
export const BELOW = STUDIO_PROJECT_RIGHTS.flatMap((right) => idsOf(NEEDS[right]).map((id) => ({ id, needs: right })))
/** The routes of the whole organisation. None of them tells of a project that is shut to whoever asks, but these: Owners and Admins find one with them, see which ones somebody else sees and manages (FIN-3), and read how many findings it has and how bad they are, without a word of them (EVA-8). */
export const FINDS: readonly string[] = ['studio.access.shut', 'studio.access.person', 'studio.access.personProjects', 'studio.findings.audit', 'studio.findings.auditFile']
export const OF_THE_ORGANISATION = idsOf(`
  access.shut access.person access.personProjects access.people access.letIn access.settings access.updateSettings groups.list groups.create groups.get groups.find groups.update groups.delete groups.add groups.remove
  home.get projects.list projects.create agents.list progress.list texts.list texts.create texts.get texts.write texts.version texts.delete readySkills.list readySkills.get readySkills.take readySkills.try readySkills.newer readySkills.takeNewer
  decisionTables.list decisionTables.create decisionTables.get decisionTables.change decisionTables.delete decisionTables.write decisionTables.version decisionTables.decide
  mailDesigns.list mailDesigns.create mailDesigns.get mailDesigns.delete mailDesigns.version mailDesigns.file mailDesigns.save mailDesigns.discard mailDesigns.goBack mailDesigns.test mailDesigns.use
  mailDesigns.statement mailDesigns.sign mailDesigns.withdraw mailDesigns.allowFront mailDesigns.removeFront
  skills.list skills.create skills.look skills.get skills.change skills.write skills.file skills.decide
  skills.addresses skills.allow skills.take skills.decideAll skills.together skills.lookAgain skills.newer skills.takeNewer
  judges.severity judges.list judges.create judges.get judges.write judges.version judges.delete judges.answers judges.addAnswers judges.answer judges.mark judges.deleteAnswer judges.decide
  store.list store.putIn store.use store.delete store.withdraw store.bringBack store.compare store.package store.decide store.takeBack
  given.list given.get given.compare given.package given.report giving.get giving.allow giving.send giving.takeBack
  packages.list packages.get registry.list registry.csv registry.agent registry.note registry.makeFolder registry.renameFolder registry.deleteFolder registry.addOutside registry.outside registry.changeOutside registry.deleteOutside
  registry.readCard registry.views registry.keepView registry.deleteView registry.settings
  registry.fields registry.makeField registry.changeField registry.deleteField registry.agentNotes registry.outsideNotes registry.offerValues registry.setValues registry.lookValuesFile registry.takeValuesFile
  units.list units.create units.sight units.get units.rename units.lookAtMove units.move units.lookAtClose units.close units.people units.find units.addPerson units.changePerson units.removePerson
  units.rules units.setRules units.placeRuntime units.placeText units.placeEntry
  contentRules.page contentRules.versions contentRules.version contentRules.file contentRules.save contentRules.goBack contentRules.discard contentRules.ask contentRules.withdraw contentRules.approve
  contentRules.refuse contentRules.statement contentRules.sign contentRules.try contentRules.tryFile contentRules.tryInRuntime contentRules.compare contentRules.examples contentRules.addExample contentRules.changeExample
  contentRules.deleteExample contentRules.runExamples contentRules.begin contentRules.measures contentRules.measure contentRules.setsSeen contentRules.setReport contentRules.timeReport contentRules.timeFile
  rulePapers.page rulePapers.setState rulePapers.addFile rulePapers.file rulePapers.setPoints rulePapers.delete rulePapers.archive
  runtimes.list runtimes.create runtimes.get runtimes.rename runtimes.lookAtDelete runtimes.delete runtimes.newCode runtimes.takeBack runtimes.numbers signing.get signing.setKey signing.update
  allRuntimes.get allRuntimes.csv findings.list findings.agents findings.lookAtMany findings.report findings.reportFile findings.audit findings.auditFile findings.told findings.setTold
  findings.fixTold findings.addChat findings.changeChat findings.deleteChat findings.tryChat allRuntimes.use allRuntimes.useFile builders.get builders.file builders.setPeople tours.list tours.keep trial.get trial.create trial.wake trial.end trial.enter
  parts.list parts.stops parts.turn parts.ask ways.list ways.create ways.change ways.delete companyMap.projects
  hosted.get hosted.order hosted.resize hosted.setKey hosted.renewKey hosted.setSignIn hosted.allow hosted.disallow hosted.setDomain hosted.lookAtDomain hosted.useDomain hosted.settings hosted.setSettings
  hosted.leave hosted.stay hosted.end hosted.export hosted.exportKeys
  hosted.state hosted.breaks hosted.measurements hosted.setTold hosted.tryTold hosted.doors hosted.askHelp hosted.endHelp
  hosted.copies hosted.copiesHistory hosted.askRestore hosted.answerRestore hosted.useRestore hosted.dropRestore hosted.setWindow hosted.updateNow hosted.makeExport hosted.takeExport`)
