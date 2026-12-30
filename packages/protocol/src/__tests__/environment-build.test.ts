import { describe, expect, test } from 'bun:test'
import { ENVIRONMENT_BUILD_LIMITS, checkEnvironmentBuildRequest, checkEnvironmentBuildStatusRequest } from '../environment-build.ts'

const ID = '0197a000-0000-7000-8000-000000000001'
const REPO = { id: '0197a000-0000-7000-8000-0000000000aa', fullName: 'acme-dev/shop' }
const good = { buildId: ID, number: 1, folder: '', repositories: [REPO] }

describe('what a build of an environment is asked (MCH-3)', () => {
  test('takes a request and leaves out what it does not know', () => {
    expect(checkEnvironmentBuildRequest({ ...good, buildId: ID.toUpperCase(), extra: 1, repositories: [{ ...REPO, token: 'x' }] })).toEqual(good)
    expect(checkEnvironmentBuildRequest({ ...good, folder: 'services/web', description: 'steps: []' })).toEqual({ ...good, folder: 'services/web', description: 'steps: []' })
  })

  const many = Array.from({ length: ENVIRONMENT_BUILD_LIMITS.repositories + 1 }, (_, i) => ({ id: `0197a000-0000-7000-8000-0000000001${10 + i}`, fullName: `acme-dev/r${i}` }))
  for (const [what, raw] of Object.entries<unknown>({
    'nothing': undefined,
    'a list': [good],
    'no id': { ...good, buildId: 'latest' },
    'a number of 0': { ...good, number: 0 },
    'a broken number': { ...good, number: 1.5 },
    'an absolute folder': { ...good, folder: '/etc' },
    'a folder outside': { ...good, folder: 'a/../../b' },
    'a folder with a dot': { ...good, folder: './a' },
    'a folder with an end': { ...good, folder: 'a/' },
    'a Windows folder': { ...good, folder: 'a\\b' },
    'a folder that is no text': { ...good, folder: null },
    'no repositories': { ...good, repositories: [] },
    'too many repositories': { ...good, repositories: many },
    'one repository twice': { ...good, repositories: [REPO, REPO] },
    'a repository without a name': { ...good, repositories: [{ id: REPO.id }] },
    'a repository without an id': { ...good, repositories: [{ id: 'shop', fullName: 'acme-dev/shop' }] },
    'a description that is too long': { ...good, description: 'x'.repeat(ENVIRONMENT_BUILD_LIMITS.descriptionBytes + 1) },
    'a description that is no text': { ...good, description: {} },
  })) {
    test(`refuses ${what}`, () => { expect(() => checkEnvironmentBuildRequest(raw)).toThrow(TypeError) })
  }

  test('asks for the lines after a number', () => {
    expect(checkEnvironmentBuildStatusRequest({ buildId: ID })).toEqual({ buildId: ID, after: 0 })
    expect(checkEnvironmentBuildStatusRequest({ buildId: ID, after: 12 })).toEqual({ buildId: ID, after: 12 })
    for (const raw of [null, {}, { buildId: ID, after: -1 }, { buildId: ID, after: '3' }, { buildId: ID, after: 0.5 }]) expect(() => checkEnvironmentBuildStatusRequest(raw)).toThrow(TypeError)
  })
})
