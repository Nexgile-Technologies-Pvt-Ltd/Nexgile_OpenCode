import { NO_APPS, type AppCatalogue } from '../apps/index.ts'
import { placesOfAll, readPackage, type PackageFiles, type PackageMemory, type ReadResult } from '../files/index.ts'
import { between } from '../files/tidy.ts'
import { checkExpressions, type PackageExprProblem } from '../places/index.ts'
import type { CedarEngine } from '../policy/index.ts'
import { filePath, PACKAGE_PARTS, partOfPath, type Problem } from '../schema/index.ts'
import { amountsLikeThousand } from './amounts.ts'
import { BranchWords, checkApprovals, checkOwnMatters, checkParts, checkPlaces } from './approvals.ts'
import { checkBelowZero } from './below-zero.ts'
import { checkApps } from './apps.ts'
import { checkBasesAsOne } from './bases-as-one.ts'
import { checkChats, checkTalks } from './chats.ts'
import { CODES } from './codes.ts'
import { Conditions } from './conditions.ts'
import { checkDocuments } from './documents.ts'
import { checkWeb } from './web.ts'
import { Consequences, fixOf } from './expressions.ts'
import { HERE, type Finding, type Found } from './finding.ts'
import { checkFacts } from './facts.ts'
import { FirstFound } from './first-found.ts'
import { checkGivenFiles } from './given-files.ts'
import { checkJudges } from './judges.ts'
import { checkWishes } from './wishes.ts'
import { Known } from './known.ts'
import { checkNames } from './names.ts'
import { checkOrder } from './order.ts'
import { documentProblems, fileProblems, readingOf, repairOf } from './reading.ts'
import { checkPeople } from './people.ts'
import { checkPlans } from './plans.ts'
import { checkComputers } from './computers.ts'
import { checkWorkbenches } from './workbenches.ts'
import { checkExamples, checkQuestions } from './questions.ts'
import { checkMadeUpRows } from './made-up-rows.ts'
import { checkRecorded } from './recorded.ts'
import { checkRights } from './rights.ts'
import { checkScores } from './scores.ts'
import { checkScripts } from './scripts.ts'
import { checkCalculations } from './calculate.ts'
import { checkAlwaysRead } from './always-read.ts'
import { checkToolCalls } from './tool-calls.ts'
import { checkAlike } from './alike.ts'
import { checkAnswerSources } from './answer-sources.ts'
import { checkLanguages } from './languages.ts'
import { checkLists } from './lists.ts'
import { WrittenFiles } from './written-files.ts'
import { checkLookBack } from './look-back.ts'
import { checkMail, checkOutside } from './mails.ts'
import { checkKept } from './kept.ts'
import { Keeping } from './keeping.ts'
import { Protecting } from './protect.ts'
import { checkMemory } from './memory.ts'
import { checkOwnTables } from './own-tables.ts'
import { checkPublicAgents } from './public-agents.ts'
import { checkPrompts } from './prompts.ts'
import { checkSecrets } from './secrets.ts'
import { checkSigns } from './signs.ts'
import { checkTables } from './tables.ts'
import { checkOthers } from './others.ts'
import { checkTeams } from './teams.ts'
import { checkThings } from './things.ts'
import { checkTimes } from './times.ts'
import { checkTitles } from './titles.ts'
import { Unfilled } from './unfilled.ts'
import { Unsent } from './unsent.ts'
import { Writes } from './writes.ts'

/** The most findings in one answer, unless somebody asks for more. Nobody reads more, and most of them come from a few mistakes. */
export const MOST_FINDINGS = 200
/** More errors than these, or more warnings, are only counted: one mistake can show in millions of places, and nobody looks for the first of them. */
const MOST_KEPT = 50_000

export interface PackageCheck {
  /** True when nothing is an error. Only then can a package become a release. */
  ok: boolean
  /** Sorted by file and line. At most 200, or `most`: `rest` says how many more there are. A warning never takes the place of an error. */
  findings: Finding[]
  rest: number
  /** All of them, with those that are not shown. */
  errors: number
  warnings: number
}

/**
 * Checks a whole package: what is wrong in each file, and what only shows when all files are read together. It never throws because of what
 * a file holds, and the same files always give the same answer. Takes the files, or what `readPackage` made of them.
 *
 * Without `cedar` it reads only the head of each policy: a wrong field in a condition is then not found, and `ok` does not speak of it.
 * An editor asks for `most`, because the file that is open can be the last one in the list. Whoever only asks whether a package may be used
 * takes `only: 'error'`: warnings are counted, and nobody looks for their lines, which takes memory and time.
 *
 * `apps` is what the catalogue of ready connections knows (`factsOf` of `@nexgile/agent-connectors`). Without it, a package with a ready
 * connection is refused: its reads and actions could not be looked at.
 */
export function checkPackage(source: PackageFiles | ReadResult, { cedar = null, most = MOST_FINDINGS, only, memory, apps = NO_APPS }: { cedar?: CedarEngine | null; most?: number; only?: 'error'; memory?: PackageMemory; apps?: AppCatalogue } = {}): PackageCheck {
  const read = 'problems' in source ? source : readPackage(source, memory)
  const { files } = read.package
  const { findings, pkg, broken } = readingOf(read.package, read.problems)
  /** Those whose line is not known yet. */
  const unplaced: Array<{ finding: Finding; file: string; path: Finding['path']; code: Problem['code'] }> = []
  const addUnplaced = (finding: Finding, code: Problem['code'] = 'wrong_value') => {
    findings.push(finding)
    unplaced.push({ finding, file: finding.file, path: finding.path, code })
  }
  const place = (finding: Finding, spot: { line: number; column: number } | undefined) =>
    Object.assign(finding, { fix: finding.fix.replaceAll(HERE, spot ? `in line ${spot.line} of ${finding.file}` : `in ${finding.file}`) }, spot)
  const left = { error: 0, warning: 0 }
  const kept = { error: 0, warning: 0 }
  for (const { severity } of findings) kept[severity]++
  const isLeftOut = (severity: Finding['severity']): boolean => {
    const isKept = (only === undefined || severity === only) && kept[severity] < MOST_KEPT
    ;(isKept ? kept : left)[severity]++
    return !isKept
  }
  const add = ({ spot, ...found }: Found) => {
    const { severity } = CODES[found.code]
    if (isLeftOut(severity)) return
    if (spot) findings.push(place({ severity, ...found }, spot))
    else addUnplaced({ severity, ...found })
  }

  const known = new Known(pkg, broken, apps, files)
  const conditions = new Conditions(known)
  const branchWords = new BranchWords(known)
  const writes = new Writes(known, add)
  const unsent = new Unsent(known, add)
  const unfilled = new Unfilled(known, add)
  const writtenFiles = new WrittenFiles(known, add, memory)
  const keeping = new Keeping(known, add)
  const firstFound = new FirstFound(known, add)
  const protecting = new Protecting(known, add)
  const inExpressions = checkExpressions(pkg, (place, check) => {
    between()
    conditions.see(place, check)
    branchWords.see(place, check)
    writes.see(place, check)
    unsent.see(place, check)
    unfilled.see(place)
    writtenFiles.see(place)
    keeping.see(place)
    firstFound.see(place, check)
    protecting.see(place, check)
    checkGivenFiles(known, place, check, add)
    checkMail(known, place, check, add)
  }, apps)
  for (const problem of [...documentProblems(pkg), ...fileProblems(pkg)]) addUnplaced({ severity: 'error', ...problem, fix: repairOf(problem) }, problem.code)
  checkNames(known, add)
  checkQuestions(known, add)
  checkThings(known, add)
  const brokenOrders = checkOrder(known, conditions, add)
  conditions.report(add)
  const consequences = new Consequences(known, brokenOrders)
  /** Whether a number over a thing is wrong only because something that it is made of is: a table, a thing, a link or another number. */
  const followsInMap = ({ file, because }: PackageExprProblem): boolean => {
    const { part, id } = partOfPath(file)!
    if (part !== 'numbers' || pkg.numbers[id!]?.thing === undefined) return false
    const isWrong = (...begins: string[]) => findings.some((one) => one.severity === 'error' && begins.some((before) => one.file.startsWith(before)))
    if (isWrong(...(['objects', 'things', 'links'] as const).map((one) => PACKAGE_PARTS[one].before))) return true
    return because !== undefined && (isWrong(filePath('numbers', because)) || inExpressions.some((one) => one.severity === 'error' && one.file === filePath('numbers', because)))
  }
  for (const problem of [...inExpressions, ...amountsLikeThousand(pkg), ...checkApps(known, add)]) {
    if (consequences.follows(problem) || followsInMap(problem)) continue
    const { code, severity, file, path, message } = problem
    if (isLeftOut(severity)) continue
    addUnplaced({ code, severity, file, path, message, fix: fixOf(problem) })
  }
  between()
  writes.check()
  writes.checkKeys()
  unsent.check()
  unfilled.check()
  checkTimes(known, brokenOrders, add)
  // what is wrong in a table or a number is said there, and not once more for each example that uses it
  if (!findings.some(({ severity, file }) => severity === 'error' && file.startsWith('ontology/'))) checkExamples(known, add)
  between()
  checkTables(known, add)
  between()
  checkTeams(known, add)
  checkOthers(known, add)
  checkMemory(known, add)
  checkKept(known, add)
  keeping.check()
  protecting.check()
  checkPrompts(known, add)
  checkChats(known, add)
  checkPublicAgents(known, add)
  checkWishes(known, add)
  checkTalks(known, add)
  checkOutside(known, add)
  checkDocuments(known, add)
  checkBasesAsOne(known, add)
  checkWeb(known, add)
  between()
  checkOwnTables(known, files, add, memory)
  checkMadeUpRows(known, add)
  checkRecorded(known, add)
  checkLookBack(known, add)
  between()
  checkScripts(known, add)
  checkCalculations(known, add)
  checkAnswerSources(known, add)
  checkLanguages(known, add)
  checkLists(known, add)
  checkAlwaysRead(known, add)
  checkToolCalls(known, add)
  checkScores(known, add)
  checkPlans(known, add)
  checkComputers(known, add)
  checkWorkbenches(known, add)
  between()
  writtenFiles.check()
  between()
  checkFacts(known, add)
  checkApprovals(known, add)
  checkParts(known, add, writes)
  checkBelowZero(known, add)
  checkOwnMatters(known, add)
  checkPlaces(known, add)
  branchWords.report(add)
  firstFound.check()
  checkRights(known, cedar, add)
  between()
  checkPeople(known, add)
  checkJudges(known, add)
  checkAlike(known, add)
  checkTitles(known, add)
  checkSecrets(files, known, add, memory)
  checkSigns(files, add, memory)

  placesOfAll(files, unplaced).forEach((spot, index) => place(unplaced[index]!.finding, spot))
  const sorted = inOrder(findings)
  const errors = sorted.filter(({ severity }) => severity === 'error').length
  const shown = firstOf(sorted, most)
  return { ok: errors + left.error === 0, findings: shown, rest: sorted.length - shown.length + left.error + left.warning, errors: errors + left.error, warnings: sorted.length - errors + left.warning }
}

/** The first ones in their order, and errors before warnings when there is no room for all: whoever sees no error takes the package for right. */
function firstOf(sorted: readonly Finding[], most: number): Finding[] {
  if (sorted.length <= most) return [...sorted]
  const errors = sorted.filter(({ severity }) => severity === 'error').slice(0, most)
  const warnings = sorted.filter(({ severity }) => severity === 'warning').slice(0, most - errors.length)
  const first = new Set([...errors, ...warnings])
  return sorted.filter((finding) => first.has(finding))
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * By file, line and column, then by code, so that the same package gives the same list. A secret that was found in two ways is said once, and
 * so is a sign that the reader of the file refuses too.
 */
function inOrder(findings: readonly Finding[]): Finding[] {
  const secrets = new Set<string>()
  const refused = new Set(findings.flatMap(({ message, file, line }) => (/ invisible (?:character|mark) /.test(message) ? [`${file}:${line}`] : [])))
  return findings
    .filter(({ code, file, line }) => {
      if (code === 'UNSEEN_SIGN') return !refused.has(`${file}:${line}`)
      if (code !== 'SECRET_IN_PACKAGE') return true
      const place = `${file}:${line}`
      if (secrets.has(place)) return false
      secrets.add(place)
      return true
    })
    .sort((a, b) => compare(a.file, b.file) || (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0) || compare(a.code, b.code) || compare(JSON.stringify(a.path), JSON.stringify(b.path)) || compare(a.message, b.message))
}
