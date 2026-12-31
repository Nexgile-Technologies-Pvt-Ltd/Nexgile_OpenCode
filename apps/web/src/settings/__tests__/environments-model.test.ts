/**
 * MCH-3: what the page of environments says, apart from React. The states of the table in words, the rows of a build with their times for each way
 * in which one goes on or ends, the files that were not understood, the log as a text, and the refusals of the routes.
 */
import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { ENVIRONMENT_BUILD_CAUSES, ENVIRONMENT_BUILD_FAILURES, ENVIRONMENT_BUILD_STATES, isActiveBuild, PlatformApiError, type PlatformErrorCode, type EnvironmentBuildDetails, type EnvironmentBuildView, type EnvironmentComparison, type EnvironmentReading, type EnvironmentView } from '@nexgile/platform-client'
import {
  activeWords, buildRows, builtText, causeWords, chosenOf, clock, comparisonParts, environmentName, environmentProblem, failureKey, firstLine, folderFault, givesOf, goodBefore, isFound, listedOf, logText, noteKey, NOTE_CODES, notesOf,
  repositoriesLine, runsNow, stateOf, tookOf, tookText, versionIn, versionsText,
} from '../pages/environments-model'
import { A, B, build, details, environment, step } from './environments-fixtures'

const words = en as Record<string, string>
const shape = (b: EnvironmentBuildView, d: EnvironmentBuildDetails) => buildRows(b, d).map(row => `${row.kind} ${row.state}${row.ms === null ? '' : ` ${clock(row.ms)}`}`)

describe('the table', () => {
  test('an environment is called by its name, its repositories, or their whole names where two are the same', () => {
    expect(environmentName(environment({ name: 'The shop' }))).toBe('The shop')
    expect(environmentName(environment())).toBe('shop-demo')
    expect(environmentName(environment({ folder: 'apps/shop' }))).toBe('shop-demo/apps/shop')
    const two = [{ id: A, fullName: 'acme/shop-demo', removed: false }, { id: B, fullName: 'acme/warehouse', removed: false }]
    expect(environmentName(environment({ repositories: two }))).toBe('shop-demo + warehouse')
    expect(environmentName(environment({ repositories: [two[0]!, { id: B, fullName: 'globex/shop-demo', removed: false }] }))).toBe('acme/shop-demo + globex/shop-demo')
    expect(repositoriesLine(environment({ repositories: two, folder: 'x' }))).toBe('acme/shop-demo, acme/warehouse · x')
  })

  test('the state of each row, as the target shows it', () => {
    const say = (e: EnvironmentView) => {
      const { key, values, tone } = stateOf(e)
      return [tone, Object.entries(values ?? {}).reduce((text, [name, value]) => text.replace(`{{${name}}}`, String(value)), words[key] ?? `missing ${key}`)]
    }
    expect(say(environment())).toEqual(['good', 'Good'])
    expect(say(environment({ latest: build({ number: 9, state: 'failed', failure: 'step_failed' }), used: build({ number: 8 }) }))).toEqual(['bad', 'Version 9 failed, 8 stays'])
    expect(say(environment({ latest: build({ number: 1, state: 'failed', failure: 'step_failed' }), used: null }))).toEqual(['bad', 'Version 1 failed'])
    expect(say(environment({ latest: build({ number: 4, state: 'building', phase: 'steps', progress: { step: 2, of: 5 } }), used: build({ number: 3 }) }))).toEqual(['busy', 'Building, step 2 of 5'])
    expect(say(environment({ latest: build({ number: 4, state: 'stopped' }), used: build({ number: 3 }) }))).toEqual(['quiet', 'Version 4 was stopped, 3 stays'])
    expect(say(environment({ latest: build({ number: 1, state: 'stopped' }), used: null }))).toEqual(['quiet', 'Version 1 was stopped'])
    expect(say(environment({ latest: null, used: null }))).toEqual(['quiet', 'Not built yet'])
    // Its repository is gone: a good version does not hide that nothing new comes
    expect(say(environment({ repositories: [{ id: A, fullName: 'acme/shop-demo', removed: true }] }))).toEqual(['bad', 'Repository not connected'])
  })

  test('what runs now has words in every state and phase', () => {
    for (const state of ENVIRONMENT_BUILD_STATES.filter(isActiveBuild)) {
      for (const phase of [null, 'cloning', 'reading', 'steps', 'check', 'searching', 'sealing'] as const) {
        for (const waitsFor of [null, 'place', 'host'] as const) expect(words[activeWords(build({ state, phase, waitsFor, progress: null })).key]).toBeTruthy()
      }
    }
    expect(activeWords(build({ state: 'waiting', waitsFor: 'host' })).key).toEndWith('waitsForHost')
    expect(activeWords(build({ state: 'building', stopping: true })).key).toEndWith('stopping')
    expect(runsNow(environment({ latest: build({ state: 'copying' }) }))).toBe(true)
    expect(runsNow(environment())).toBe(false)
    expect(runsNow(environment({ latest: null }))).toBe(false)
  })

  test('how long it took: the good one, or the step at which the failed one ended', () => {
    expect(tookOf(environment())).toEqual({ seconds: 192 })
    expect(tookOf(environment({ latest: build({ state: 'failed', failure: 'step_failed', progress: { step: 4, of: 6 } }) }))).toEqual({ step: 4 })
    expect(tookOf(environment({ latest: build({ state: 'failed', failure: 'repository', progress: null }) }))).toBeNull()
    expect(tookOf(environment({ latest: build({ state: 'building' }) }))).toBeNull()
    expect(tookOf(environment({ latest: build({ state: 'stopped' }), used: build({ seconds: 60 }) }))).toEqual({ seconds: 60 })
    expect(tookText(192, 'en')).toBe('3 min 12 sec')
    expect(tookText(180, 'en')).toBe('3 min')
    expect(tookText(0, 'en')).toBe('0 sec')
    expect(tookText(59.6, 'en')).toBe('1 min')
    expect(tookText(3_720, 'en')).toBe('1 hr 2 min')
    expect([0, 8_400, 59_600, 112_000, 3_723_000].map(clock)).toEqual(['0:00', '0:08', '1:00', '1:52', '1:02:03'])
  })

  test('when it was built, by the days of the calendar', () => {
    const now = Date.parse('2026-12-31T08:00:00Z')
    const spaces = (text: string) => text.replaceAll('\u202f', ' ')
    expect(spaces(builtText('2026-12-31T02:10:00Z', now, 'en', 'UTC'))).toBe('Today, 2:10 AM')
    // Nine hours ago, and yesterday all the same
    expect(spaces(builtText('2026-12-30T23:10:00Z', now, 'en', 'UTC'))).toBe('Yesterday, 11:10 PM')
    expect(builtText('2026-12-29T02:10:00Z', now, 'en', 'UTC')).toBe('2 days ago')
    expect(builtText('no time', now, 'en')).toBe('')
  })

  test('why a build ran', () => {
    const say = (b: EnvironmentBuildView) => {
      const { key, values } = causeWords(b)
      return Object.entries(values ?? {}).reduce((text, [name, value]) => text.replace(`{{${name}}}`, String(value)), words[key] ?? `missing ${key}`)
    }
    expect(say(build())).toBe('package-lock.json changed')
    expect(say(build({ causePath: null }))).toBe('Lock file changed')
    expect(say(build({ cause: 'person', causePath: null, askedBy: { userId: A, displayName: 'Olivia Owner' } }))).toBe('Olivia Owner built it')
    // Her account was deleted since
    expect(say(build({ cause: 'person', causePath: null, askedBy: { userId: A, displayName: null } }))).toBe('Built by hand')
    for (const cause of ENVIRONMENT_BUILD_CAUSES) for (const causePath of [null, 'a/b.lock']) expect(say(build({ cause, causePath }))).not.toContain('missing')
  })

  test('the address names an environment; one that is gone shows the first', () => {
    const items = [environment(), environment({ id: B })]
    expect(chosenOf(items, B)?.id).toBe(B)
    expect(chosenOf(items, 'gone')?.id).toBe(A)
    expect(chosenOf(items, null)?.id).toBe(A)
    expect(chosenOf([], A)).toBeNull()
  })

  test('many: the first ones and the chosen one, and all of them for a search', () => {
    const items = Array.from({ length: 100 }, (_, i) => environment({ id: `e${i}`, folder: `services/part-${i}` }))
    const idsOf = (shown: number, chosen: number, isSearching = false) => listedOf(items, shown, items[chosen]!, isSearching).map(e => items.indexOf(e))
    expect(idsOf(3, 1)).toEqual([0, 1, 2])
    expect(idsOf(3, 73)).toEqual([0, 1, 2, 73])
    expect(idsOf(3, 73, true)).toHaveLength(100)
    expect(idsOf(100, 1)).toHaveLength(100)
    expect(listedOf([], 10, null, false)).toEqual([])
  })

  test('one is found by any of its words, in any order and however they are written', () => {
    const e = environment({ name: 'Das große Lager', repositories: [{ id: A, fullName: 'acme/Warehouse', removed: false }], folder: 'services/stock' })
    for (const text of ['warehouse', 'STOCK acme', 'GROßE', 'lager stock', 'services/st']) expect([text, isFound(e, text)]).toEqual([text, true])
    for (const text of ['payments', 'warehouse payments']) expect([text, isFound(e, text)]).toEqual([text, false])
  })
})

describe('the rows of a build', () => {
  test('a good one: each with its time', () => {
    expect(shape(build(), details())).toEqual(['machine done 0:08', 'clone done 0:11', 'step done 1:52', 'check done 0:31', 'search done 0:06'])
  })

  test('while it runs: what is over, what runs, what waits', () => {
    const waits = [step({ state: 'waiting', ms: undefined }), step({ kind: 'check', state: 'waiting', ms: undefined })]
    expect(shape(build({ state: 'waiting' }), details({ steps: [], times: {}, machineMs: null }))).toEqual(['machine waiting', 'clone waiting', 'search waiting'])
    expect(shape(build({ state: 'starting' }), details({ steps: [], times: {}, machineMs: null }))).toEqual(['machine running', 'clone waiting', 'search waiting'])
    expect(shape(build({ state: 'building', phase: 'cloning' }), details({ steps: [], times: { cloning: 3_000 } }))).toEqual(['machine done 0:08', 'clone running 0:03', 'search waiting'])
    expect(shape(build({ state: 'building', phase: 'reading' }), details({ steps: [], times: { cloning: 11_000 } }))).toEqual(['machine done 0:08', 'clone done 0:11', 'read running', 'search waiting'])
    expect(shape(build({ state: 'building', phase: 'steps' }), details({ steps: [step({ state: 'running', ms: 4_000 }), waits[1]!], times: { cloning: 11_000, steps: 4_000 } })))
      .toEqual(['machine done 0:08', 'clone done 0:11', 'step running 0:04', 'check waiting', 'search waiting'])
    expect(shape(build({ state: 'building', phase: 'searching' }), details({ times: { cloning: 11_000, searching: 1_000 } })).at(-1)).toBe('search running 0:01')
    expect(shape(build({ state: 'copying' }), details()).slice(-2)).toEqual(['search done 0:06', 'copy running'])
  })

  test('a step that broke: what comes after it was not reached', () => {
    const broken = details({ failedStep: 0, steps: [step({ state: 'failed', exitCode: 1, ms: 9_000 }), step({ kind: 'check', state: 'skipped', ms: undefined })], times: { cloning: 11_000, steps: 9_000 } })
    expect(shape(build({ state: 'failed', failure: 'step_failed' }), broken)).toEqual(['machine done 0:08', 'clone done 0:11', 'step failed 0:09', 'check notReached', 'search notReached'])
    expect(buildRows(build({ state: 'failed', failure: 'step_failed' }), broken).find(row => row.state === 'failed')).toMatchObject({ exitCode: 1, step: 0 })
    expect(shape(build({ state: 'failed', failure: 'step_timeout' }), details({ steps: [step({ state: 'timeout' })] }))[2]).toStartWith('step failed')
    // The step that filled the disk is the one that is marked, not the search
    expect(shape(build({ state: 'failed', failure: 'disk_full' }), details({ steps: [step({ state: 'failed' })] })).filter(row => row.includes('failed'))).toEqual(['step failed 1:52'])
  })

  test('every failure marks exactly one row, wherever it comes', () => {
    const ways: Array<[string, EnvironmentBuildDetails]> = [
      ['nothing began', details({ steps: [], times: {}, machineMs: null })],
      ['it cloned', details({ steps: [], times: { cloning: 900 } })],
      ['it read', details({ steps: [step({ state: 'waiting', ms: undefined })], times: { cloning: 900, reading: 3 } })],
      ['a step broke', details({ steps: [step({ state: 'failed' })], times: { cloning: 900, reading: 3, steps: 100 } })],
      ['all steps ran', details({ times: { cloning: 900, reading: 3, steps: 100, check: 100, searching: 100 } })],
    ]
    for (const failure of ENVIRONMENT_BUILD_FAILURES) {
      expect(words[failureKey(failure)], failure).toBeTruthy()
      for (const [name, d] of ways) expect([failure, name, buildRows(build({ state: 'failed', failure }), d).filter(row => row.state === 'failed').length]).toEqual([failure, name, 1])
      for (const [, d] of ways) expect(buildRows(build({ state: 'failed', failure }), d).some(row => row.state === 'running' || row.state === 'waiting')).toBe(false)
    }
    expect(shape(build({ state: 'failed', failure: 'machine' }), details({ steps: [], times: {}, machineMs: null }))).toEqual(['machine failed', 'clone notReached', 'search notReached'])
    expect(shape(build({ state: 'failed', failure: 'description' }), details({ steps: [], times: { cloning: 11_000, reading: 2 } }))).toEqual(['machine done 0:08', 'clone done 0:11', 'read failed', 'search notReached'])
    expect(shape(build({ state: 'failed', failure: 'secret_on_disk' }), details()).at(-1)).toBe('search failed 0:06')
    expect(shape(build({ state: 'failed', failure: 'copy' }), details()).slice(-1)).toEqual(['copy failed'])
  })

  test('one that somebody stopped has nothing that failed or runs', () => {
    const states = buildRows(build({ state: 'stopped' }), details({ steps: [step({ state: 'running', ms: 4_000 }), step({ state: 'waiting', ms: undefined })], times: { cloning: 11_000 } })).map(row => row.state)
    expect(states).toEqual(['done', 'done', 'notReached', 'notReached', 'notReached'])
  })

  test('where a step runs is told when it is not the place of the first', () => {
    const rows = buildRows(build(), details({ steps: [step(), step({ folder: 'web' }), step({ repository: 'acme/warehouse' }), step({ repository: 'acme/warehouse', folder: 'api' })] })).filter(row => row.kind === 'step')
    expect(rows.map(row => row.place)).toEqual([undefined, 'web', 'warehouse', 'warehouse/api'])
    expect(firstLine('npm ci')).toBe('npm ci')
    expect(firstLine('\nset -e\nnpm ci\n')).toBe('set -e …')
  })
})

describe('what was understood', () => {
  const reading: EnvironmentReading = {
    name: null, files: [], problems: [], packages: ['libvips'], features: ['ghcr.io/devcontainers/features/go'], variables: ['NODE_ENV'], secrets: ['NPM_TOKEN'], ports: [{ port: 5173 }, { port: 8080, label: 'API' }],
    notes: [
      { file: 'a.json', field: 'hostRequirements', state: 'not_understood', code: 'unknown' }, { file: 'b.yaml', field: 'hostRequirements', state: 'not_understood', code: 'unknown' },
      { file: 'a.json', field: 'image', state: 'not_used', code: 'our_image' }, { file: 'a.json', field: 'image', state: 'not_used', code: 'our_image' }, { file: 'a.json', field: 'customizations', state: 'not_used', code: 'editor' },
      { file: 'a.json', field: 'postCreateCommand', state: 'used' },
    ],
  }
  test('each field once, with why it is not used', () => {
    expect(notesOf(reading)).toEqual({
      notUnderstood: ['hostRequirements'],
      notUsed: [{ field: 'image', file: 'a.json', code: 'our_image', detail: null }, { field: 'customizations', file: 'a.json', code: 'editor', detail: null }],
    })
    for (const code of [...NOTE_CODES, null, 'unknown', 'one of a newer machine']) expect(words[noteKey(code)]).toBeTruthy()
  })

  test('what the files give, by name and never with a value', () => {
    expect(givesOf(reading, 'en').map(one => `${words[`web.settings.environments.gives.${one.key}`]} ${one.text}`)).toEqual([
      'Packages: libvips and ghcr.io/devcontainers/features/go', 'Variables: NODE_ENV', 'Secrets it may use: NPM_TOKEN', 'Ports: 5173 and 8080 (API)',
    ])
    expect(givesOf({ ...reading, packages: [], features: [], variables: [], secrets: [], ports: [] }, 'en')).toEqual([])
  })
})

describe('the log', () => {
  const lines = [{ step: null, text: 'Cloned acme/shop-demo at 9f3ab21' }, { step: 0, text: 'added 1200 packages' }, { step: 0, text: 'done' }, { step: 1, text: '1 passed' }, { step: null, text: 'No secret in 12 files' }]
  test('all of it says which step prints; one step alone is only its lines', () => {
    expect(logText(lines, [{ label: 'npm ci' }, { label: 'npm test\n# more' }], null)).toBe('Cloned acme/shop-demo at 9f3ab21\n\n── npm ci\nadded 1200 packages\ndone\n\n── npm test …\n1 passed\n\nNo secret in 12 files')
    expect(logText(lines, [{ label: 'npm ci' }], 0)).toBe('added 1200 packages\ndone')
    expect(logText(lines, [], 7)).toBe('')
    expect(logText([], [], null)).toBe('')
  })
})

describe('versions', () => {
  test('the address names a version, or nothing that is one', () => {
    expect(['14', '1', '999999999'].map(versionIn)).toEqual([14, 1, 999_999_999])
    expect([null, '', '0', '-1', '1.5', '014', '1e3', 'x', '9999999999'].map(versionIn)).toEqual(Array(9).fill(null))
  })

  test('a version is compared with the good one before it, whatever the order of the list', () => {
    const list = [build({ number: 14 }), build({ number: 13, state: 'failed' }), build({ number: 11 }), build({ number: 12 })]
    expect([15, 14, 12, 11, 1].map(number => goodBefore(list, number))).toEqual([14, 12, 11, null, null])
  })

  const side = (number: number, bytes: number | null) => build({ number, bytes })
  const pack = (name: string, from: string[], to: string[], isDirect = false) => ({ name, ecosystem: 'npm' as const, from, to, isDirect })
  const comparison = (over: Partial<EnvironmentComparison> = {}): EnvironmentComparison => ({
    from: side(13, 2_236_857_830), to: side(14, 2_254_857_830), files: [], commits: [],
    packages: { changed: [pack('vite', ['6.0.1'], ['6.0.3'], true)], added: [], removed: [], counts: { changed: 1, added: 12, removed: 0 } }, ...over,
  })
  const say = (c: EnvironmentComparison) => comparisonParts(c, bytes => `${bytes / 1e6} MB`)
    .map(({ key, values }) => Object.entries(values ?? {}).reduce((text, [name, value]) => text.replace(`{{${name}}}`, String(value)), words[key] ?? words[`${key}_${values?.count === 1 ? 'one' : 'other'}`] ?? `missing ${key}`)).join(', ')

  test('the line of the target, and what it says of other changes', () => {
    expect(say(comparison())).toBe('vite 6.0.1 → 6.0.3, 12 packages more, +18 MB')
    // Only what the project itself asks for has its name; two versions beside each other are both said
    expect(say(comparison({ packages: { changed: [pack('esbuild', ['1'], ['2']), pack('react', ['18.3.1', '19.0.0'], ['19.0.0'], true)], added: [], removed: [], counts: { changed: 30, added: 0, removed: 1 } } })))
      .toBe('react 18.3.1, 19.0.0 → 19.0.0, 29 other packages changed, 1 package fewer, +18 MB')
    expect(say(comparison({ packages: { changed: [], added: [], removed: [], counts: { changed: 1, added: 1, removed: 0 } }, to: side(14, 2_236_000_000) }))).toBe('1 package changed, 1 package more, -0.85783 MB'.replace('-', words['web.settings.environments.compare.smaller']!.replace('{{size}}', '')))
    // Nothing is known of an old build: only what is known is said
    expect(say(comparison({ packages: null, to: side(14, null) }))).toBe('')
    expect(say(comparison({ packages: { changed: [], added: [], removed: [], counts: { changed: 0, added: 0, removed: 0 } }, files: [{ repository: 'a/b', path: 'x', from: null, to: '' }], to: side(14, 2_236_857_830) })))
      .toBe(`${words['web.settings.environments.compare.descriptionChanged']}, ${words['web.settings.environments.compare.samePackages']}`)
  })

  test('one that came or went has one side', () => {
    expect([versionsText({ from: ['1'], to: ['2', '3'] }), versionsText({ from: [], to: ['2'] }), versionsText({ from: ['1'], to: [] })]).toEqual(['1 → 2, 3', '2', '1'])
  })
})

describe('refusals and the form', () => {
  const refused = (status: number, code: PlatformErrorCode, detail?: unknown) => new PlatformApiError({ status, code, message: 'English for a log', details: detail, routeId: 'environments.create' })
  test('each reason of the platform has its words', () => {
    for (const reason of ['not_supported', 'repository_removed', 'exists', 'too_many', 'already_building', 'not_building', 'described_by_repository']) {
      const { key } = environmentProblem(refused(409, 'conflict', { reason, max: 100 }))
      expect([reason, Boolean(words[key] ?? words[`${key}_other`])]).toEqual([reason, true])
    }
    expect(environmentProblem(refused(409, 'conflict', { reason: 'exists', environmentId: B })).there).toBe(B)
    expect(environmentProblem(refused(409, 'conflict', { reason: 'too_many', max: 100 })).values).toEqual({ count: 100 })
    // The refusals of a pin and of a comparison name the version
    for (const reason of ['not_good', 'copy_gone', 'no_build', 'still_building']) {
      const { key, values } = environmentProblem(refused(409, 'conflict', { reason, number: 7 }))
      expect([reason, values, words[key]?.includes('{{number}}')]).toEqual([reason, { number: 7 }, true])
    }
    expect(environmentProblem(refused(409, 'version_conflict', { version: 3 })).key).toBe('web.settings.environments.problem.changedMeanwhile')
    expect(environmentProblem(refused(403, 'forbidden')).key).toBe('web.settings.notAllowed')
    expect(environmentProblem(refused(404, 'not_found')).gone).toBe(true)
    expect(environmentProblem(refused(403, 'feature_disabled', { flag: 'cloud.environments' })).key).toBe('web.flags.disabled')
  })

  test('the mistakes of a description come line by line', () => {
    expect(environmentProblem(refused(400, 'validation_failed', [{ path: 'body.description', message: 'line 3: steps: must be a list' }, { path: 'body.description', message: 'repositories: name at least one' }])))
      .toEqual({ key: 'web.settings.environments.problem.description', lines: ['line 3: steps: must be a list', 'repositories: name at least one'] })
    expect(environmentProblem(refused(400, 'validation_failed', [{ path: 'body.name', message: 'x' }])).lines).toBeUndefined()
  })

  test('a folder that leaves the repository is told before it is sent', () => {
    for (const good of ['', '  ', 'apps/shop', '/apps/shop/', './apps/shop']) expect([good, folderFault(good)]).toEqual([good, null])
    for (const bad of ['..', 'apps/../..', 'apps//shop', 'a\\b', 'apps/./shop', 'a\nb']) expect([bad, folderFault(bad) !== null]).toEqual([bad, true])
  })
})
