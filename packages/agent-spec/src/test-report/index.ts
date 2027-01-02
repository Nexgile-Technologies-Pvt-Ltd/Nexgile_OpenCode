/**
 * The gate before a release (EVL-3): rules decide about the results of the tests, and the report keeps the proof. docs/agents/test-report.md
 * is the guide.
 *
 *   const report = await makeReport({ package: pkg, digest, parts, madeAt, madeBy: 'person:mia@acme.test', program })
 *   const signed = await signRelease({ files, report: writeReport(report), released_by, signers })
 *
 *   const answer = await checkReport({ report: release.report, package: pkg, digest, models: { main: 'made-up-1' }, now: new Date() })
 *   if (!answer.ok) for (const { code, message } of answer.reasons) ...
 *
 * Pure: it runs in a browser, in Node.js and in Bun, so the page, the server of Studio and the Runtime decide in the same way.
 */
export { type ModelInTests, modelsInTests, type NumbersOfModel, testsOfAgent, type WorkedAs } from './by-model.ts'
export { checkReport, endedOf, isOwnName, type ModelHere, type OtherModel, otherModels, passedWithReserve, REPORT_REFUSALS, withDecisions, type Reason, type ReportAnswer, type ReportQuestion, type ReportRefusal, type TestedVersion, testedVersions, versionsIn } from './check.ts'
export { comparedWithOneAgent, decide, dollars, type PartResults, percent, seconds } from './decide.ts'
export { casesOf, numbersOutside, rolesAtWork, steady, testSetDigest, toolDigests, type SetCase } from './digests.ts'
export { checkLevels, comparedLevels, levelsPartOf, type LevelsAnswer, type LevelsCompared, type LevelsHere, type LevelsRefusal } from './levels.ts'
export { explainReport } from './explain.ts'
export { comparedGroupsOf, type ComparedInTest, fairnessOf } from './groups.ts'
export { type JudgeBeside, judgesBeside, judgesOf, type JudgeSum, worstOfRun } from './judges.ts'
export { changesOf, numbersOf, outcomesOf, type OutcomeChanges, type ReportNumbers, type TestName, type TestOutcomes } from './numbers.ts'
export { makeReport, withException, type LevelsInput, type PartInput, type ReportInput, type TestedRun } from './make.ts'
export {
  ExceptionSchema, GateRulesSchema, mainPart, readReport, REPORT_FORMAT, ReportSchema, RULES, START_RULES, WITHOUT_EXCEPTION, writeReport,
  type Decision, type GateException, type GateRules, type LevelsPart, type OneAgentPart, type ReportAlike, type ReportCase, type ReportCompared, type ReportInVariant, type ReportJudged, type ReportPart, type ReportRun, type ReportValues, type Rule, type RuleResult, type TestReportFile,
} from './report.ts'
export { variantsOf, type WrongVariant } from './variants.ts'
