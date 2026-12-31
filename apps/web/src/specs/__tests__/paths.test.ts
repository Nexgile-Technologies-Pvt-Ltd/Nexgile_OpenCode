/**
 * SPC-16 step 1: the Specs area's addresses. WEB-01's shell hands the rest of `/o/:orgSlug/specs/*` to
 * `matchSpecsRoute`; an address that cannot exist is the not-found page without a request; built paths are encoded.
 */
import { describe, expect, test } from 'bun:test'
import { matchShellRoute } from '../../shell/router'
import { addressOfNewKey, orgResultsPath, resultsPath, ruleReasonsPath, aiTestSetPath, aiTestSetsPath, askPath, automationPath, automationRunPath, automationsPath, backToOldSystemPath, cloudRunPath, codeForOldSystemPath, compareSystemsPath, comparisonPath, cutoverPath, demandsPath, differencePath, differencesPath, drawingPath, drawingsPath, epicsPath, featurePath, featuresPath, feedbackConnectPath, feedbackItemPath, feedbackPath, forOldSystem, goalsPath, isDocumentId, isForOldSystem, keepOldSystem, knowledgeNotePath, knowledgePath, lostProgramPath, lostProgramsPath, matchSpecsRoute, measurementsPath, mergePath, oldSystemPath, openPointPath, openPointsPath, orgGitSettingsPath, orgKnowledgePath, orgMembersInvitePath, orgTopicsPath, ownDocPath, parityPath, placeHref, placesPath, platformUpgradePath, platformUpgradesPath, productPath, projectDocPath, projectHistoryPath, projectOfPath, projectPath, projectSettingsPath, publicFormPath, questionAnswersPath, questionSetPath, questionSetsPath, runReportPath, recoveryPath, releaseComparePath, releaseDocumentPath, releasePath, releasesPath, searchPath, secondLookPath, severalAnswersPath, sharedRequirementsPath, skillPath, skillsPath, specImpactPath, specOfPath, specPath, specPlanPath, specsHomePath, standardsPath, suggestionHref, suggestionOf, takeOverPath, testBugPath, testBugsPath, testCasePath, testDataPath, testDataSetPath, testLinksPath, testRunPath, testRunsPath, testsPath, themePath, themesPath, topicsPath, workItemPath, workItemsPath, wordChangesPath, verdictFilePath, samplePath } from '../paths'

test('QAL: the address of a project that has another key now is the same page under the new key; its home when it is no page of it', () => {
  const now = (at: string) => addressOfNewKey(at, 'acme-dev', 'NEX', 'SHOP')
  expect(now('/o/acme-dev/specs/NEX')).toBe('/o/acme-dev/specs/SHOP')
  expect(now('/o/acme-dev/specs/NEX/s/login/requirements?tab=history#block-3')).toBe('/o/acme-dev/specs/SHOP/s/login/requirements?tab=history#block-3')
  expect(now('/o/acme-dev/specs/NEX?from=mail')).toBe('/o/acme-dev/specs/SHOP?from=mail')
  // another project, whose key begins with the same letters
  expect(now('/o/acme-dev/specs/NEXT/items')).toBe('/o/acme-dev/specs/SHOP')
})

describe('matchSpecsRoute', () => {
  test.each([
    ['', { page: 'home' }],
    ['new', { page: 'newProject' }],
    ['new-programme', { page: 'newProgramme' }],
    ['TAX/programme', { page: 'programme', key: 'TAX' }],
    ['TAX/programme/x', { page: 'notFound' }],
    ['TAX/programme/releases', { page: 'programmeReleases', key: 'TAX' }],
    ['TAX/programme/releases/01A2273D-97a2-7000-9e62-918f72541c90', { page: 'programmeRelease', key: 'TAX', releaseId: '01a2273d-97a2-7000-9e62-918f72541c90' }],
    ['TAX/programme/releases/new', { page: 'notFound' }],
    ['TAX/programme/weeks', { page: 'programmeWeeks', key: 'TAX' }],
    ['TAX/programme/weeks/01a2273d-97a2-7000-9e62-918f72541c90', { page: 'programmeWeek', key: 'TAX', weekId: '01a2273d-97a2-7000-9e62-918f72541c90' }],
    ['TAX/programme/weeks/01a2273d-97a2-7000-9e62-918f72541c90/x', { page: 'notFound' }],
    ['NEX', { page: 'project', key: 'NEX' }],
    ['NC', { page: 'project', key: 'NC' }],
    ['NEX/settings', { page: 'settings', key: 'NEX', tab: null }],
    ['NEX/settings/general', { page: 'settings', key: 'NEX', tab: 'general' }],
    ['NEX/settings/members', { page: 'settings', key: 'NEX', tab: 'members' }],
    ['NEX/settings/repositories', { page: 'settings', key: 'NEX', tab: 'repositories' }],
    ['NEX/settings/pull-requests', { page: 'settings', key: 'NEX', tab: 'pull-requests' }],
    ['NEX/settings/drift-checks', { page: 'settings', key: 'NEX', tab: 'drift-checks' }],
    ['NEX/settings/feedback-form', { page: 'settings', key: 'NEX', tab: 'feedback-form' }],
    ['NEX/settings/templates', { page: 'settings', key: 'NEX', tab: 'templates' }],
    ['NEX/settings/terms', { page: 'settings', key: 'NEX', tab: 'terms' }],
    ['NEX/settings/variants', { page: 'settings', key: 'NEX', tab: 'variants' }],
    ['NEX/settings/urgent-fixes', { page: 'settings', key: 'NEX', tab: 'urgent-fixes' }],
    // SGN-5: the project's requests to and from others, and one by its id
    ['NEX/settings/requests', { page: 'settings', key: 'NEX', tab: 'requests' }],
    ['NEX/requests', { page: 'projectRequests', key: 'NEX' }],
    ['NEX/requests/00000000-0000-4000-8000-00000000ABCD', { page: 'projectRequest', key: 'NEX', requestId: '00000000-0000-4000-8000-00000000abcd' }],
    ['NEX/requests/NEX-R1', { page: 'notFound' }],
    // BIG-2: the pages that the agent wrote; which ones is in the query
    ['NEX/take-over', { page: 'takeOver', key: 'NEX' }],
    ['NEX/take-over/1', { page: 'notFound' }],
    ['NEX/requests/00000000-0000-4000-8000-00000000abcd/more', { page: 'notFound' }],
    // TRC-2: the sources to check of the project's documents
    ['NEX/sources-to-check', { page: 'sourcesToCheck', key: 'NEX' }],
    ['NEX/sources-to-check/1', { page: 'notFound' }],
    ['NEX/questions', { page: 'sourceQuestions', key: 'NEX' }],
    ['NEX/questions/1', { page: 'notFound' }],
    // NXT-1: the lists of what to do in other systems, and one of them
    ['NEX/actions', { page: 'outsideActions', key: 'NEX' }],
    ['NEX/actions/01a2273d-97a2-7000-9e62-918f72541cb0', { page: 'outsideList', key: 'NEX', listId: '01a2273d-97a2-7000-9e62-918f72541cb0' }],
    ['NEX/actions/1', { page: 'notFound' }],
    ['NEX/actions/01a2273d-97a2-7000-9e62-918f72541cb0/x', { page: 'notFound' }],
    ['NEX/requirements-without-source', { page: 'requirementsWithoutSource', key: 'NEX' }],
    ['NEX/requirements-without-source/1', { page: 'notFound' }],
    // SHL-2: the lists that the numbers of the home count
    ['NEX/progress/requirements', { page: 'stageList', key: 'NEX', stage: 'requirements' }],
    ['NEX/waits', { page: 'waits', key: 'NEX' }],
    ['NEX/progress/designs', { page: 'stageList', key: 'NEX', stage: 'designs' }],
    ['NEX/progress/tests', { page: 'stageList', key: 'NEX', stage: 'tests' }],
    ['NEX/progress', { page: 'notFound' }],
    ['NEX/progress/work', { page: 'notFound' }],
    ['NEX/progress/tests/1', { page: 'notFound' }],
    // IMP-5: the project's urgent fixes, and one by its id
    ['NEX/urgent-fixes', { page: 'urgentFixes', key: 'NEX' }],
    ['NEX/waiting-texts', { page: 'waitingTexts', key: 'NEX' }],
    ['NEX/waiting-texts/x', { page: 'notFound' }],
    ['NEX/urgent-fixes/00000000-0000-4000-8000-00000000ABCD', { page: 'urgentFix', key: 'NEX', fixId: '00000000-0000-4000-8000-00000000abcd' }],
    ['NEX/urgent-fixes/12', { page: 'notFound' }],
    ['NEX/urgent-fixes/00000000-0000-4000-8000-00000000abcd/more', { page: 'notFound' }],
    ['NEX/s/dark-mode-toggle', { page: 'spec', key: 'NEX', specSlug: 'dark-mode-toggle', documentKind: null }],
    ['NEX/s/dark-mode-toggle/requirements', { page: 'spec', key: 'NEX', specSlug: 'dark-mode-toggle', documentKind: 'requirements' }],
    ['NEX/s/login-bug/bugfix', { page: 'spec', key: 'NEX', specSlug: 'login-bug', documentKind: 'bugfix' }],
    ['NEX/s/demo/tasks', { page: 'spec', key: 'NEX', specSlug: 'demo', documentKind: 'tasks' }],
    // IMP-1: what a spec touches
    ['NEX/s/demo/impact', { page: 'specImpact', key: 'NEX', specSlug: 'demo' }],
    ['NEX/s/demo/plan', { page: 'specPlan', key: 'NEX', specSlug: 'demo' }],
    ['NEX/items/epics', { page: 'epics', key: 'NEX' }],
    ['NEX/s/demo/impact/x', { page: 'notFound' }],
    ['NEX/items', { page: 'items', key: 'NEX' }],
    ['NEX/items/board', { page: 'items', key: 'NEX', view: 'board' }],
    ['NEX/items/roadmap', { page: 'items', key: 'NEX', view: 'roadmap' }],
    ['NEX/items/NEX-12', { page: 'item', key: 'NEX', itemKey: 'NEX-12' }],
    // CWK-2: one cloud run of an item
    ['NEX/items/NEX-12/runs/01A2273D-97a2-7000-9e62-918f72541cb0', { page: 'itemRun', key: 'NEX', itemKey: 'NEX-12', runId: '01a2273d-97a2-7000-9e62-918f72541cb0' }],
    ['NEX/items/NEX-12/runs', { page: 'notFound' }],
    ['NEX/items/NEX-12/runs/12', { page: 'notFound' }],
    ['NEX/items/NEX-12/runs/01a2273d-97a2-7000-9e62-918f72541cb0/x', { page: 'notFound' }],
    ['NEX/items/OLD-12/runs/01a2273d-97a2-7000-9e62-918f72541cb0', { page: 'notFound' }],
    ['NEX/items/board/runs/01a2273d-97a2-7000-9e62-918f72541cb0', { page: 'notFound' }],
    // SPC-08: product and steering documents by name
    ['NEX/product', { page: 'product', key: 'NEX' }],
    ['NEX/product/tech', { page: 'projectDoc', key: 'NEX', name: 'tech' }],
    ['NEX/product/api-rules', { page: 'projectDoc', key: 'NEX', name: 'api-rules' }],
    [`NEX/product/0${'a'.repeat(63)}`, { page: 'projectDoc', key: 'NEX', name: `0${'a'.repeat(63)}` }],
    // SSK-1: the project's skills, and one by its name
    ['NEX/skills', { page: 'skills', key: 'NEX' }],
    ['NEX/skills/write-api-errors', { page: 'skill', key: 'NEX', name: 'write-api-errors' }],
    // DOC-1: the project's features, and one by its name
    ['NEX/features', { page: 'features', key: 'NEX' }],
    ['NEX/features/saved-cards', { page: 'feature', key: 'NEX', name: 'saved-cards' }],
    // RUL-6: a second look at its code; a feature may have that name itself
    ['NEX/features/saved-cards/second-look', { page: 'secondLook', key: 'NEX', name: 'saved-cards' }],
    ['NEX/features/second-look', { page: 'feature', key: 'NEX', name: 'second-look' }],
    [`NEX/features/0${'a'.repeat(63)}`, { page: 'feature', key: 'NEX', name: `0${'a'.repeat(63)}` }],
    // SPC-06: the project's history
    ['NEX/history', { page: 'history', key: 'NEX' }],
    // SAG-05: the feedback inbox, an item, the themes and a theme
    ['NEX/feedback', { page: 'feedback', key: 'NEX' }],
    ['NEX/feedback/FB-12', { page: 'feedbackItem', key: 'NEX', itemKey: 'FB-12' }],
    ['NEX/feedback/FB-123456789', { page: 'feedbackItem', key: 'NEX', itemKey: 'FB-123456789' }], // gitleaks:allow: a test value, not a secret (OPS-05)
    ['NEX/feedback/themes', { page: 'themes', key: 'NEX' }],
    ['NEX/feedback/connect', { page: 'feedbackConnect', key: 'NEX' }],
    ['NEX/feedback/connect/more', { page: 'notFound' }],
    ['NEX/feedback/themes/THM-3', { page: 'theme', key: 'NEX', themeKey: 'THM-3' }],
    // SAG-02: the project's knowledge files
    ['NEX/knowledge', { page: 'knowledge', key: 'NEX' }],
    // SAG-09: Ask the agent
    ['NEX/ask', { page: 'ask', key: 'NEX' }],
    // NXT-2: a question that several models answered (the id in lower case)
    ['NEX/answers/00000000-0000-4000-8000-00000000A001', { page: 'severalAnswers', key: 'NEX', severalId: '00000000-0000-4000-8000-00000000a001' }],
    // SAG-04: the project's automations, a new one, one automation and one run (ids in lower case)
    ['NEX/automations', { page: 'automations', key: 'NEX' }],
    ['NEX/automations/new', { page: 'automation', key: 'NEX', automationId: null }],
    ['NEX/automations/00000000-0000-4000-8000-00000000a001', { page: 'automation', key: 'NEX', automationId: '00000000-0000-4000-8000-00000000a001' }],
    ['NEX/automations/00000000-0000-4000-8000-00000000A001', { page: 'automation', key: 'NEX', automationId: '00000000-0000-4000-8000-00000000a001' }],
    // LRN-1: the runs behind a number of the month (which are the query string)
    ['NEX/automations/runs', { page: 'automationRuns', key: 'NEX' }],
    ['NEX/automations/runs/00000000-0000-4000-8000-00000000a001', { page: 'automationRun', key: 'NEX', runId: '00000000-0000-4000-8000-00000000a001' }],
    // SHL-5: the results of a project and over all projects (the period is the query string)
    ['NEX/results', { page: 'results', key: 'NEX' }],
    ['results', { page: 'orgResults' }],
    // SPC-14: search (the words are the query string)
    ['search', { page: 'search' }],
    // TST-1: the test cases (the filters are the query string) and one case by its number
    ['NEX/tests', { page: 'tests', key: 'NEX' }],
    ['NEX/tests/cases/1', { page: 'testCase', key: 'NEX', number: 1 }],
    ['NEX/tests/cases/123456789', { page: 'testCase', key: 'NEX', number: 123456789 }],
    // TST-3.3: the test runs (the filters are the query string) and one run by its id (in lower case)
    ['NEX/tests/runs', { page: 'testRuns', key: 'NEX' }],
    ['NEX/tests/runs/01a2273d-97a2-7000-9e62-918f72541cb0', { page: 'testRun', key: 'NEX', runId: '01a2273d-97a2-7000-9e62-918f72541cb0' }],
    ['NEX/tests/runs/01A2273D-97A2-7000-9E62-918F72541CB0', { page: 'testRun', key: 'NEX', runId: '01a2273d-97a2-7000-9e62-918f72541cb0' }],
    // TST-5.2: the bugs (the filters are the query string) and one bug by its number
    ['NEX/tests/bugs', { page: 'testBugs', key: 'NEX' }],
    ['NEX/tests/links', { page: 'testLinks', key: 'NEX' }],
    ['NEX/tests/data', { page: 'testData', key: 'NEX' }],
    ['NEX/tests/data/01A2273D-97A2-7000-9E62-918F72541F10', { page: 'testDataSet', key: 'NEX', setId: '01a2273d-97a2-7000-9e62-918f72541f10' }],
    ['NEX/tests/ai', { page: 'aiTestSets', key: 'NEX' }],
    ['NEX/tests/ai/01A2273D-97A2-7000-9E62-918F72541F10', { page: 'aiTestSet', key: 'NEX', setId: '01a2273d-97a2-7000-9e62-918f72541f10' }],
    ['NEX/tests/bugs/7', { page: 'testBug', key: 'NEX', number: 7 }],
    // SGN-3: a Word file the person asked for
    ['NEX/files/01A2273D-97a2-7000-9e62-918f72541cb0', { page: 'documentFile', key: 'NEX', fileId: '01a2273d-97a2-7000-9e62-918f72541cb0' }],
    // IMP-10: the findings the person may see, and one by its id
    ['NEX/security', { page: 'securityFindings', key: 'NEX' }],
    ['NEX/security/01A2273D-97a2-7000-9e62-918f72541cb0', { page: 'securityFinding', key: 'NEX', findingId: '01a2273d-97a2-7000-9e62-918f72541cb0' }],
    ['NEX/settings/security-contacts', { page: 'settings', key: 'NEX', tab: 'security-contacts' }],
    // REG-1: the open points (the filters are the query string) and one by its key
    ['NEX/open-points', { page: 'openPoints', key: 'NEX' }],
    ['NEX/differences', { page: 'differences', key: 'NEX' }],
    ['NEX/differences/12', { page: 'difference', key: 'NEX', number: 12 }],
    ['NEX/open-points/OP-12', { page: 'openPoint', key: 'NEX', number: 12 }],
    ['NEX/open-points/op-12', { page: 'openPoint', key: 'NEX', number: 12 }],
    ['NEX/open-points/12', { page: 'openPoint', key: 'NEX', number: 12 }],
    // DSI-2: the company's standards, a page of the organisation (no project has such a key), and a project's own tab
    ['standards', { page: 'standards' }],
    ['NEX/settings/standards', { page: 'settings', key: 'NEX', tab: 'standards' }],
    // SCP-5: the organisation's questions about quality targets
    ['quality-questions', { page: 'qualityQuestions' }],
    // SCP-12: the topics projects are checked for, and those of one project
    ['topics', { page: 'orgTopics' }],
    ['NEX/topics', { page: 'topics', key: 'NEX' }],
    // SCP-14: the goals of a project and the requirements that serve them
    ['NEX/goals', { page: 'goals', key: 'NEX' }],
    // SCP-6: the questions people were asked, one set, a new one, and the answers
    ['NEX/question-sets', { page: 'questionSets', key: 'NEX' }],
    ['NEX/question-sets/new', { page: 'questionSet', key: 'NEX', setId: null }],
    ['NEX/question-sets/answers', { page: 'questionAnswers', key: 'NEX' }],
    ['NEX/question-sets/00000000-0000-4000-8000-0000000000AB', { page: 'questionSet', key: 'NEX', setId: '00000000-0000-4000-8000-0000000000ab' }],
    // SCP-7: the organisation's lists of controls; the list and its view are in the query
    ['regulations', { page: 'orgControls' }],
    // RPO-16: the same capability in several projects; the projects are in the query
    ['compare', { page: 'compareSystems' }],
    ['compare/0192B7C1-0000-7000-8000-000000000001', { page: 'comparison', comparisonId: '0192b7c1-0000-7000-8000-000000000001' }],
    ['compare/orders', { page: 'notFound' }],
    ['compare/0192b7c1-0000-7000-8000-000000000001/x', { page: 'notFound' }],
    // RPL-1.2: the parity plans; the plan, the filters and the open feature are in the query
    ['NEX/parity', { page: 'parity', key: 'NEX' }],
    // RPL-5: the plans for a switch-over; the plan and the run are in the query
    ['NEX/switch-over', { page: 'cutover', key: 'NEX' }],
    // RPL-8: the products that become this one; the merge and the view are in the query
    ['NEX/merge', { page: 'merge', key: 'NEX' }],
    // RPO-7.3: the long recovery runs; the run is in the query
    ['NEX/recovery', { page: 'recovery', key: 'NEX' }],
    ['NEX/requirements/reasons', { page: 'ruleReasons', key: 'NEX' }],
    ['NEX/requirements/reasons/more', { page: 'notFound' }],
    ['NEX/recovery/report', { page: 'runReport', key: 'NEX' }],
    // OLD-1: the old system in seven steps; which one of several is in the query
    ['NEX/old-system', { page: 'oldSystem', key: 'NEX' }],
    ['NEX/old-system/words', { page: 'wordChanges', key: 'NEX' }],
    // EAS-6: a table of verdicts that came back
    ['NEX/old-system/verdicts/01A2C9A6-267D-7704-92C2-A1A4C063FB24/01a2c9a6-2cc1-70ac-8515-1ef97c6eaa91', { page: 'verdictFile', key: 'NEX', sampleId: '01a2c9a6-267d-7704-92c2-a1a4c063fb24', fileId: '01a2c9a6-2cc1-70ac-8515-1ef97c6eaa91' }],
    ['NEX/old-system/verdicts', { page: 'notFound' }],
    ['NEX/old-system/verdicts/01a2c9a6-267d-7704-92c2-a1a4c063fb24', { page: 'notFound' }],
    ['NEX/old-system/verdicts/01a2c9a6-267d-7704-92c2-a1a4c063fb24/7', { page: 'notFound' }],
    ['NEX/old-system/verdicts/01a2c9a6-267d-7704-92c2-a1a4c063fb24/01a2c9a6-2cc1-70ac-8515-1ef97c6eaa91/more', { page: 'notFound' }],
    // RPL-7: where each feature is live
    ['NEX/places', { page: 'places', key: 'NEX' }],
    // IMP-9: what the project has on SAP and Salesforce, and one upgrade
    ['NEX/upgrades', { page: 'platformUpgrades', key: 'NEX' }],
    ['NEX/upgrades/01A2273D-97a2-7000-9e62-918f72541cb0', { page: 'platformUpgrade', key: 'NEX', upgradeId: '01a2273d-97a2-7000-9e62-918f72541cb0' }],
    // IMP-8: what was measured of the system that runs today
    ['NEX/measurements', { page: 'measurements', key: 'NEX' }],
    ['NEX/lost-programs', { page: 'lostPrograms', key: 'NEX' }],
    ['NEX/lost-programs/01A2273D-97a2-7000-9e62-918f72541cb0', { page: 'lostProgram', key: 'NEX', programId: '01a2273d-97a2-7000-9e62-918f72541cb0' }],
    ['NEX/what-changed', { page: 'whatChanged', key: 'NEX' }],
    // RUL-9: old specs, and one comparison of them
    ['NEX/old-specs', { page: 'oldSpecs', key: 'NEX', plan: null }],
    ['NEX/old-specs/01A2273D-97a2-7000-9e62-918f72541cb0', { page: 'oldSpecs', key: 'NEX', plan: '01a2273d-97a2-7000-9e62-918f72541cb0' }],
    ['NEX/forks', { page: 'forks', key: 'NEX' }],
    // RUL-3: the reader's rules to check, and how far those that were sent are
    ['NEX/checks', { page: 'ruleChecks', key: 'NEX' }],
    ['NEX/checks/progress', { page: 'ruleCheckProgress', key: 'NEX' }],
    ['NEX/checks/interviews/0198F1B0-0000-7000-8000-000000000001', { page: 'expertInterview', key: 'NEX', interviewId: '0198f1b0-0000-7000-8000-000000000001' }],
    // SCP-1: the lists of demands; which one is in the query
    ['NEX/demands', { page: 'demands', key: 'NEX' }],
    // SCP-4: the releases, a frozen one, a document of it and its comparison
    ['NEX/releases', { page: 'releases', key: 'NEX' }],
    ['NEX/releases/01A2273D-97a2-7000-9e62-918f72541cb0', { page: 'release', key: 'NEX', releaseId: '01a2273d-97a2-7000-9e62-918f72541cb0', documentId: null }],
    ['NEX/releases/01a2273d-97a2-7000-9e62-918f72541cb0/01A2273D-97a2-7000-9e62-918f72541cb1', { page: 'release', key: 'NEX', releaseId: '01a2273d-97a2-7000-9e62-918f72541cb0', documentId: '01a2273d-97a2-7000-9e62-918f72541cb1' }],
    ['NEX/releases/01a2273d-97a2-7000-9e62-918f72541cb0/compare', { page: 'releaseCompare', key: 'NEX', releaseId: '01a2273d-97a2-7000-9e62-918f72541cb0' }],
  ])('%p', (rest, route) => {
    expect(matchSpecsRoute(rest)).toEqual(route as ReturnType<typeof matchSpecsRoute>)
  })

  test.each([
    'nex', 'N', 'NEXGILE', '1AB', 'NE-X', 'new/x', 'NEX/', 'NEX/unknown', 'NEX/settings/billing', 'NEX/settings/general/x',
    'NEX/s', 'NEX/s/', 'NEX/s/Dark Mode', 'NEX/s/../x', 'NEX/s/demo/product', 'NEX/s/demo/steering', 'NEX/s/demo/tasks/x',
    'NEX/items/NC-1', 'NEX/items/NEX-', 'NEX/items/NEX-1234567', 'NEX/items/NEX-1/edit', '<script>',
      'NEX/files', 'NEX/files/1', 'NEX/files/01a2273d-97a2-7000-9e62-918f72541cb0/x',
    'NEX/differences/', 'NEX/differences/0', 'NEX/differences/012', 'NEX/differences/x', 'NEX/differences/1234567890', 'NEX/differences/1/x',
    'NEX/open-points/', 'NEX/open-points/0', 'NEX/open-points/TC-12', 'NEX/open-points/OP-0', 'NEX/open-points/OP-012', 'NEX/open-points/OP-1234567890', 'NEX/open-points/OP-1/x', 'nex/open-points',
    'standards/x', 'standards/', 'quality-questions/x', 'quality-questions/', 'regulations/x', 'regulations/', 'NEX/regulations', 'NEX/quality-questions', 'NEX/standards', 'NEX/security/1', 'NEX/security/new', 'NEX/security/01a2273d-97a2-7000-9e62-918f72541cb0/x', 'nex/security',
    'NEX/lost-programs/', 'NEX/lost-programs/invoices', 'NEX/lost-programs/01a2273d-97a2-7000-9e62-918f72541cb0/x', 'nex/lost-programs',
    'NEX/parity/', 'NEX/parity/01a2273d-97a2-7000-9e62-918f72541cb0', 'nex/parity', 'NEX/switch-over/', 'NEX/switch-over/x', 'nex/switch-over', 'NEX/merge/', 'NEX/merge/x', 'nex/merge', 'NEX/recovery/', 'NEX/recovery/x', 'NEX/recovery/report/', 'NEX/recovery/report/x', 'nex/recovery', 'NEX/old-system/', 'NEX/old-system/x', 'nex/old-system', 'NEX/old-system/words/', 'NEX/old-system/words/x', 'NEX/old-system/Words', 'nex/old-system/words', 'NEX/places/', 'NEX/places/01a2273d-97a2-7000-9e62-918f72541cb0', 'nex/places', 'NEX/upgrades/', 'NEX/upgrades/x', 'NEX/upgrades/01a2273d-97a2-7000-9e62-918f72541cb0/x', 'nex/upgrades', 'NEX/measurements/', 'NEX/measurements/x', 'nex/measurements',
    'NEX/checks/', 'NEX/checks/me', 'NEX/checks/progress/x', 'nex/checks',
    'topics/x', 'topics/', 'NEX/topics/', 'NEX/topics/undo', 'nex/topics', 'goals', 'NEX/goals/', 'NEX/goals/1', 'NEX/question-sets/', 'NEX/question-sets/x', 'NEX/question-sets/new/x', 'NEX/question-sets/answers/x',
    'NEX/demands/', 'NEX/demands/01a2273d-97a2-7000-9e62-918f72541cb0', 'nex/demands',
    'NEX/releases/', 'NEX/releases/new', 'NEX/releases/01a2273d-97a2-7000-9e62-918f72541cb0/design', 'NEX/releases/01a2273d-97a2-7000-9e62-918f72541cb0/compare/x', 'nex/releases',
    'NEX/releases/01a2273d-97a2-7000-9e62-918f72541cb0/01a2273d-97a2-7000-9e62-918f72541cb1/x',
    'NEX/tests/links/1', 'NEX/tests/data/1', 'NEX/tests/data/01a2273d-97a2-7000-9e62-918f72541f10/x', 'NEX/tests/ai/1', 'NEX/tests/ai/01a2273d-97a2-7000-9e62-918f72541f10/x', 'NEX/tests/bugs/0', 'NEX/tests/bugs/BUG-1', 'NEX/tests/bugs/1/x', 'NEX/tests/bugs/01', 'NEX/tests/bugs/1234567890',
    'NEX/product/Tech', 'NEX/product/tech.md', 'NEX/product/-tech', 'NEX/product/../tech', `NEX/product/${'a'.repeat(65)}`, 'NEX/product/tech/x', 'NEX/product/',
    'NEX/history/', 'NEX/history/x', 'nex/history',
    'NEX/features/', 'NEX/features/Checkout', 'NEX/features/checkout.md', 'NEX/features/-x', 'NEX/features/../x', `NEX/features/${'a'.repeat(65)}`, 'NEX/features/web/checkout', 'nex/features', 'NEX/features/checkout/second-look/x', 'NEX/features/Checkout/second-look',
    'NEX/results/agreed', 'results/NEX', 'NEX/results/',
    'NEX/skills/', 'NEX/skills/Write', 'NEX/skills/SKILL.md', 'NEX/skills/-x', 'NEX/skills/../x', `NEX/skills/${'a'.repeat(65)}`, 'NEX/skills/x/SKILL.md', 'nex/skills',
    'NEX/feedback/', 'NEX/feedback/FB-0', 'NEX/feedback/fb-1', 'NEX/feedback/NEX-1', 'NEX/feedback/FB-1234567890', 'NEX/feedback/FB-1/edit',
    'NEX/feedback/themes/', 'NEX/feedback/themes/THM-0', 'NEX/feedback/themes/FB-1', 'NEX/feedback/themes/THM-1/x', 'NEX/feedback/THM-1',
    'NEX/knowledge/', 'NEX/knowledge/x', 'nex/knowledge',
    'NEX/knowledge/drawings/', 'NEX/knowledge/drawings/x', 'NEX/knowledge/drawings/00000000-0000-4000-8000-00000000a001/x', 'nex/knowledge/drawings',
    'NEX/ask/', 'NEX/ask/x', 'nex/ask',
    'NEX/answers', 'NEX/answers/', 'NEX/answers/x', 'NEX/answers/00000000-0000-4000-8000-00000000a001/x', 'nex/answers/00000000-0000-4000-8000-00000000a001',
    'NEX/automations/', 'NEX/automations/x', 'NEX/automations/new/x', 'NEX/automations/runs/', 'NEX/automations/runs/new',
    'NEX/automations/00000000-0000-4000-8000-00000000a001/x', 'NEX/automations/runs/00000000-0000-4000-8000-00000000a001/x', 'NEX/automations/00000000-0000-4000-8000-00000000a001a', 'nex/automations',
    'search/', 'search/x', 'Search',
    'NEX/tests/', 'NEX/tests/x', 'NEX/tests/cases', 'NEX/tests/cases/', 'NEX/tests/cases/0', 'NEX/tests/cases/012', 'NEX/tests/cases/1234567890',
    'NEX/tests/cases/-1', 'NEX/tests/cases/1.5', 'NEX/tests/cases/TC-1', 'NEX/tests/cases/1/x', 'NEX/tests/TC-1', 'nex/tests',
    'NEX/tests/runs/', 'NEX/tests/runs/1', 'NEX/tests/runs/new', 'NEX/tests/runs/01a2273d-97a2-7000-9e62-918f72541cb0x', 'NEX/tests/runs/01a2273d-97a2-7000-9e62-918f72541cb0/x',
    'NEX/tests/runs/../cases/1', 'NEX/tests/run/01a2273d-97a2-7000-9e62-918f72541cb0', 'nex/tests/runs',
  ])('%p is not found', (rest) => {
    expect(matchSpecsRoute(rest)).toEqual({ page: 'notFound' })
  })

  test("the shell's specs row gives the area everything after /specs", () => {
    expect(matchShellRoute('/o/acme-dev/specs')).toMatchObject({ name: 'specs', params: { orgSlug: 'acme-dev', '*': '' } })
    expect(matchShellRoute('/o/acme-dev/specs/NEX/s/demo/tasks')).toMatchObject({ name: 'specs', params: { '*': 'NEX/s/demo/tasks' } })
    expect(matchSpecsRoute(matchShellRoute('/o/acme-dev/specs/NEX/settings').params['*']!)).toEqual({ page: 'settings', key: 'NEX', tab: null })
  })
})

describe('paths', () => {
  test('REG-1: the open points and one of them; every part is encoded', () => {
    expect(demandsPath('acme dev', 'NEX', '?view=waiting')).toBe('/o/acme%20dev/specs/NEX/demands?view=waiting')
    expect(orgTopicsPath('acme dev')).toBe('/o/acme%20dev/specs/topics')
    expect([compareSystemsPath('acme dev'), compareSystemsPath('acme dev', ['SHOP', '', 'TILL']), compareSystemsPath('acme dev', ['', 'TILL', '']), compareSystemsPath('acme dev', ['', '', ''])]).toEqual(['/o/acme%20dev/specs/compare', '/o/acme%20dev/specs/compare?projects=SHOP,,TILL', '/o/acme%20dev/specs/compare?projects=,TILL', '/o/acme%20dev/specs/compare'])
    expect(comparisonPath('acme dev', 'x/1')).toBe('/o/acme%20dev/specs/compare/x%2F1')
    expect(topicsPath('acme dev', 'NEX')).toBe('/o/acme%20dev/specs/NEX/topics')
    expect([goalsPath('acme dev', 'NEX'), goalsPath('acme dev', 'NEX', 'change')]).toEqual(['/o/acme%20dev/specs/NEX/goals', '/o/acme%20dev/specs/NEX/goals?view=change'])
    expect([questionSetsPath('acme dev', 'NEX'), questionSetPath('a', 'NEX', null, '?point=3'), questionSetPath('a', 'NEX', 'x1', '?point=3'), questionAnswersPath('a', 'NEX', '?set=x1')]).toEqual(['/o/acme%20dev/specs/NEX/question-sets', '/o/a/specs/NEX/question-sets/new?point=3', '/o/a/specs/NEX/question-sets/x1', '/o/a/specs/NEX/question-sets/answers?set=x1'])
    expect(openPointsPath('acme dev', 'NEX', '?state=all')).toBe('/o/acme%20dev/specs/NEX/open-points?state=all')
    expect(differencePath('acme dev', 'NEX', 12)).toBe('/o/acme%20dev/specs/NEX/differences/12')
    expect(differencesPath('acme dev', 'NEX', '?found=2026-12')).toBe('/o/acme%20dev/specs/NEX/differences?found=2026-12')
    expect(openPointPath('acme-dev', 'NEX', 12)).toBe('/o/acme-dev/specs/NEX/open-points/OP-12')
  })

  test('the pages and the organisation pages the area links to', () => {
    expect(specsHomePath('acme-dev')).toBe('/o/acme-dev/specs')
    expect(projectPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX')
    expect(projectSettingsPath('acme-dev', 'NEX', 'members')).toBe('/o/acme-dev/specs/NEX/settings/members')
    expect(specPath('acme-dev', 'NEX', 'demo')).toBe('/o/acme-dev/specs/NEX/s/demo')
    expect(specPath('acme-dev', 'NEX', 'demo', 'design')).toBe('/o/acme-dev/specs/NEX/s/demo/design')
    expect(specPath('acme-dev', 'NEX', 'demo', 'design', 'th_1')).toBe('/o/acme-dev/specs/NEX/s/demo/design?thread=th_1')
    expect(workItemPath('acme-dev', 'NEX', 'NEX-7')).toBe('/o/acme-dev/specs/NEX/items/NEX-7')
    expect(cloudRunPath('acme-dev', 'NEX', 'NEX-7', '01a2273d-97a2-7000-9e62-918f72541cb0')).toBe('/o/acme-dev/specs/NEX/items/NEX-7/runs/01a2273d-97a2-7000-9e62-918f72541cb0')
    expect(workItemsPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/items')
    expect(workItemsPath('acme-dev', 'NEX', 'board')).toBe('/o/acme-dev/specs/NEX/items/board')
    expect(workItemsPath('acme-dev', 'NEX', 'roadmap')).toBe('/o/acme-dev/specs/NEX/items/roadmap')
    expect(projectDocPath('acme-dev', 'NEX', 'tech')).toBe('/o/acme-dev/specs/NEX/product/tech')
    expect(productPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/product')
    // #1284: every kind of a project's own documents has a page that the app knows
    for (const kind of ['product', 'steering', 'system_design', 'feature', 'skill']) {
      const page = matchSpecsRoute(ownDocPath('acme-dev', 'NEX', { kind, name: 'returns' }).replace('/o/acme-dev/specs/', ''))
      expect(page).toMatchObject({ page: { system_design: 'designDoc', feature: 'feature', skill: 'skill' }[kind] ?? 'projectDoc', name: 'returns' })
    }
    expect(ownDocPath('acme-dev', 'NEX', { kind: 'feature', name: 'returns' }, 'th_1')).toBe('/o/acme-dev/specs/NEX/features/returns?thread=th_1')
    expect(standardsPath('acme-dev')).toBe('/o/acme-dev/specs/standards')
    expect(orgKnowledgePath('acme-dev')).toBe('/o/acme-dev/settings/knowledge')
    expect(resultsPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/results')
    expect(orgResultsPath('acme-dev')).toBe('/o/acme-dev/specs/results')
    expect(skillsPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/skills')
    expect(skillPath('acme-dev', 'NEX', 'write-api-errors')).toBe('/o/acme-dev/specs/NEX/skills/write-api-errors')
    expect(featuresPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/features')
    expect(featurePath('acme-dev', 'NEX', 'saved-cards')).toBe('/o/acme-dev/specs/NEX/features/saved-cards')
    expect(secondLookPath('acme-dev', 'NEX', 'saved-cards')).toBe('/o/acme-dev/specs/NEX/features/saved-cards/second-look')
    expect(orgMembersInvitePath('acme-dev')).toBe('/o/acme-dev/settings/members#invite')
    expect(orgMembersInvitePath('acme-dev', '01a2c059-9d39-7096-92e7-a9020eee8bca')).toBe('/o/acme-dev/settings/members?show=01a2c059-9d39-7096-92e7-a9020eee8bca#invite')
    expect(orgGitSettingsPath('acme-dev')).toBe('/o/acme-dev/settings/git')
    expect(projectHistoryPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/history')
    expect(knowledgePath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/knowledge')
    expect(askPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/ask')
    expect(severalAnswersPath('acme-dev', 'NEX', '00000000-0000-4000-8000-00000000a001')).toBe('/o/acme-dev/specs/NEX/answers/00000000-0000-4000-8000-00000000a001')
    expect(takeOverPath('acme-dev', 'NEX', { chat: 'c 1' })).toBe('/o/acme-dev/specs/NEX/take-over?chat=c%201')
    expect(takeOverPath('acme-dev', 'NEX', { chat: 'c', answer: 'm' }, { messageId: 'm', proposalId: 'p2' })).toBe('/o/acme-dev/specs/NEX/take-over?chat=c&answer=m&page=m.p2')
    expect(takeOverPath('acme-dev', 'NEX', { run: 'r' })).toBe('/o/acme-dev/specs/NEX/take-over?run=r')
    expect(automationsPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/automations')
    expect(automationPath('acme-dev', 'NEX', null)).toBe('/o/acme-dev/specs/NEX/automations/new')
    expect(automationPath('acme-dev', 'NEX', '00000000-0000-4000-8000-00000000a001')).toBe('/o/acme-dev/specs/NEX/automations/00000000-0000-4000-8000-00000000a001')
    expect(automationRunPath('acme-dev', 'NEX', '00000000-0000-4000-8000-00000000a001')).toBe('/o/acme-dev/specs/NEX/automations/runs/00000000-0000-4000-8000-00000000a001')
    expect(searchPath('acme-dev')).toBe('/o/acme-dev/specs/search')
    expect(searchPath('acme-dev', 'lockout decided')).toBe('/o/acme-dev/specs/search?q=lockout%20decided')
    expect(searchPath('acme-dev', 'in:comments &? #')).toBe('/o/acme-dev/specs/search?q=in%3Acomments%20%26%3F%20%23')
    expect(projectHistoryPath('acme-dev', 'NEX', '01a2273d-97a2-7000-9e62-918f72541c90')).toBe('/o/acme-dev/specs/NEX/history?documentId=01a2273d-97a2-7000-9e62-918f72541c90')
    expect(feedbackPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/feedback')
    expect(feedbackPath('acme-dev', 'NEX', '?status=new')).toBe('/o/acme-dev/specs/NEX/feedback?status=new')
    expect(feedbackItemPath('acme-dev', 'NEX', 'FB-12')).toBe('/o/acme-dev/specs/NEX/feedback/FB-12')
    expect(feedbackConnectPath('acme-dev', 'NEX', '?open=form')).toBe('/o/acme-dev/specs/NEX/feedback/connect?open=form')
    expect(themesPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/feedback/themes')
    expect(themePath('acme-dev', 'NEX', 'THM-3')).toBe('/o/acme-dev/specs/NEX/feedback/themes/THM-3')
    expect(projectSettingsPath('acme-dev', 'NEX', 'feedback-form')).toBe('/o/acme-dev/specs/NEX/settings/feedback-form')
    expect(testsPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/tests')
    expect(testsPath('acme-dev', 'NEX', '?criterion=cart%3A2.3')).toBe('/o/acme-dev/specs/NEX/tests?criterion=cart%3A2.3')
    expect(testCasePath('acme-dev', 'NEX', 12)).toBe('/o/acme-dev/specs/NEX/tests/cases/12')
    expect(testRunsPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/tests/runs')
    expect(testRunsPath('acme-dev', 'NEX', '?status=in_progress')).toBe('/o/acme-dev/specs/NEX/tests/runs?status=in_progress')
    expect(testRunPath('acme-dev', 'NEX', '01a2273d-97a2-7000-9e62-918f72541cb0')).toBe('/o/acme-dev/specs/NEX/tests/runs/01a2273d-97a2-7000-9e62-918f72541cb0')
    expect(testRunPath('acme-dev', 'NEX', '01a2273d-97a2-7000-9e62-918f72541cb0', '?execution=x')).toBe('/o/acme-dev/specs/NEX/tests/runs/01a2273d-97a2-7000-9e62-918f72541cb0?execution=x')
    expect(testRunPath('acme-dev', 'NEX', 'a/b')).toBe('/o/acme-dev/specs/NEX/tests/runs/a%2Fb')
    expect(testLinksPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/tests/links')
    expect([testDataPath('acme-dev', 'NEX', '?new=made_up'), testDataSetPath('acme-dev', 'NEX', 's1', '?table=2')]).toEqual(['/o/acme-dev/specs/NEX/tests/data?new=made_up', '/o/acme-dev/specs/NEX/tests/data/s1?table=2'])
    expect(aiTestSetsPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/tests/ai')
    expect(aiTestSetPath('acme-dev', 'NEX', 's1', '?run=r1')).toBe('/o/acme-dev/specs/NEX/tests/ai/s1?run=r1')
    expect(testLinksPath('acme-dev', 'NEX', 'd1')).toBe('/o/acme-dev/specs/NEX/tests/links?feature=d1')
    expect(testBugsPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/tests/bugs')
    expect(testBugsPath('acme-dev', 'NEX', '?status=unresolved')).toBe('/o/acme-dev/specs/NEX/tests/bugs?status=unresolved')
    expect(testBugPath('acme-dev', 'NEX', 3)).toBe('/o/acme-dev/specs/NEX/tests/bugs/3')
    expect(parityPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/parity')
    expect(cutoverPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/switch-over')
    expect(mergePath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/merge')
    expect(oldSystemPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/old-system')
    expect(codeForOldSystemPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/settings/repositories?for=old-system')
    expect(['?for=old-system', '?a=1&for=old-system', '', '?for=', '?for=old-systems'].map(isForOldSystem)).toEqual([true, true, false, false, false])
    const system = '01a2273d-97a2-7000-9e62-918f72541cb0'
    const came = `${forOldSystem(system)}&source=agent`
    expect(came).toBe(`?for=old-system&system=${system}&source=agent`)
    expect(backToOldSystemPath('acme-dev', 'NEX', came)).toBe(`/o/acme-dev/specs/NEX/old-system?system=${system}`)
    expect(backToOldSystemPath('acme-dev', 'NEX', forOldSystem(null))).toBe('/o/acme-dev/specs/NEX/old-system')
    // another page's `system` says nothing by itself
    expect(backToOldSystemPath('acme-dev', 'NEX', `?system=${system}`)).toBeNull()
    expect([came, forOldSystem(null), `?system=${system}`, '?source=agent', ''].map(keepOldSystem)).toEqual([`?for=old-system&system=${system}`, '?for=old-system', '', '', ''])
    expect(wordChangesPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/old-system/words')
    expect(verdictFilePath('acme-dev', 'NEX', 's1', 'f1')).toBe('/o/acme-dev/specs/NEX/old-system/verdicts/s1/f1')
    expect(samplePath('acme-dev', 'NEX', 'y1', 's1')).toBe('/o/acme-dev/specs/NEX/old-system?system=y1&step=experts&sample=s1')
    expect(runReportPath('acme-dev', 'NEX', '01a2273d-97a2-7000-9e62-918f72541cb0')).toBe('/o/acme-dev/specs/NEX/recovery/report?run=01a2273d-97a2-7000-9e62-918f72541cb0')
    expect(recoveryPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/recovery')
    expect(ruleReasonsPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/requirements/reasons')
    expect(ruleReasonsPath('acme-dev', 'NEX', '01a2273d-97a2-7000-9e62-918f72541cb0')).toBe('/o/acme-dev/specs/NEX/requirements/reasons?sheet=rule-reason:01a2273d-97a2-7000-9e62-918f72541cb0')
    expect(recoveryPath('acme-dev', 'NEX', '01a2273d-97a2-7000-9e62-918f72541cb0')).toBe('/o/acme-dev/specs/NEX/recovery?run=01a2273d-97a2-7000-9e62-918f72541cb0')
    expect(placesPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/places')
    expect(platformUpgradesPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/upgrades')
    expect(platformUpgradePath('acme-dev', 'NEX', '01a2273d-97a2-7000-9e62-918f72541cb0')).toBe('/o/acme-dev/specs/NEX/upgrades/01a2273d-97a2-7000-9e62-918f72541cb0')
    expect(measurementsPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/measurements')
    expect(sharedRequirementsPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/shared-requirements')
    expect(sharedRequirementsPath('acme-dev', 'NEX', 'r1')).toBe('/o/acme-dev/specs/NEX/shared-requirements/r1')
    expect(matchSpecsRoute('NEX/shared-requirements')).toEqual({ page: 'sharedRequirements', key: 'NEX' })
    expect(matchSpecsRoute('NEX/shared-requirements/01a2273d-97a2-7000-9e62-918f72541cb0')).toEqual({ page: 'sharedRequirement', key: 'NEX', sharedId: '01a2273d-97a2-7000-9e62-918f72541cb0' })
    expect(lostProgramsPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/lost-programs')
    expect(lostProgramPath('acme-dev', 'NEX', 'p1')).toBe('/o/acme-dev/specs/NEX/lost-programs/p1')
    expect(lostProgramPath('acme-dev', 'NEX', 'p1', 's1')).toBe('/o/acme-dev/specs/NEX/lost-programs/p1#screen-s1')
    expect(releasesPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/releases')
    expect(releasePath('acme-dev', 'NEX', 'r1')).toBe('/o/acme-dev/specs/NEX/releases/r1')
    expect(releasePath('acme-dev', 'NEX', 'r1', 'items', 'NEX-7')).toBe('/o/acme-dev/specs/NEX/releases/r1?view=items&item=NEX-7')
    expect(releaseDocumentPath('acme-dev', 'NEX', 'r1', 'd1', 'a b')).toBe('/o/acme-dev/specs/NEX/releases/r1/d1#a%20b')
    expect(releaseComparePath('acme-dev', 'NEX', 'r1')).toBe('/o/acme-dev/specs/NEX/releases/r1/compare')
    expect(releaseComparePath('acme-dev', 'NEX', 'r1', 'r2', 'd1')).toBe('/o/acme-dev/specs/NEX/releases/r1/compare?to=r2&document=d1')
  })

  test("the public feedback form is outside the area, at WEB-01's /f/:orgId/:token, and its parts are encoded", () => {
    const orgId = '01a2273d-97a2-7000-9e62-918f72541c90'
    const token = 'Ab_-0123456789abcdefghijklmnopqrstuvwxyzABC'
    expect(publicFormPath(orgId, token)).toBe(`/f/${orgId}/${token}`)
    expect(matchShellRoute(publicFormPath(orgId, token))).toMatchObject({ name: 'feedbackForm', params: { orgId, token } })
    expect(publicFormPath('a/b', '../x?y')).toBe('/f/a%2Fb/..%2Fx%3Fy')
  })

  test("the project of a Specs address (the History panel's link to the project's history)", () => {
    expect(projectOfPath('/o/acme-dev/specs/NEX/s/demo/design')).toEqual({ orgSlug: 'acme-dev', key: 'NEX' })
    expect(projectOfPath('/o/acme-dev/specs/NEX')).toEqual({ orgSlug: 'acme-dev', key: 'NEX' })
    expect(projectOfPath('/o/acme%20dev/specs/NEX/product/tech')).toEqual({ orgSlug: 'acme dev', key: 'NEX' })
    for (const elsewhere of ['/o/acme-dev/specs', '/o/acme-dev/specs/new', '/o/acme-dev/settings/members', '/specs/NEX']) expect(projectOfPath(elsewhere)).toBeNull()
  })

  test('IMP-1: the Impact tab of a spec, the report of an approval, and the spec of any of its tabs', () => {
    expect(specPlanPath('acme-dev', 'NEX', 'demo')).toBe('/o/acme-dev/specs/NEX/s/demo/plan')
    expect(epicsPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/items/epics')
    expect(specImpactPath('acme-dev', 'NEX', 'demo')).toBe('/o/acme-dev/specs/NEX/s/demo/impact')
    expect(specImpactPath('a/b', 'NEX', '../x', 'a&b')).toBe('/o/a%2Fb/specs/NEX/s/..%2Fx/impact?approval=a%26b')
    for (const rest of ['', '/design', '/impact', '/contract/01a2273d-97a2-7000-9e62-918f72541cb0']) expect(specOfPath(`/o/acme%20dev/specs/NEX/s/demo${rest}`)).toEqual({ orgSlug: 'acme dev', key: 'NEX', slug: 'demo' })
    for (const elsewhere of ['/o/acme-dev/specs/NEX', '/o/acme-dev/specs/NEX/s/', '/o/acme-dev/specs/NEX/items/NEX-1', '/o/acme-dev/specs/NEX/s/Demo%20x', '/o/acme-dev/settings/members']) expect(specOfPath(elsewhere)).toBeNull()
  })

  test('KNW-5: the clickable designs of a project and one of them, by its id in small letters', () => {
    const id = '00000000-0000-4000-8000-00000000A001'
    expect(matchSpecsRoute('NEX/knowledge/drawings')).toEqual({ page: 'drawings', key: 'NEX' })
    expect(matchSpecsRoute(`NEX/knowledge/drawings/${id}`)).toEqual({ page: 'drawing', key: 'NEX', drawingId: id.toLowerCase() })
    expect(drawingsPath('acme-dev', 'NEX')).toBe('/o/acme-dev/specs/NEX/knowledge/drawings')
    expect(drawingPath('a/b', 'NEX', '../x')).toBe('/o/a%2Fb/specs/NEX/knowledge/drawings/..%2Fx')
  })
  test('KB-3: a knowledge note by its document id, lower-cased; anything else under knowledge/ is not found; the path is encoded', () => {
    const id = '0195D8A4-6C1E-7A00-8000-00000000AB01'
    expect(matchSpecsRoute(`knowledge/${id}`)).toEqual({ page: 'knowledgeNote', documentId: id.toLowerCase() })
    for (const rest of ['knowledge', 'knowledge/', 'knowledge/not-a-uuid', `knowledge/${id}/x`, `knowledge/${id.slice(1)}`, 'knowledge/..%2Fx']) expect({ rest, route: matchSpecsRoute(rest) }).toEqual({ rest, route: { page: 'notFound' } })
    // a project's knowledge page stays the project's (an upper-case key is never the lower-case segment)
    expect(matchSpecsRoute('KNOW')).toEqual({ page: 'project', key: 'KNOW' })
    expect(knowledgeNotePath('acme-dev', id.toLowerCase())).toBe(`/o/acme-dev/specs/knowledge/${id.toLowerCase()}`)
    expect(knowledgeNotePath('a/b', '../x', 'a&b=c')).toBe('/o/a%2Fb/specs/knowledge/..%2Fx?thread=a%26b%3Dc')
    expect(knowledgeNotePath('acme-dev', id, null)).toBe(`/o/acme-dev/specs/knowledge/${id}`)
    expect([isDocumentId(id), isDocumentId('x'), isDocumentId(`${id}/`), isDocumentId('')]).toEqual([true, false, false, false])
  })

  test('a thread needs a document; every part is encoded', () => {
    expect(specPath('acme-dev', 'NEX', 'demo', null, 'th_1')).toBe('/o/acme-dev/specs/NEX/s/demo')
    const odd = specPath('a/b', '../K', '../../evil?x=1#y', null)
    expect(odd).toBe('/o/a%2Fb/specs/..%2FK/s/..%2F..%2Fevil%3Fx%3D1%23y')
    expect(new URL(odd, 'https://app.example.test').pathname.startsWith('/o/a%2Fb/specs/')).toBe(true)
    expect(specPath('acme-dev', 'NEX', 'demo', 'tasks', 'a&b=c')).toBe('/o/acme-dev/specs/NEX/s/demo/tasks?thread=a%26b%3Dc')
  })
})

test('SGN-6: the address of a document with one of its suggestions in view', () => {
  const id = '01a2273d-97a2-7000-9e62-918f72541cb0'
  expect(suggestionHref('/o/a/specs/NEX/s/x/requirements', id)).toBe(`/o/a/specs/NEX/s/x/requirements?suggestion=${id}`)
  expect(suggestionHref(placeHref('/o/a/specs/NEX/s/x/requirements', '1.2'), id)).toBe(`/o/a/specs/NEX/s/x/requirements?place=1.2&suggestion=${id}`)
  expect([suggestionOf(`?place=1&suggestion=${id.toUpperCase()}`), suggestionOf(''), suggestionOf('?suggestion=<b>'), suggestionOf('?suggestion=')]).toEqual([id, null, null, null])
})
