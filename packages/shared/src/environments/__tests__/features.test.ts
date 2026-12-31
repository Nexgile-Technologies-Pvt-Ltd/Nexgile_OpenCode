import { describe, expect, test } from 'bun:test'
import { featureName, hasFeature, isDockerFeature, orderFeatures, readFetchedFeature, sameFeature, type FetchedFeature } from '../features.ts'

const OFFICIAL = 'ghcr.io/devcontainers/features'
const read = (id: string, data: Record<string, unknown>, options = {}, digest = id) => readFetchedFeature({ id, options }, { id: 'x', ...data }, { digest, folder: '/data/x', path: '/workspaces/shop' })
const one = (id: string, data: Record<string, unknown> = {}, options = {}, digest = id): FetchedFeature => {
  const f = read(id, data, options, digest)
  if (typeof f === 'string') throw new Error(f)
  return f
}
const names = (r: FetchedFeature[] | string) => (typeof r === 'string' ? r : r.map((f) => f.id))

describe('what a feature says', () => {
  test('its options with their usual values, by the names of the format', () => {
    const f = one(`${OFFICIAL}/go:1`, { options: { version: { type: 'string', default: 'latest' }, 'optimize-for': { type: 'string', default: 'size' }, '2fa': { type: 'boolean', default: false }, noDefault: { type: 'string' } } }, { version: '1.24', optimizeAll: true })
    expect(f.options).toEqual({ VERSION: '1.24', OPTIMIZE_FOR: 'size', _FA: 'false', OPTIMIZEALL: 'true' })
  })

  test('its variables, its folders for PATH, and its commands; what needs another container is noted', () => {
    const f = one(`${OFFICIAL}/go:1`, {
      containerEnv: { GOPATH: '/go', TOOLS: '${GOPATH}/tools', DEEP: '$TOOLS/deep', ROUND: '${ROUND}/x', PATH: '/usr/local/go/bin:${GOPATH}/bin:${PATH}' },
      postCreateCommand: { hooks: 'install-hooks' }, onCreateCommand: ['first', 'a b'], privileged: false, mounts: [{ source: 'x' }], entrypoint: '/start.sh', customizations: { vscode: {} }, documentationURL: 'https://acme.test',
    })
    const { variables, pathBefore, pathAfter } = f.read.description
    expect({ variables, pathBefore, pathAfter }).toEqual({ variables: { GOPATH: '/go', TOOLS: '/go/tools', DEEP: '/go/tools/deep', ROUND: '/x/x' }, pathBefore: ['/usr/local/go/bin', '/go/bin'], pathAfter: [] })
    expect(f.read.description.steps.map((s) => s.command)).toEqual([{ argv: ['first', 'a b'] }, { together: [{ name: 'hooks', command: { line: 'install-hooks' } }] }])
    expect(f.read.notes).toEqual([
      { file: '', field: `features.${OFFICIAL}/go:1.mounts`, state: 'not_used', code: 'our_image' },
      { file: '', field: `features.${OFFICIAL}/go:1.entrypoint`, state: 'not_used', code: 'each_start' },
    ])
  })

  test('what cannot be used is a sentence', () => {
    expect(readFetchedFeature({ id: 'a.test/x', options: {} }, [], { digest: 'd', folder: '', path: '' })).toBe('The feature a.test/x does not say what it is.')
    expect(read('a.test/x', { dependsOn: { 'node; id': {} } })).toBe('The feature a.test/x needs "node; id", which is not the address of a feature.')
    expect(read('a.test/x', { dependsOn: { './beside': {} } })).toContain('which is not the address of a feature')
    expect(read('a.test/x', { containerEnv: { 'A B': '1' } })).toStartWith('The feature a.test/x: ')
  })

  test('two are one when their files and their settings are the same', () => {
    const o = { options: { version: { default: 'latest' } } }
    expect(sameFeature(one('a.test/x:1', o, {}, 'd1'), one('a.test/x', o, { version: 'latest' }, 'd1'))).toBe(true)
    expect(sameFeature(one('a.test/x:1', o, {}, 'd1'), one('a.test/x:1', o, { version: '2' }, 'd1'))).toBe(false)
    expect(sameFeature(one('a.test/x:1', o, {}, 'd1'), one('a.test/x:1', o, {}, 'd2'))).toBe(false)
  })

  test('names have no version', () => {
    for (const id of ['ghcr.io/A/b', 'ghcr.io/a/b:1', `ghcr.io/a/b:1.2@sha256:${'0'.repeat(64)}`, `ghcr.io/a/b@sha256:${'0'.repeat(64)}`]) expect(featureName(id)).toBe('ghcr.io/a/b')
    expect(featureName('localhost:5000/a')).toBe('localhost:5000/a')
  })
})

describe('the order of the format', () => {
  const rust = one(`${OFFICIAL}/rust:1`, { installsAfter: [`${OFFICIAL}/common-utils`] })
  const utils = one(`${OFFICIAL}/common-utils:2`)
  const cargo = one('a.test/cargo-audit:1', { dependsOn: { [`${OFFICIAL}/rust:1`]: {} } })

  test('what is needed first, then what is wished, then by name', () => {
    expect(names(orderFeatures([cargo, rust, utils]))).toEqual([utils.id, rust.id, cargo.id])
    // a wish about one that is not here waits for nothing
    expect(names(orderFeatures([cargo, rust]))).toEqual([rust.id, cargo.id])
    expect(names(orderFeatures([one('a.test/c'), one('a.test/a'), one('a.test/b')]))).toEqual(['a.test/a', 'a.test/b', 'a.test/c'])
  })

  test('the order of the repository counts where nothing else says otherwise', () => {
    const all = ['a', 'b', 'c', 'd'].map((n) => one(`a.test/${n}:1`))
    expect(names(orderFeatures(all, ['a.test/d', 'a.test/b']))).toEqual(['a.test/d:1', 'a.test/b:1', 'a.test/a:1', 'a.test/c:1'])
    // It does not come before what it needs
    expect(names(orderFeatures([cargo, rust], ['a.test/cargo-audit']))).toEqual([rust.id, cargo.id])
  })

  test('a feature that was called otherwise before', () => {
    const f = one('a.test/new-name:1', { legacyIds: ['old-name'] })
    expect(names(orderFeatures([one('a.test/a', { installsAfter: ['a.test/old-name'] }), f]))).toEqual(['a.test/new-name:1', 'a.test/a'])
  })

  test('two that wait for each other are named', () => {
    const a = one('a.test/a', { dependsOn: { 'a.test/b': {} } })
    const b = one('a.test/b', { dependsOn: { 'a.test/a': {} } })
    expect(orderFeatures([a, b, utils])).toBe('The features a.test/a, a.test/b wait for each other.')
    expect(names(orderFeatures([one('a.test/a', { dependsOn: { 'a.test/a': {} } })]))).toEqual(['a.test/a'])
  })
})

test('what the workspace has already', () => {
  const f = (id: string, options = {}, more = {}) => ({ id, options, ...more })
  expect(hasFeature(f(`${OFFICIAL}/common-utils:2`), false)).toBe(true)
  expect(hasFeature(f(`${OFFICIAL}/node:1`, { version: '18' }), true)).toBe(false)
  for (const name of ['docker-in-docker:2', 'docker-outside-of-docker:1', 'docker-from-docker']) {
    expect(isDockerFeature(`${OFFICIAL}/${name}`)).toBe(true)
    expect([hasFeature(f(`${OFFICIAL}/${name}`), true), hasFeature(f(`${OFFICIAL}/${name}`), false)]).toEqual([true, false])
  }
  expect(isDockerFeature('ghcr.io/somebody/features/docker-in-docker')).toBe(false)
  expect(hasFeature(f('./node', {}, { folder: '.devcontainer/node' }), true)).toBe(false)
})
