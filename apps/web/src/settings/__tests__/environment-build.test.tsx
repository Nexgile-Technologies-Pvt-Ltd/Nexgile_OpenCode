/**
 * MCH-3: one version of an environment as the page shows it (`EnvironmentBuild.tsx`), next to the target: the steps with their times, the files as
 * the build read them, what was not understood, and what stands there while it runs and after it failed. Pressing is in `apps/web/e2e/environments.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { EnvironmentBuildDetails, EnvironmentBuildView, EnvironmentReading, EnvironmentView } from '@nexgile/platform-client'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { BuildDetails } from '../pages/EnvironmentBuild'
import { build, details, environment } from './environments-fixtures'

const YAML = 'from: .devcontainer\nsteps: [npm ci]\ncheck: npm test -- --run smoke\nsecrets: [NPM_TOKEN]\n'
const reading = (over: Partial<EnvironmentReading> = {}): EnvironmentReading => ({
  name: null,
  files: [{ repository: 'acme/shop-demo', path: '.nexgile/environment.yaml', text: YAML }, { repository: 'acme/shop-demo', path: '.devcontainer/devcontainer.json', text: '{ "hostRequirements": { "cpus": 4 } }' }],
  notes: [{ file: '.devcontainer/devcontainer.json', field: 'hostRequirements', state: 'not_understood', code: 'unknown' }, { file: '.devcontainer/devcontainer.json', field: 'image', state: 'not_used', code: 'our_image' }],
  problems: [], packages: [], features: [], variables: ['NODE_ENV'], secrets: ['NPM_TOKEN'], ports: [], ...over,
})
const view = (d: Partial<EnvironmentBuildDetails> = {}, b: Partial<EnvironmentBuildView> = {}, e: Partial<EnvironmentView> = {}) =>
  render(createElement(BuildDetails, { orgId: 'org', environment: environment(e), build: build(b), details: details({ reading: reading(), ...d }) }))
const said = (markup: string) => textOf(markup).replace(/\s+/g, ' ')

describe('a good version', () => {
  test('its steps with their times, as the target shows them', () => {
    const text = said(view())
    for (const row of ['Take our image . Done 0:08', 'Clone at 9f3ab21 . Done 0:11', 'npm ci . Done 1:52', 'Check: npm test -- --run smoke . Done 0:31', 'Look for secrets on the disk . Done 0:06']) expect(text).toContain(row)
    expect(text).toContain('Show the log')
    expect(view()).not.toContain('data-build-log=')
  })

  test('the file as it stands in the repository, the other one that was read, and what was not understood', () => {
    const markup = view()
    expect(said(markup)).toContain('# .nexgile/environment.yaml from: .devcontainer steps: [npm ci]')
    expect(said(markup)).toContain('Also read: .devcontainer/devcontainer.json')
    expect(said(markup)).toContain('Not understood: “hostRequirements”')
    expect(said(markup)).toContain('1 field is not used image : every workspace starts from our own image')
    expect(said(markup)).toContain('Variables: NODE_ENV')
    expect(said(markup)).toContain('Secrets it may use: NPM_TOKEN')
    expect(markup).not.toContain('data-build-problems')
  })

  test('a repository without a file says so, and has no empty box', () => {
    const markup = view({ steps: [], reading: reading({ files: [], notes: [], variables: [], secrets: [] }) })
    expect(said(markup)).toContain('The repository has no .nexgile/environment.yaml and no devcontainer.json, so the build only cloned it.')
    expect(markup).not.toContain('<pre')
  })

  test('several repositories: the text of this page stands first, and each file says whose it is', () => {
    const repositories = [{ id: 'a', fullName: 'acme/shop-demo', removed: false }, { id: 'b', fullName: 'acme/warehouse', removed: false }]
    const commits = repositories.map(r => ({ repositoryId: r.id, branch: 'main', commit: '9f3ab21c' }))
    const text = said(view({}, { commits }, { repositories, describedBy: 'organisation', description: 'repositories: [acme/shop-demo, acme/warehouse]' }))
    expect(text).toContain('# The description on this page repositories: [acme/shop-demo, acme/warehouse]')
    expect(text).toContain('Also read: acme/shop-demo: .nexgile/environment.yaml , acme/shop-demo: .devcontainer/devcontainer.json')
    expect(text).toContain('Clone 2 repositories')
  })

  test('what stands in a file is text and never markup', () => {
    const markup = view({ reading: reading({ files: [{ repository: 'acme/shop-demo', path: 'x', text: '<img src=x onerror=alert(1)>' }] }), steps: [{ ...details().steps[0]!, label: '<b>npm</b>' }] })
    expect(markup).not.toContain('<img')
    expect(markup).not.toContain('<b>npm')
  })
})

describe('one that runs, and one that broke', () => {
  test('while it runs it says which step, and that the files come', () => {
    const markup = view({ reading: null, steps: [], times: { cloning: 2_000 } }, { state: 'building', phase: 'cloning', commits: [] })
    expect(said(markup)).toContain('Clone . Running now 0:02')
    expect(said(markup)).toContain('The files that describe it are read after the clone.')
    expect(markup).toContain('animate-spin')
  })

  test('a step that broke: its exit code, and its log is open with only its lines', () => {
    const steps = [{ ...details().steps[0]!, state: 'failed' as const, exitCode: 1 }, { ...details().steps[1]!, state: 'skipped' as const, ms: undefined, exitCode: undefined }]
    const markup = view({ steps, failedStep: 0 }, { state: 'failed', failure: 'step_failed', usable: false })
    expect(said(markup)).toContain('npm ci exit code 1 . Failed 1:52')
    expect(said(markup)).toContain('npm test -- --run smoke . Not reached')
    expect(markup).toContain('data-build-log="reading"')
    expect(markup).toContain('<option value="0" selected="">npm ci</option>')
  })

  test('mistakes of the description, each with its line', () => {
    const markup = view({ steps: [], times: { cloning: 900, reading: 3 }, reading: reading({ problems: [{ file: '.nexgile/environment.yaml', field: 'steps', line: 3, message: 'must be a list' }] }) }, { state: 'failed', failure: 'description' })
    expect(said(markup)).toContain('.nexgile/environment.yaml, line 3 · steps: must be a list')
    expect(said(markup)).toContain('Read the description . Failed')
  })

  test('one that ended before anything was read says so', () => {
    expect(said(view({ reading: null, steps: [], times: {}, machineMs: null }, { state: 'failed', failure: 'machine', commits: [] }))).toContain('The build ended before the files that describe it were read.')
  })
})
