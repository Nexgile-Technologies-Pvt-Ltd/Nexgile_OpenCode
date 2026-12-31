/**
 * Where a `specs.*` inbox item leads (SPC-16 step 9, WEB-15 step 6). The link is a same-origin path built only from
 * ids in the item's payload, each checked and percent-encoded, never a URL taken from the payload:
 *
 * - comment types (SPC-05): the document with its thread open, `/o/<slug>/specs/<KEY>/s/<specSlug>/<kind>?thread=<id>`;
 * - a knowledge note (KB-3, document kind `knowledge`): the note's page, `/o/<slug>/specs/knowledge/<documentId>`, with
 *   a comment's thread open; without a usable document id, Specs home (an organisation note's project key is that of
 *   a project nobody sees);
 * - an API contract (DSI-1, document kind `contract`): its page, `/o/<slug>/specs/<KEY>/s/<specSlug>/contract/<documentId>`,
 *   with a comment's thread open; without a usable document id, the spec;
 * - review and phase types (SPC-07), suggestions that came (SPC-04), and any other type naming a spec: the document
 *   `/o/<slug>/specs/<KEY>/s/<specSlug>/<kind>`, or the spec without a document kind;
 * - suggestions that somebody decided (SPC-04, `specs.suggestion.decided`): the document with the first of them, `?suggestion=<id>`;
 * - a version of a skill of the organisation's Skills Library (#1308, `skills.version.*`): the skill's page, `/o/<slug>/specs/skills-library/<skillId>`;
 * - the same types for a document of the project itself (a feature, a design, a product or steering document, a skill): its page by its
 *   name (`docName`), `/o/<slug>/specs/<KEY>/features/<name>?thread=<id>`; the project's home without a usable name;
 * - work item types (SPC-10): `/o/<slug>/specs/<KEY>/items/<itemKey>`;
 * - test case types (TST-1, `specs.test_case.*`): `/o/<slug>/specs/<KEY>/tests/cases/<n>` from the payload's `caseKey`
 *   (`TC-<n>`), or the project's test cases;
 * - test run types (TST-3, `specs.test_run.*`): the run, `/o/<slug>/specs/<KEY>/tests/runs/<runId>`, or the project's
 *   test runs without a usable id;
 * - open point types (REG-1, `specs.open_point.*`): the point, `/o/<slug>/specs/<KEY>/open-points/<OP-n>`, or the
 *   project's open points without a usable key;
 * - a file that changed under requirements (TRC-2, `specs.source.changed`): the project's sources to check;
 * - controls that went back (SCP-7, `specs.controls.went_back`): the gaps of their list, `/o/<slug>/specs/<KEY>/demands?list=<id>&view=gaps`, or
 *   the project's lists without a usable id;
 * - questions about sources (TRC-5, `specs.source_questions.*`): those that wait for the person, `/o/<slug>/specs/<KEY>/questions?mine=1`;
 * - pages that somebody sent to the person (BIG-3, `specs.pages.sent`): `/o/<slug>/specs/<KEY>/take-over?sent=1`;
 * - rules to check (RUL-3, `specs.rule_checks.*`): the person's queue, `/o/<slug>/specs/<KEY>/checks`;
 * - rules of a sample to grade (OLD-5, `specs.rule_samples.asked`): the step Experts of the old system, `/o/<slug>/specs/<KEY>/
 *   old-system?system=<id>&step=experts`, or of the project's first one without a usable id;
 * - the files of a published old system (OLD-7, `specs.old_system_files.*`): the step that gives them, `/o/<slug>/specs/<KEY>/old-system?
 *   system=<id>&step=publish`, or that of the project's first one without a usable id;
 * - a drop of a parity plan to agree to (RPL-1, `specs.parity.asked`): the plan with what waits, `/o/<slug>/specs/<KEY>/
 *   parity?plan=<id>&show=waiting`, or the project's parity plans without a usable id;
 * - security finding types (IMP-10, `specs.security_finding.*`): the finding, `/o/<slug>/specs/<KEY>/security/<id>`, or
 *   the project's findings without a usable id;
 * - business case types (SCP-8, `specs.theme_case.*`): the theme's Business case, `/o/<slug>/specs/<KEY>/feedback/themes/
 *   <THM-n>#case`, or the project's themes without a usable key;
 * - feedback themes (FDB-2, FDB-3): one whose Not now is over, is live or came back opens the theme, `/o/<slug>/specs/<KEY>/feedback/themes/<THM-n>`;
 *   somebody asked to start Cowork (`specs.theme_answer.asked`, DFT-4's `specs.work_item.start_asked`) the work item with what that costs, `/o/<slug>/specs/<KEY>/
 *   items/<KEY-n>?runInCloud=1`;
 * - exceptions from the standards (DSI-2): one asked for opens the organisation's Standards page, where the rule's owner
 *   decides without a role on the project; a decided or ending one the project's Standards settings;
 * - The types of a made file (SGN-3, `specs.document_file.*`): the file's page, `/o/<slug>/specs/<KEY>/files/<fileId>`;
 * - urgent fix types (IMP-5, `specs.urgent_fix.*`): the fix, `/o/<slug>/specs/<KEY>/urgent-fixes/<id>`; the weekly one,
 *   or without a usable id, the project's urgent fixes that are overdue;
 * - new code types (RPO-8, `specs.new_code.*`): the list on the project's Design page, `/o/<slug>/specs/<KEY>/design?view=text#new-code`;
 * - repositories that cannot be read any more (QAL-2, `specs.repositories.unread`): the Git settings of the organisation, or the project's
 *   repositories for who may not give the access again,
 * - fixes on release branches (RPO-14, `specs.release_fixes.*`): the list on the project's Releases page,
 *   `/o/<slug>/specs/<KEY>/releases#release-fixes`;
 * - proposed automations (LRN-5, `specs.skill_proposal.*`): the proposal beside the project's Automations page,
 *   `/o/<slug>/specs/<KEY>/automations?sheet=proposal:<id>`;
 * - differences between code and documents (DFT-1, `specs.drift.*`): the one that waits, `/o/<slug>/specs/<KEY>/differences/<n>`, or the list
 *   of those that wait for the person when there are several; for somebody who may not answer any more, all that wait;
 * - longer work of Ask the agent (TIM-1, `specs.agent_work.ended`): the chat, `/o/<slug>/specs/<KEY>/ask?chat=<id>`;
 * - long recovery runs (RPO-7.3, `specs.recovery_run.*`): the run, `/o/<slug>/specs/<KEY>/recovery?run=<id>`, its report at its end (WHL-5), or without a
 *   usable id the project's newest;
 * - document source types (SRC-5, `specs.knowledge_source.*`): the sources on the project's Knowledge page, or in the
 *   organisation's settings for a source of the organisation's own files;
 * - a role on a project (QAL-1, `specs.member.added`): the project's first page;
 * - a document that somebody shared (QAL-1, `specs.document.shared`): the document, or `/o/<slug>/specs/shared/<documentId>` for
 *   whoever sees nothing else of its project;
 * - a project taken into a programme (SGN-4, `specs.programme.joined`): the Programmes tab of its settings; the weekly
 *   state of a programme (`specs.programme.week_sent`): its page;
 * - a plan to retire a feature (IMP-11, `specs.feature_retirement.changed`): the feature, `/o/<slug>/specs/<KEY>/features/<name>`;
 * - requests between projects (SGN-5, `specs.project_request.*`): the request, `/o/<slug>/specs/<KEY>/requests/<id>`,
 *   or without a usable id the project's requests;
 * - a deputy who was set, changed or ended (SGN-8, `specs.deputy.changed`): Deputies in the account;
 * - a guest who accepted (SGN-2.2), and guests whose end or review comes (SGN-10, `guest.*`): the project's Guests settings;
 * - what somebody left or passed on (SGN-9, `handover.*`): `handoverNotificationLink` below;
 * - change request types (SCP-3, `specs.change_request.*`): the request, `/o/<slug>/specs/<KEY>/changes/<CR-n>`, or the
 *   project's requests without a usable key;
 * - questions for people (SCP-6, `specs.question_set.*`): those that wait for the recipient open their own page,
 *   `/answer/<slug>/<setId>`, which needs no role on the project; a finished set its answers, `/o/<slug>/specs/<KEY>/
 *   question-sets/answers?set=<id>`, or the project's sets without a usable id;
 * - only `projectKey`: the project home; nothing usable: `/o/<slug>/specs`;
 * - meetings that arrive by themselves (KNW-6, `specs.meeting.waits`, `.sign_in`): the recipient's own, `/o/<slug>/specs/<KEY>/
 *   knowledge?meetings=arriving`;
 * - automation types (SAG-04, `automations.*`): the automation, `/o/<slug>/specs/<KEY>/automations/<id>`, or the
 *   project's automations without a usable id (the same page the email links to). A call that waits for approval, and a run
 *   that failed, open the run's page: `/o/<slug>/specs/<KEY>/automations/runs/<id>`.
 *
 * A value that fails its check (project key `^[A-Z][A-Z0-9]{1,5}$`, spec slug `SPEC_NAME_REGEX`, document kind one of
 * a spec's documents, item key `<KEY>-<number>`, thread id) gives the next shorter link.
 *
 * Imported by `routes.tsx` (the Specs area) and by `notifications/runtime.ts` (every alert and inbox row goes through
 * its `itemLink`), never by `shell/routes.tsx` or `notifications/links.ts`, which would make an import cycle.
 */
import { FEEDBACK_KEY_PATTERN, PAGE_ALERT_KINDS, THEME_KEY_PATTERN } from '@nexgile/platform-client'
import type { InboxItem } from '../notifications/inbox-store'
import { payloadString, registerNotificationLink } from '../notifications/links'
import { alertHref, askPath, automationPath, automationRunPath, automationsPath, arrivingMeetingsPath, changePath, changesPath, closingPath, demandsPath, differencePath, differencesPath, documentFilePath, expertInterviewPath, featurePath, feedbackItemPath, givenItemsPath, isAutomationId, isDocumentFileId, isDocumentId, isDocumentKind, isItemKeyOf, isProgrammeWeekId, isProjectDocName, isProjectKey, isProjectRequestId, isSecurityFindingId, isSpecSlug, isTestRunId, isUrgentFixId, knowledgeNotePath, knowledgePath, meetingPath, librarySkillPath, myWorkPath, newCodePath, oldSystemPath, openPointPath, openPointsPath, orgGitSettingsPath, orgKnowledgePath, ownDocPath, parityWaitingPath, programmeWeeksPath, projectPath, projectRequestPath, projectRequestsPath, projectSettingsPath, questionAnswersPath, questionSetsPath, recoveryPath, runReportPath, releaseFixesPath, ruleCheckProgressPath, ruleChecksPath, securityFindingPath, securityFindingsPath, sharedDocumentPath, skillProposalPath, skillsLibraryPath, sourceQuestionsPath, sourcesToCheckPath, specContractPath, specPath, specsHomePath, standardsPath, suggestionHref, takeOverPath, testBugPath, testBugsPath, testCasePath, testRunPath, testRunsPath, testsPath, themePath, themesPath, urgentFixesPath, urgentFixPath, workItemPath, workItemsPath } from './paths'
import { memberQuestionsPath } from '../guest/paths'
import { settingsPath } from '../settings/registry'
import { DEPUTIES_PAGE } from './deputies/model'

/** A comment thread's id (SPC-05: a UUID; anything of ids' characters is accepted, nothing else). */
const THREAD_ID = /^[A-Za-z0-9_-]{1,64}$/

/** A notice about several things at once names the first of them, and opens the list. */
const isOfSeveral = (item: Pick<InboxItem, 'payload'>): boolean => typeof item.payload?.more === 'number'

/** The document's page with the suggestion that a notice is about: a decided one is not in the text any more, and the page lists it. */
export function withDecided(href: string, item: Pick<InboxItem, 'type' | 'payload'>): string {
  const id = item.type === 'specs.suggestion.decided' ? payloadString(item, 'suggestionId') : null
  return id && isDocumentId(id) ? suggestionHref(href, id.toLowerCase()) : href
}

export function specsNotificationLink(item: Pick<InboxItem, 'type' | 'payload'>, org: { slug: string }): string {
  // KB-3: a knowledge note is opened by its document's id
  if (payloadString(item, 'documentKind') === 'knowledge') {
    const documentId = payloadString(item, 'documentId')
    if (!documentId || !isDocumentId(documentId)) return specsHomePath(org.slug)
    const thread = item.type.startsWith('specs.comment.') ? payloadString(item, 'threadId') : null
    return withDecided(knowledgeNotePath(org.slug, documentId, thread && THREAD_ID.test(thread) ? thread : null), item)
  }
  // QAL-1: a document that is all the person sees of its project has a page of its own; anybody else opens it where it is
  if (item.type === 'specs.document.shared' && payloadString(item, 'role')) {
    const documentId = payloadString(item, 'documentId')
    return documentId && isDocumentId(documentId) ? sharedDocumentPath(org.slug, documentId) : specsHomePath(org.slug)
  }
  // SGN-8: whom the person stands in for, and who for them
  if (item.type === 'specs.deputy.changed') return DEPUTIES_PAGE
  // SCP-6: whoever is asked may have no role on the project, so its key is not named
  if (item.type === 'specs.question_set.sent' || item.type === 'specs.question_set.reminder') {
    const setId = payloadString(item, 'setId')
    return setId && isDocumentId(setId) ? memberQuestionsPath(org.slug, setId.toLowerCase()) : specsHomePath(org.slug)
  }
  // SRC-8: a project asks, and who can answer does it on the organisation's page
  if (item.type === 'specs.knowledge_source.asked') return `${orgKnowledgePath(org.slug)}#asked`
  const key = payloadString(item, 'projectKey')
  // SRC-5: a source of the organisation's own files names no project
  if (item.type.startsWith('specs.knowledge_source.') && !key) return `${orgKnowledgePath(org.slug)}#sources`
  if (!key || !isProjectKey(key)) return specsHomePath(org.slug)
  const home = projectPath(org.slug, key)
  if (item.type.startsWith('specs.knowledge_source.')) return `${knowledgePath(org.slug, key)}#sources`
  if (item.type.startsWith('specs.work_item.') || item.type === 'specs.theme_answer.asked') {
    const itemKey = payloadString(item, 'itemKey')
    if (!itemKey || !isItemKeyOf(key, itemKey)) return home
    // SPC-11: several at once
    if (isOfSeveral(item)) return item.type === 'specs.work_item.assigned' || item.type === 'specs.work_item.reworded' ? givenItemsPath(org.slug, key) : workItemsPath(org.slug, key)
    // FDB-2, DFT-4: asked to start Cowork on it: the item opens with what that costs
    const isToStart = item.type === 'specs.theme_answer.asked' || item.type === 'specs.work_item.start_asked'
    return `${workItemPath(org.slug, key, itemKey)}${isToStart ? '?runInCloud=1' : ''}`
  }
  // NXT-1: a message of theirs that somebody answered
  if (item.type === 'specs.feedback.answered') {
    const itemKey = payloadString(item, 'itemKey')
    return itemKey && FEEDBACK_KEY_PATTERN.test(itemKey) ? feedbackItemPath(org.slug, key, itemKey) : home
  }
  // FDB-2: a theme whose Not now is over; FDB-3: one that is live, or came back
  if (item.type === 'specs.theme_answer.returned' || item.type === 'specs.feedback.live' || item.type.startsWith('specs.theme_live.')) {
    const themeKey = payloadString(item, 'themeKey')
    return themeKey && THEME_KEY_PATTERN.test(themeKey) ? themePath(org.slug, key, themeKey) : themesPath(org.slug, key)
  }
  if (item.type.startsWith('specs.test_case.')) {
    if (isOfSeveral(item)) return testsPath(org.slug, key)
    const number = /^TC-([1-9][0-9]{0,8})$/.exec(payloadString(item, 'caseKey') ?? '')?.[1]
    return number ? testCasePath(org.slug, key, Number(number)) : testsPath(org.slug, key)
  }
  // TST-3.3: a run's notices open the run
  if (item.type.startsWith('specs.test_run.')) {
    const runId = payloadString(item, 'runId')
    return runId && isTestRunId(runId) ? testRunPath(org.slug, key, runId.toLowerCase()) : testRunsPath(org.slug, key)
  }
  // TST-5.2: a bug's notices open the bug
  if (item.type.startsWith('specs.test_bug.')) {
    const number = /^BUG-([1-9][0-9]{0,8})$/.exec(payloadString(item, 'bugKey') ?? '')?.[1]
    return number ? testBugPath(org.slug, key, Number(number)) : testBugsPath(org.slug, key)
  }
  // REG-1: a point assigned, due soon or decided
  if (item.type.startsWith('specs.open_point.')) {
    const number = /^OP-([1-9][0-9]{0,8})$/.exec(payloadString(item, 'pointKey') ?? '')?.[1]
    return number ? openPointPath(org.slug, key, Number(number)) : openPointsPath(org.slug, key)
  }
  // LRN-5: a proposed automation for the recipient, which opens beside the page
  if (item.type.startsWith('specs.skill_proposal.')) {
    const proposalId = payloadString(item, 'proposalId')
    return proposalId && isDocumentId(proposalId) ? skillProposalPath(org.slug, key, proposalId.toLowerCase()) : automationsPath(org.slug, key)
  }
  // KNW-6: the recipient's own meetings, one of which waits, or whose sign-in ended
  if (item.type === 'specs.meeting.waits' || item.type === 'specs.meeting.sign_in') return arrivingMeetingsPath(org.slug, key)
  // KNW-4: decisions of a meeting that the recipient may suggest
  if (item.type === 'specs.meeting.asked') {
    const fileId = payloadString(item, 'fileId')
    return fileId && isDocumentId(fileId) ? meetingPath(org.slug, key, fileId.toLowerCase()) : knowledgePath(org.slug, key)
  }
  // TRC-2: a file changed under requirements
  if (item.type === 'specs.source.changed') return sourcesToCheckPath(org.slug, key)
  // SCP-7: controls of a regulation that went back
  if (item.type.startsWith('specs.controls.')) {
    const listId = payloadString(item, 'listId')
    return demandsPath(org.slug, key, listId && isDocumentId(listId) ? `?list=${listId.toLowerCase()}&view=gaps` : '')
  }
  // BIG-3: pages of the agent that somebody sent to the recipient
  if (item.type === 'specs.pages.sent') return takeOverPath(org.slug, key, { sent: true })
  // RUL-3: rules that wait for the recipient
  if (item.type.startsWith('specs.rule_checks.')) return ruleChecksPath(org.slug, key)
  // OLD-5: rules to grade, which chance picked
  if (item.type.startsWith('specs.rule_samples.')) {
    const systemId = payloadString(item, 'systemId')
    return `${oldSystemPath(org.slug, key)}?${systemId && isDocumentId(systemId) ? `system=${systemId.toLowerCase()}&` : ''}step=experts`
  }
  // OLD-7: the files of an old system are ready, or could not be made
  if (item.type.startsWith('specs.old_system_files.')) {
    const systemId = payloadString(item, 'systemId')
    return `${oldSystemPath(org.slug, key)}?${systemId && isDocumentId(systemId) ? `system=${systemId.toLowerCase()}&` : ''}step=publish`
  }
  // RUL-5: questions that wait for the recipient; one whose questions are all answered, for who asked
  if (item.type === 'specs.expert_interview.done') {
    const interviewId = payloadString(item, 'interviewId')
    return interviewId && isDocumentId(interviewId) ? expertInterviewPath(org.slug, key, interviewId.toLowerCase()) : ruleCheckProgressPath(org.slug, key)
  }
  if (item.type.startsWith('specs.expert_interview.')) return ruleChecksPath(org.slug, key)
  // TRC-5: questions about sources that wait for the recipient
  if (item.type.startsWith('specs.source_questions.')) return sourceQuestionsPath(org.slug, key, true)
  // RPL-1: a drop that waits for the person who was named
  if (item.type.startsWith('specs.parity.')) return parityWaitingPath(org.slug, key, payloadString(item, 'planId'), payloadString(item, 'level') === 'rule' ? 'rule' : 'feature')
  // RPL-9: an archive to read, or data to delete, of a system that was switched off
  if (item.type === 'specs.feature_retirement.changed') {
    const name = payloadString(item, 'name')
    return name && isProjectDocName(name) ? featurePath(org.slug, key, name) : projectPath(org.slug, key)
  }
  if (item.type === 'specs.closing.due') return closingPath(org.slug, key, payloadString(item, 'planId'))
  // SCP-3: a request to decide, or decided
  if (item.type.startsWith('specs.change_request.')) {
    const number = /^CR-([1-9][0-9]{0,8})$/.exec(payloadString(item, 'requestKey') ?? '')?.[1]
    return number ? changePath(org.slug, key, Number(number)) : changesPath(org.slug, key)
  }
  // SCP-6: everybody answered, or the last day is over
  if (item.type === 'specs.question_set.done') {
    const setId = payloadString(item, 'setId')
    return setId && isDocumentId(setId) ? questionAnswersPath(org.slug, key, `?set=${setId.toLowerCase()}`) : questionSetsPath(org.slug, key)
  }
  // IMP-10: the finding, which only the people on its list can open
  if (item.type.startsWith('specs.security_finding.')) {
    const findingId = payloadString(item, 'findingId')
    return findingId && isSecurityFindingId(findingId) ? securityFindingPath(org.slug, key, findingId.toLowerCase()) : securityFindingsPath(org.slug, key)
  }
  // SGN-3: a Word file or a PDF is ready, or could not be made
  if (item.type.startsWith('specs.document_file.')) {
    const fileId = payloadString(item, 'fileId')
    return fileId && isDocumentFileId(fileId) ? documentFilePath(org.slug, key, fileId.toLowerCase()) : home
  }
  // SCP-8: a case that waits for a decision again, or whose value to look at
  if (item.type.startsWith('specs.theme_case.')) {
    const themeKey = payloadString(item, 'themeKey')
    return themeKey && THEME_KEY_PATTERN.test(themeKey) ? `${themePath(org.slug, key, themeKey)}#case` : themesPath(org.slug, key)
  }
  // DSI-2: the rule's owner decides on the organisation's page
  if (item.type === 'specs.standards.exception_requested') return standardsPath(org.slug)
  if (item.type.startsWith('specs.standards.')) return projectSettingsPath(org.slug, key, 'standards')
  if (item.type === 'specs.member.added') return projectPath(org.slug, key)
  // SGN-4: where the project's people decide what the programme may read
  if (item.type === 'specs.programme.joined') return projectSettingsPath(org.slug, key, 'programmes')
  // SGN-4.2: the page about the week, `projectKey` being the programme's
  if (item.type === 'specs.programme.week_sent') {
    const weekId = payloadString(item, 'weekId')
    return programmeWeeksPath(org.slug, key, weekId && isProgrammeWeekId(weekId) ? weekId.toLowerCase() : undefined)
  }
  // SGN-5: the request, as the recipient's own project sees it
  if (item.type.startsWith('specs.project_request.')) {
    const requestId = payloadString(item, 'requestId')
    return requestId && isProjectRequestId(requestId) ? projectRequestPath(org.slug, key, requestId.toLowerCase()) : projectRequestsPath(org.slug, key)
  }
  // IMP-5: the fix whose spec is owed; the weekly notice counts them
  if (item.type.startsWith('specs.urgent_fix.')) {
    const fixId = payloadString(item, 'fixId')
    return fixId && isUrgentFixId(fixId) ? urgentFixPath(org.slug, key, fixId.toLowerCase()) : urgentFixesPath(org.slug, key, '?show=overdue')
  }
  // RPO-8: new code that no document links
  if (item.type.startsWith('specs.new_code.')) return newCodePath(org.slug, key)
  // QAL-2: a repository that cannot be read any more: where the access is given again, or, for who may not, the project's repositories
  if (item.type === 'specs.repositories.unread') return item.payload?.mayRepair === true ? orgGitSettingsPath(org.slug) : projectSettingsPath(org.slug, key, 'repositories')
  // RPO-14: fixes on a release branch that the default branch does not have
  if (item.type.startsWith('specs.release_fixes.')) return releaseFixesPath(org.slug, key)
  // DFT-1: places where code and documents say different things
  if (item.type.startsWith('specs.drift.')) {
    const number = item.payload?.number
    if (typeof number === 'number' && Number.isSafeInteger(number) && number > 0) return differencePath(org.slug, key, number)
    return differencesPath(org.slug, key, item.type === 'specs.drift.differences_waiting' ? '?show=mine' : '')
  }
  // TIM-1: the agent wrote for a while, and is done or stopped
  if (item.type === 'specs.agent_work.ended') {
    const chatId = payloadString(item, 'chatId')
    return askPath(org.slug, key, chatId && isDocumentId(chatId) ? chatId.toLowerCase() : null)
  }
  // RPO-7.3: a long run whose areas are ready, or that paused or ended
  if (item.type.startsWith('specs.recovery_run.')) {
    const runId = payloadString(item, 'runId')
    if (item.type === 'specs.recovery_run.ended' && item.payload?.report && runId && isDocumentId(runId)) return runReportPath(org.slug, key, runId.toLowerCase())
    return recoveryPath(org.slug, key, runId && isDocumentId(runId) ? runId.toLowerCase() : undefined)
  }
  const specSlug = payloadString(item, 'specSlug')
  const kind = payloadString(item, 'documentKind')
  const thread = item.type.startsWith('specs.comment.') ? payloadString(item, 'threadId') : null
  const threadId = thread && THREAD_ID.test(thread) ? thread : null
  // PGE-6: the page, with the alert that somebody means
  const told = item.type === 'specs.alert.told' ? PAGE_ALERT_KINDS.find((k) => k === payloadString(item, 'kind')) : undefined
  const withIts = (href: string) => (told ? alertHref(href, told) : withDecided(href, item))
  if (!specSlug || !isSpecSlug(specSlug)) {
    // a document of the project itself: a feature, a design, a product or steering document, a skill
    const name = payloadString(item, 'docName')
    return kind && name && isProjectDocName(name) ? withIts(ownDocPath(org.slug, key, { kind, name }, threadId)) : home
  }
  // DSI-1: a spec has up to ten contracts, so one is opened by its document's id
  if (kind === 'contract') {
    const documentId = payloadString(item, 'documentId')
    return documentId && isDocumentId(documentId) ? withIts(specContractPath(org.slug, key, specSlug, documentId, { threadId })) : specPath(org.slug, key, specSlug)
  }
  if (!kind || !isDocumentKind(kind)) return specPath(org.slug, key, specSlug)
  return withIts(specPath(org.slug, key, specSlug, kind, threadId))
}

export function automationsNotificationLink(item: Pick<InboxItem, 'type' | 'payload'>, org: { slug: string }): string {
  const key = payloadString(item, 'projectKey')
  if (!key || !isProjectKey(key)) return specsHomePath(org.slug)
  // what waits for a person, and why a run failed, is on the run's page
  const runId = payloadString(item, 'runId')
  if (runId && isAutomationId(runId) && (item.type === 'automations.run_waits' || payloadString(item, 'reason') === 'failed')) return automationRunPath(org.slug, key, runId)
  const id = payloadString(item, 'automationId')
  return id && isAutomationId(id) ? automationPath(org.slug, key, id) : automationsPath(org.slug, key)
}

/**
 * SGN-2.2: a guest accepted: the project's Guests settings (the person who invited is one of its Editors). SGN-10: the same for one
 * whose end comes near, a list to confirm and accesses that were paused.
 */
export function guestsNotificationLink(item: Pick<InboxItem, 'type' | 'payload'>, org: { slug: string }): string {
  const key = payloadString(item, 'projectKey')
  return key && isProjectKey(key) ? projectSettingsPath(org.slug, key, 'guests') : specsHomePath(org.slug)
}

/**
 * SGN-9: what somebody left in one project: its home, which lists it. What was passed on: the project, or **My work**
 * for several. Without a project, a question to look after a connection and its answer: the Members page, which has them.
 */
export function handoverNotificationLink(item: Pick<InboxItem, 'type' | 'payload'>, org: { slug: string }): string {
  const key = payloadString(item, 'projectKey')
  if (key && isProjectKey(key)) return projectPath(org.slug, key)
  return item.type === 'handover.passed_on' && payloadString(item, 'kind') === 'passed' ? myWorkPath(org.slug) : settingsPath(org.slug, 'members')
}

let registered = false

/** #1308: the skill whose version waits for a review or was decided; without a skill that reads, the library. */
export function skillVersionNotificationLink(item: Pick<InboxItem, 'payload'>, org: { slug: string }): string {
  const skillId = payloadString(item, 'skillId')
  return skillId && isDocumentId(skillId) ? librarySkillPath(org.slug, skillId) : skillsLibraryPath(org.slug)
}

/** Registers the `specs.`, `automations.`, `guest.`, `handover.` and `skills.version.` links once (both importers call it). */
export function registerSpecsNotificationLinks(): void {
  if (registered) return
  registered = true
  registerNotificationLink('specs.', specsNotificationLink)
  registerNotificationLink('automations.', automationsNotificationLink)
  registerNotificationLink('guest.', guestsNotificationLink)
  registerNotificationLink('handover.', handoverNotificationLink)
  registerNotificationLink('skills.version.', skillVersionNotificationLink)
}

registerSpecsNotificationLinks()
