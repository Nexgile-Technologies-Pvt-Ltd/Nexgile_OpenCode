/**
 * Every refusal says why. The server gives a reason with it (`details.reason`); here each reason that its code can give is looked for in the
 * code of the pages. One that nothing there knows would be read as "This isn't possible as things are now": give it a sentence, in the
 * words of its page or in `refusal-words.ts`, or write below why no person can meet it.
 */
import { describe, expect, test } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentProblem } from '../agent/model'
import { applyProblem } from '../agent/chat/model'
import { changeProblem } from '../change-requests/model'
import { workItemProblem } from '../items/errors'
import { LIMIT_KEYS, REFUSAL_KEYS } from '../refusal-words'
import { specsProblem } from '../specs-errors'
import { en } from './fixtures'

const refusedWith = (status: number, code: string, details?: Record<string, unknown>) => ({ status, code, message: 'English for a developer', ...(details && { details }) })

const ROOT = resolve(import.meta.dir, '../../../../..')

/** Reasons that no person meets in the app: a page never sends what they refuse, or says it with other words before. */
const NOT_FOR_A_PERSON: Readonly<Record<string, string>> = {
  // the page asks only for a document of the right kind, by an ID that it was given
  document_kind: 'drawings are asked for on pages that have them',
  document_mismatch: 'a job is asked for on the page of its document',
  document_not_in_project: 'a job is asked for on the page of its document',
  document_required: 'a job is asked for on the page of its document',
  no_document_of_kind: 'a job is asked for on the page of its document',
  not_a_regulation: 'the page of the controls is there for a regulation only',
  not_agent_thread: 'only a comment of the agent has the buttons',
  not_feature: 'only the page of a feature asks',
  not_feature_document: 'only the page of a feature asks',
  not_project_document: 'only the page of such a document asks',
  not_steering_document: 'a job is asked for on the page of its document',
  not_system_design: 'only the page of a design asks',
  spec_not_for_steering: 'a job is asked for on the page of its document',
  spec_not_in_project: 'a job is asked for on the page of its document',
  spec_required: 'a job is asked for on the page of its document',
  // the page offers it only where it can be done
  not_decided: 'a request can be copied once it is decided',
  not_stale: 'only a check that could not write has the button',
  other_side: 'each project has the buttons of its own side only',
  // what an agent or a program is told
  drift_check_gone: 'a job that starts by itself',
  extract_not_found: 'the agent names the code',
  extract_too_short: 'the agent names the code',
  no_linked_items: 'a job that starts by itself',
  unsupported_target: 'an agent of another version',
  urgent_fix_gone: 'a job that starts by itself',
  // a file goes up in parts, which the page counts itself
  part_number: 'the page counts the parts',
  part_size: 'the page counts the parts',
  parts_missing: 'the page counts the parts',
  // said by the code that came with it, or by the field
  not_a_link: 'the field of the address says it',
  term_taken: 'the code name_taken',
  // the answer names the reason for each demand, and is no refusal of the whole
  demand_not_found: 'one of several',
  document_not_found: 'one of several',
  place_not_found: 'one of several',
  place_repeated: 'one of several',
}

/** The text of the call that begins at `start`, up to its closing parenthesis. */
function callAt(source: string, start: number): string {
  let depth = 0
  for (let i = source.indexOf('(', start); i < source.length; i++) {
    if (source[i] === '(') depth++
    else if (source[i] === ')' && --depth === 0) return source.slice(start, i + 1)
  }
  return source.slice(start)
}

const sourcesOf = (...folders: string[]) =>
  folders.flatMap((folder) =>
    [...new Glob('**/*.{ts,tsx}').scanSync(join(ROOT, folder))].filter((file) => !/(^|\/)(__tests__|test)\/|\.(test|integration)\.tsx?$/.test(file)).map((file) => ({ file: `${folder}/${file}`, source: readFileSync(join(ROOT, folder, file), 'utf8') })),
  )

/** Each reason of the server's code, with the first place that gives it. */
function reasonsOfTheServer(): Map<string, string> {
  const files = sourcesOf('apps/platform-api/src/specs', 'apps/platform-api/src/drift')
  const found = new Map<string, string>()
  const add = (reason: string, file: string) => void (found.has(reason) || found.set(reason, file))
  for (const { file, source } of files) {
    for (const { index } of source.matchAll(/new ApiError\(/g)) for (const [, reason] of callAt(source, index).matchAll(/\breason: '(\w+)'/g)) add(reason!, file)
    // `refused('told_already', 'Somebody sent …')`: a function of the file, or of one that it imports, that puts the reason in
  }
  const helpers = new Set(files.flatMap(({ source }) => [...source.matchAll(/(?:const|function) (\w+) ?(?:= ?)?\((?:reason|why)\b[^)]*\)[^\n]*(?:\n[^\n]*){0,2}?new ApiError\(/g)].map(([, name]) => name!)))
  for (const { file, source } of files) for (const [, name, reason] of source.matchAll(/\b(\w+)\('(\w+)'/g)) if (helpers.has(name!)) add(reason!, file)
  return found
}

/** Limits whose page has one sentence for every `limit_reached`, because it is the only one that is reached there. */
const THE_ONLY_ONE: Readonly<Record<string, string>> = {
  area_members_per_project: 'specs/areas/model.ts',
  closing_points: 'specs/parity/closing/model.ts',
  code_import_versions: 'specs/uploads/model.ts',
  code_imports_per_project: 'specs/uploads/model.ts',
  guests_per_document: 'specs/guests/model.ts',
  measurement_imports: 'specs/measurements/model.ts',
  own_topics_per_org: 'specs/topics/model.ts',
  parity_run_rules: 'specs/parity/runs/model.ts',
  platform_upgrades: 'specs/platform-upgrades/model.ts',
  quality_entries_per_org: 'specs/quality/entries-problem.ts',
  question_set_people: 'specs/question-sets/model.ts',
  question_sets: 'specs/question-sets/model.ts',
  question_sets_proposed: 'specs/question-sets/model.ts',
  recovery_areas: 'specs/recovery/model.ts',
  repository_creations_per_project: 'specs/new-repository/model.ts',
  repository_templates_per_org: 'settings/pages/repository-templates-model.ts',
  template_bytes: 'specs/templates/TemplatesSettings.tsx',
  terms_per_org: 'specs/terms/terms-model.ts',
  terms_per_project: 'specs/terms/terms-model.ts',
}

/** Each limit that the server names (`SpecsLimitName`). */
function limitsOfTheServer(): string[] {
  const source = readFileSync(join(ROOT, 'apps/platform-api/src/specs/store.ts'), 'utf8')
  const start = source.indexOf('export type SpecsLimitName =')
  const lines = source.slice(start).split('\n').slice(1)
  const names: string[] = []
  for (const line of lines) {
    const name = /^ {2}\| '(\w+)'/.exec(line)?.[1]
    if (name) names.push(name)
    else if (!/^ {2}\/\//.test(line)) break
  }
  return names
}

describe('the words of a refusal', () => {
  test('every reason that the server can give is known to a page, or says why no person meets it', () => {
    const known = new Set(sourcesOf('apps/web/src').flatMap(({ source }) => [...source.matchAll(/['"](\w+)['"]|\b(\w+):/g)].map(([, quoted, key]) => quoted ?? key)))
    const reasons = reasonsOfTheServer()
    expect(reasons.size).toBeGreaterThan(250)
    const unknown = [...reasons].filter(([reason]) => !known.has(reason) && !Object.hasOwn(NOT_FOR_A_PERSON, reason)).map(([reason, file]) => `${reason} (${file})`)
    expect(unknown).toEqual([])
  })

  test('none is excused that the server does not give any more, or that has words by now', () => {
    const reasons = reasonsOfTheServer()
    expect(Object.keys(NOT_FOR_A_PERSON).filter((reason) => !reasons.has(reason) || Object.hasOwn(REFUSAL_KEYS, reason))).toEqual([])
    expect(Object.keys(REFUSAL_KEYS).filter((reason) => !reasons.has(reason))).toEqual([])
  })

  test('each has a sentence of its own, on a page and where the agent is asked', () => {
    for (const [reason, key] of Object.entries(REFUSAL_KEYS)) {
      expect(en(key), reason).toMatch(/^[A-Z].*\.$/)
      const refused = refusedWith(409, 'conflict', { reason })
      expect(specsProblem(refused).key, reason).toBe(key)
      expect(agentProblem(refused).key, reason).toBe(key)
      expect(applyProblem(refused).key, reason).toBe(reason === 'phase_gone' ? 'specs.agent.chat.errors.planPhaseGone' : key)
    }
  })

  test('a try a moment later is offered only where it may work', () => {
    expect(specsProblem(refusedWith(409, 'conflict', { reason: 'scope_changing' })).retryable).toBe(true)
    expect(specsProblem(refusedWith(409, 'conflict', { reason: 'feature_retired' })).retryable).toBeUndefined()
  })

  test('a right that is missing still has the page read what the person may do', () => {
    expect(specsProblem(refusedWith(403, 'forbidden', { reason: 'second_person_needed' }))).toEqual({ key: 'specs.refusals.secondPersonNeeded', notAllowed: true })
  })

  test('who asks the agent for something outside of their part, or of a repository that is gone, reads that', () => {
    expect(agentProblem(refusedWith(403, 'forbidden', { reason: 'outside_area' }))).toEqual({ key: 'specs.areas.errors.outside' })
    expect(agentProblem(refusedWith(409, 'conflict', { reason: 'repository_removed', provider: 'github' })).key).toStartWith('specs.repo.errors.')
    // nothing is known of it: a try again is offered, as before
    expect(agentProblem(refusedWith(500, 'internal_error'))).toEqual({ key: 'specs.agent.errors.unexpected', retryable: true })
  })

  test('a decision on a change request that is given already', () => {
    expect(changeProblem(refusedWith(409, 'conflict', { reason: 'already_given' }))).toEqual({ key: 'specs.changes.errors.alreadyGiven', stale: true })
  })

  test('the page of a change that the agent proposed is deleted since', () => {
    expect(applyProblem(refusedWith(409, 'conflict', { reason: 'spec_gone' })).key).toBe('specs.agent.chat.errors.applyGone')
  })

  test('every limit is said with its number and what to do, on its page or here', () => {
    const known = new Set(sourcesOf('apps/web/src').flatMap(({ source }) => [...source.matchAll(/['"](\w+)['"]|\b(\w+):/g)].map(([, quoted, key]) => quoted ?? key)))
    const limits = limitsOfTheServer()
    expect(limits.length).toBeGreaterThan(70)
    expect(limits.filter((limit) => !known.has(limit) && !Object.hasOwn(THE_ONLY_ONE, limit))).toEqual([])
    const ofWorkItems = sourcesOf('apps/platform-api/src/specs/work-items').map(({ source }) => source).join('\n')
    expect(Object.keys(LIMIT_KEYS).filter((limit) => !limits.includes(limit) && !ofWorkItems.includes(`'${limit}'`))).toEqual([])
    for (const [limit, file] of Object.entries(THE_ONLY_ONE)) {
      expect(limits, limit).toContain(limit)
      expect(readFileSync(join(ROOT, 'apps/web/src', file), 'utf8'), limit).toContain("'limit_reached'")
    }
    for (const [limit, key] of Object.entries(LIMIT_KEYS)) {
      const problem = specsProblem(refusedWith(422, 'limit_reached', { limit, max: 2000 }))
      expect(problem, limit).toEqual({ key, values: { max: '2,000' } })
      expect(applyProblem(refusedWith(422, 'limit_reached', { limit, max: 2000 })), limit).toEqual({ key, values: { max: '2,000' } })
      expect(workItemProblem(refusedWith(422, 'limit_reached', { limit, max: 2000 })), limit).toEqual({ key, values: { max: '2,000' } })
      expect(en(key, problem.values), limit).toMatch(/^[A-Z].* 2,000 .*\. .*\.$/)
    }
    // without the number it says that a limit is reached, and not a sentence with a gap
    expect(specsProblem(refusedWith(422, 'limit_reached', { limit: 'specs_per_project' })).key).toBe('specs.project.errors.limitReached')
  })
})
