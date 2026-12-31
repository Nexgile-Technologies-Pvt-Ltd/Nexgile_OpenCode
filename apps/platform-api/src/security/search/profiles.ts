/**
 * What makes one search differ from another (SCN-5): its area in the list of findings, its steps, its kinds as an agent reads them, what each language brings, and
 * how much each kind weighs. The engine around it (run.ts, plan.ts, finish.ts) is the same for all of them; the words of the questions stand in
 * `@nexgile/spec-model/agent-jobs-search-texts`, and the marks that a program sets in `@nexgile/shared/security-scan/survey`.
 *
 * Code that nobody uses is the one that differs most: a program, the code graph, lists it (unused.ts), and agents only look for users that the graph cannot see.
 */
import { CODE_SEARCH_AREAS, CODE_SEARCHES, type CodeAmount, type CodeSearchKind } from '@nexgile/platform-client'
import { QUALITY_KINDS, type QualityArea, type QualityKind } from '@nexgile/shared/security-scan/quality-kinds'
import { endingOf, type SurveyLanguage, surveyLanguageOf } from '@nexgile/shared/security-scan/survey'
import { SEARCH_TEXTS, type SearchTexts } from '@nexgile/spec-model/agent-jobs-search-texts'
import { hintsFor as weaknessHints, kindOfAnswer as weaknessOfAnswer, SEARCHED_KINDS } from './kinds.ts'
import { type Harm, PLAN, WEAKNESS_HARM } from './plan.ts'
import type { SearchStep } from './store.ts'

/** What one part of a search is told of a file that a program knows more about than its marks. */
type KnownFile = { covered?: readonly [covered: number, lines: number] }

export interface SearchProfile {
  search: CodeSearchKind
  area: string
  texts: Pick<SearchTexts, 'notes' | 'protection' | 'disprove'> & Partial<SearchTexts>
  /** What it goes through, one step for each stage of the page. */
  steps: readonly SearchStep[]
  kinds: ReadonlyArray<{ id: string; what: string }>
  hintsFor(paths: readonly string[]): string[]
  /** The kind as the list has it, or null for one that it has to find out by itself. */
  kindOf(said: string): string | null
  harm: Harm
  /** Claims in one question of the second look. */
  claims: number
  /** How many each part brings, whatever stands in it; left out: as few as for weaknesses. */
  claimsEach?: number
  /** What the second look costs beside that for weaknesses. */
  disproveTimes: number
  /** A finding says how much it is. */
  hasAmounts: boolean
  /** What a program knows of the file that a finding is in. */
  amountOf?(file: KnownFile): CodeAmount | null
}

type What<Area extends QualityArea> = Readonly<Record<(typeof QUALITY_KINDS)[Area][number], string>>

const SPEED: What<'speed'> = {
  query_in_loop: 'the database is asked once for each entry of a list, in a loop here or in the loop of a caller, where one question for all of them would do',
  call_in_loop: 'another program, a file or a process is asked once for each entry, one after the other, where it could be asked once, or for several at a time',
  work_in_loop: 'a list is gone through again for each entry of a list, or copied each time, so that the work grows with the square of the entries',
  large_answer: 'more is loaded or sent than anybody uses: a whole table for one page, all columns of large rows, a list without a limit, a file that is read into memory at once',
  repeated_work: 'the same result is worked out again and again although nothing changed: an expression that is compiled in a loop, a file that is read for each request, a list that is sorted for each entry',
  blocking_work: 'long work keeps all others waiting: a call that blocks the one thread of the program, a lock that is held during a call, work in a request that belongs into a job',
  whole_table_read: 'the database has to read all rows of a table that grows for a few of them: a condition that no index serves (look for the indexes in the schema and the migrations), a search from the middle of a word, a page number far down',
}
const UNUSED: What<'unused'> = {
  unused_file: 'nothing uses anything in a file',
  unused_code: 'nothing uses a function, a class or a value',
  only_tests_use: 'only its own tests use it',
  never_sent: 'it waits for a message that nothing sends',
}
const TESTS: What<'tests'> = {
  untested_rule: 'a rule of the business, a calculation or a choice that no test looks at',
  untested_failure: 'what happens when something goes wrong: an error of what is called, a refusal, half of the work done, that no test looks at',
  untested_limit: 'what happens at a limit: nothing, one, exactly the most, one more, a date at midnight or at the end of a month, that no test looks at',
  untested_access: 'who may do or see something, and that everybody else is refused, that no test looks at',
  test_checks_nothing: 'a test that is green whatever the code does: it checks nothing, it checks only what it set up itself, or its check is never reached',
}
const ACCESSIBILITY: What<'accessibility'> = {
  no_name: 'a button, a link, a picture that says something, or a frame has no name that a screen reader can read out, or one that says nothing ("here", "icon")',
  no_keyboard: 'something can be done with a mouse only: a click on something that no key reaches or presses, dragging without another way, a menu that opens only when the mouse is over it',
  field_without_label: 'a field whose name nobody is told: no label that belongs to it, only a grey text that goes away when somebody types, a group of choices without its question',
  focus_lost: 'somebody who uses the keys does not know where they are: the focus cannot be seen, stays behind a dialog, is not given back when it closes, goes nowhere after something was deleted, or in an order that makes no sense',
  not_announced: 'something changes and only eyes notice it: an error, "saved", a result, a page that loads or that changes without a new title',
  wrong_structure: 'what the page shows is not said in its code: text that only looks like a heading, a table without its head, a list of boxes, a wrong role, a page without a language',
  only_seen: 'something is said by colour, place or a picture alone, or only heard: red for wrong, a hint that shows only under the mouse, a film without subtitles',
  low_contrast: 'text or a sign that is too pale for its ground, as far as the code shows both colours',
}

const kindsOf = <Id extends string>(what: Readonly<Record<Id, string>>): SearchProfile['kinds'] => (Object.keys(what) as Id[]).map((id) => ({ id, what: what[id] }))

/** Names that agents use for the same thing. */
const OTHERS: Readonly<Record<string, QualityKind>> = {
  n_plus_one: 'query_in_loop', n_1_query: 'query_in_loop', n_1: 'query_in_loop', database_in_loop: 'query_in_loop', request_in_loop: 'call_in_loop', io_in_loop: 'call_in_loop', nested_loop: 'work_in_loop', quadratic: 'work_in_loop', unbounded_list: 'large_answer',
  missing_pagination: 'large_answer', memory: 'large_answer', missing_cache: 'repeated_work', blocking_call: 'blocking_work', missing_index: 'whole_table_read', full_table_scan: 'whole_table_read',
  untested_error: 'untested_failure', untested_error_path: 'untested_failure', untested_edge_case: 'untested_limit', untested_boundary: 'untested_limit', untested_permission: 'untested_access', untested_authorization: 'untested_access', untested_code: 'untested_rule',
  untested_branch: 'untested_rule', untested_function: 'untested_rule', empty_test: 'test_checks_nothing', no_assertion: 'test_checks_nothing',
  missing_name: 'no_name', missing_alt: 'no_name', missing_alt_text: 'no_name', missing_label: 'field_without_label', keyboard: 'no_keyboard', not_keyboard_accessible: 'no_keyboard', focus: 'focus_lost', focus_not_visible: 'focus_lost', focus_trap: 'focus_lost',
  live_region: 'not_announced', missing_announcement: 'not_announced', heading: 'wrong_structure', wrong_role: 'wrong_structure', color_only: 'only_seen', colour_only: 'only_seen', contrast: 'low_contrast', color_contrast: 'low_contrast',
}

/** One that no area knows is kept as what is most usual there: the title says what it is. */
const kindIn = (area: QualityArea, usual: QualityKind) => (said: string): string => {
  const known: readonly string[] = QUALITY_KINDS[area]
  const meant = known.includes(said) ? said : Object.hasOwn(OTHERS, said) ? OTHERS[said]! : usual
  return known.includes(meant) ? meant : usual
}

type Hints = Readonly<Partial<Record<SurveyLanguage | 'page' | 'sql', readonly string[]>>>
const hintsOf = (hints: Hints) => (paths: readonly string[]): string[] => {
  const languages = new Set<string | null>(paths.map((path) => (endingOf(path) === 'sql' ? 'sql' : surveyLanguageOf(path))))
  return (Object.keys(hints) as Array<keyof Hints>).filter((language) => languages.has(language)).flatMap((language) => hints[language]!)
}

const SPEED_HINTS: Hints = {
  typescript: [
    'TypeScript and JavaScript: `await` in a `for` loop asks one after the other; `Promise.all(rows.map(…))` asks as often, only at once. A mapper with lazy relations asks when a field is read; `include`, `with` or a loader asks once. `find` or `includes` in a loop wants a `Map` or a `Set`.',
    'The program has one thread: what ends in `Sync`, a large `JSON.parse` or an expression that never ends stops everybody. In a page, what is worked out anew at each key press or for each row counts too, when the list can be long.',
  ],
  python: ['Python: a related object that is read in a loop or in a template asks the database each time, unless `select_related`, `prefetch_related` or `joinedload` brought it along. `x in some_list` in a loop, `+=` on a long text, `.append` on a table of data, and a blocking call in an `async def`.'],
  java: ['Java and Kotlin: a lazy relation (`@OneToMany`, `@ManyToOne`) that is read in a loop or while the answer is written asks each time, unless a `join fetch` or an entity graph brought it along. `findAll()` without a page; `List.contains` in a loop; a stream over all rows that is filtered in memory.'],
  csharp: ['C#: a navigation that is read in a loop asks each time, unless `Include` brought it along; `ToList()` before `Where` loads everything; `.Result` and `.Wait()` hold a thread; `Count()` on an `IEnumerable` goes through all of it again.'],
  go: ['Go: `db.Query` in a loop over rows; a slice that grows by copying; a lock that is held during a call; `ioutil.ReadAll` of something that can be large; a goroutine for each entry without a limit.'],
  php: ['PHP: a relation that is read in `@foreach` or `foreach` asks each time, unless `with()` brought it along; `Model::all()` and then a filter; `in_array` in a loop; `array_merge` in a loop; a file that is read at each request.'],
  sql: ['SQL: a condition with a function around the column, a `like` that begins with `%`, an `offset` far down, a sub-select for each row, a foreign key without an index that is used in a join.'],
}
const TEST_HINTS: Hints = {
  typescript: ['TypeScript and JavaScript: `*.test.ts`, `*.spec.ts`, `__tests__`; browser tests (`e2e`) and tests of routes look at much at once. A test that awaits nothing, or whose `expect` stands in a callback that is never called, checks nothing.'],
  python: ['Python: `tests/`, `test_*.py`; a fixture in `conftest.py` can do what a test needs; `parametrize` holds many cases in one test. A `with pytest.raises(Exception)` that takes any error checks little.'],
  java: ['Java and Kotlin: `src/test`, and `src/it` or `*IT` for larger ones; a test in which everything is a mock often only checks its own mocks.'],
  csharp: ['C#: a project of its own whose name ends in `Tests`; `[Theory]` with `[InlineData]` holds many cases in one test.'],
  go: ['Go: `*_test.go` beside the file; a table of cases in one test; an `err` that is thrown away with `_` in a test hides a failure.'],
  php: ['PHP: `tests/Unit`, `tests/Feature`; a feature test goes through the route and so through its rights.'],
}
const PAGE_HINTS: Hints = {
  typescript: [
    'Components: what a component of the team or of a library does is in its own file (or known from the library: most menus, dialogs and tabs of the usual libraries bring names, keys and focus, when they are used as meant). `onClick` on a `div` or a row needs a button in it or a role, a place in the order of the keys and the keys themselves.',
    'What is shown under a condition and says that something failed, was saved or is loading needs a place that is read out: `role="alert"`, `role="status"` or `aria-live`, and that place has to be there before its text comes. After a change of the page without a load, somebody has to say its title and set the focus.',
  ],
  page: ['Templates: a `label` belongs to its field by `for` and `id`, or by standing around it. `placeholder` is no label. In a style, `outline: none` needs another sign for `:focus-visible`.'],
}

const QUALITY_STEPS: readonly SearchStep[] = ['survey', 'targets', 'follow', 'disprove', 'write']

const PROFILES: Readonly<Record<CodeSearchKind, SearchProfile>> = {
  weaknesses: {
    search: 'weaknesses', area: CODE_SEARCH_AREAS.weaknesses, texts: SEARCH_TEXTS.weaknesses, steps: QUALITY_STEPS, kinds: SEARCHED_KINDS, hintsFor: weaknessHints, kindOf: weaknessOfAnswer, harm: WEAKNESS_HARM, claims: PLAN.claims, disproveTimes: 1, hasAmounts: false,
  },
  slow_places: {
    search: 'slow_places', area: CODE_SEARCH_AREAS.slow_places, texts: SEARCH_TEXTS.slow_places, steps: QUALITY_STEPS, kinds: kindsOf(SPEED), hintsFor: hintsOf(SPEED_HINTS), kindOf: kindIn('speed', 'work_in_loop'),
    harm: { query_in_loop: 10, call_in_loop: 8, large_answer: 7, whole_table_read: 6, blocking_work: 5, work_in_loop: 3, repeated_work: 2 }, claims: PLAN.claims, disproveTimes: 1, hasAmounts: true,
  },
  unused_code: {
    search: 'unused_code', area: CODE_SEARCH_AREAS.unused_code, texts: SEARCH_TEXTS.unused_code, steps: ['survey', 'disprove', 'write'], kinds: kindsOf(UNUSED), hintsFor: () => [], kindOf: kindIn('unused', 'unused_code'), harm: {}, claims: 8, disproveTimes: 1.5, hasAmounts: true,
  },
  missing_tests: {
    search: 'missing_tests', area: CODE_SEARCH_AREAS.missing_tests, texts: SEARCH_TEXTS.missing_tests, steps: QUALITY_STEPS, kinds: kindsOf(TESTS), hintsFor: hintsOf(TEST_HINTS), kindOf: kindIn('tests', 'untested_rule'),
    harm: { untested_access: 10, untested_failure: 6, untested_rule: 5, untested_limit: 5, test_checks_nothing: 5 }, claims: PLAN.claims, claimsEach: 10, disproveTimes: 1, hasAmounts: false,
    amountOf: ({ covered }) => (covered && covered[1] > 0 ? { value: Math.round((covered[0] / covered[1]) * 1_000) / 10, unit: 'percent', of: null } : null),
  },
  barriers: {
    search: 'barriers', area: CODE_SEARCH_AREAS.barriers, texts: SEARCH_TEXTS.barriers, steps: QUALITY_STEPS, kinds: kindsOf(ACCESSIBILITY), hintsFor: hintsOf(PAGE_HINTS), kindOf: kindIn('accessibility', 'wrong_structure'),
    harm: { no_keyboard: 9, field_without_label: 8, no_name: 8, focus_lost: 7, not_announced: 5, wrong_structure: 3, only_seen: 3, low_contrast: 2 }, claims: PLAN.claims, claimsEach: 10, disproveTimes: 1, hasAmounts: false,
  },
}

export const profileOf = (search: CodeSearchKind): SearchProfile => PROFILES[search]
export const searchOfArea = (area: string): CodeSearchKind | null => CODE_SEARCHES.find((search) => CODE_SEARCH_AREAS[search] === area) ?? null
/** Whether agents read the code part by part; else a program lists what they look at. */
export const readsParts = (profile: Pick<SearchProfile, 'steps'>): boolean => profile.steps.includes('follow')
