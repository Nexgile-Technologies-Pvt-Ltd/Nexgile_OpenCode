/**
 * SPC-18 step 4: who plays the Phase 4 journey and which model it uses, on the local stack and on (local) staging.
 */
import { describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { PHASE4_LOCAL_PEOPLE, PHASE4_MODEL_ID, Phase4ConfigError, onStaging, phase4People, phase4StagingModel, prBodyLinksItem, uniqueMentionPrefix } from '../../specs/support/phase4-staging.ts'
import { envLine, localStagingPeople, LocalStagingUsageError, parseLocalStagingArgs, webOriginCookies } from '../../specs/support/local-staging.ts'
import type { StoredCookie } from '../staging-state.ts'

const STATES = '/tmp/phase4-states'
const people = { asha: 'specs-asha@specs.test', ben: 'specs-ben@specs.test', chen: 'specs-chen@specs.test', vik: 'specs-vik@specs.test' }
const staging = (value: unknown, extra: Record<string, string> = {}) => ({ E2E_STORAGE_STATE_DIR: STATES, E2E_PHASE4_PEOPLE: typeof value === 'string' ? value : JSON.stringify(value), ...extra })

describe('phase4People', () => {
  test('the local stack: the seeded people, admin@acme.test the outsider', () => {
    expect(onStaging({})).toBe(false)
    expect(phase4People({})).toEqual(PHASE4_LOCAL_PEOPLE)
    expect(phase4People({ E2E_PHASE4_PEOPLE: JSON.stringify(people) }).asha).toBe('owner@acme.test')
  })

  test('staging: the four emails of E2E_PHASE4_PEOPLE, the outsider optional', () => {
    expect(onStaging(staging(people))).toBe(true)
    expect(phase4People(staging(people))).toEqual({ ...people, outsider: null })
    expect(phase4People(staging({ ...people, outsider: 'specs-outsider@specs.test' })).outsider).toBe('specs-outsider@specs.test')
  })

  test('staging without E2E_PHASE4_PEOPLE, or with a value that is not an object, fails naming the variable', () => {
    expect(() => phase4People({ E2E_STORAGE_STATE_DIR: STATES })).toThrow(/^E2E_PHASE4_PEOPLE is not set/)
    expect(() => phase4People(staging('{nope'))).toThrow('E2E_PHASE4_PEOPLE is not JSON')
    expect(() => phase4People(staging([people.asha]))).toThrow('E2E_PHASE4_PEOPLE is not a JSON object')
    expect(() => phase4People(staging('null'))).toThrow(Phase4ConfigError)
  })

  test('a missing person, an unknown key or a value that is not an email is refused without echoing the value', () => {
    const { vik: _vik, ...three } = people
    expect(() => phase4People(staging(three))).toThrow('E2E_PHASE4_PEOPLE.vik is not an email address')
    expect(() => phase4People(staging({ ...people, password: 'hunter2' }))).toThrow('E2E_PHASE4_PEOPLE has keys the journey does not know: "password"')
    expect(() => phase4People(staging({ ...people, ben: 'not-an-email' }))).toThrow('E2E_PHASE4_PEOPLE.ben is not an email address')
    expect(() => phase4People(staging({ ...people, chen: 42 }))).toThrow('E2E_PHASE4_PEOPLE.chen is not an email address')
    try {
      phase4People(staging({ ...people, ben: 'secret value with spaces' }))
    } catch (error) {
      expect((error as Error).message).not.toContain('secret value')
    }
  })

  test('an email whose local part could leave the storage state folder is refused', () => {
    expect(() => phase4People(staging({ ...people, asha: '..@specs.test' }))).toThrow('E2E_PHASE4_PEOPLE.asha cannot name a storage state file')
    expect(() => phase4People(staging({ ...people, asha: '../x@specs.test' }))).toThrow(/E2E_PHASE4_PEOPLE.asha/)
  })

  test('one person twice, or two emails sharing the file name, is refused', () => {
    expect(() => phase4People(staging({ ...people, ben: people.asha }))).toThrow('E2E_PHASE4_PEOPLE names one person twice')
    expect(() => phase4People(staging({ ...people, ben: 'SPECS-ASHA@specs.test' }))).toThrow('E2E_PHASE4_PEOPLE names one person twice')
    expect(() => phase4People(staging({ ...people, outsider: 'specs-asha@other.test' }))).toThrow(/same part before @/)
  })
})

describe('phase4StagingModel', () => {
  test('OPS-08\'s fake model at E2E_PHASE4_MODEL_URL, fake-phase4 unless E2E_PHASE4_MODEL_ID says otherwise', () => {
    expect(phase4StagingModel({ E2E_PHASE4_MODEL_URL: 'http://fake-llm.internal:8080/v1/' })).toEqual({ baseUrl: 'http://fake-llm.internal:8080/v1', model: PHASE4_MODEL_ID })
    expect(phase4StagingModel({ E2E_PHASE4_MODEL_URL: 'http://host.docker.internal:4120/v1', E2E_PHASE4_MODEL_ID: 'scripted-0a1b2c3d' }).model).toBe('scripted-0a1b2c3d')
  })

  test('a missing or unsafe URL, or a model id that is not one, is refused', () => {
    expect(() => phase4StagingModel({})).toThrow(/^E2E_PHASE4_MODEL_URL is not set/)
    expect(() => phase4StagingModel({ E2E_PHASE4_MODEL_URL: 'not a url' })).toThrow('E2E_PHASE4_MODEL_URL is not a URL')
    expect(() => phase4StagingModel({ E2E_PHASE4_MODEL_URL: 'file:///etc/passwd' })).toThrow('E2E_PHASE4_MODEL_URL must be http or https')
    expect(() => phase4StagingModel({ E2E_PHASE4_MODEL_URL: 'https://user:key@model.example/v1' })).toThrow('must not hold credentials')
    expect(() => phase4StagingModel({ E2E_PHASE4_MODEL_URL: 'http://m/v1', E2E_PHASE4_MODEL_ID: 'a b' })).toThrow('E2E_PHASE4_MODEL_ID is not a model id')
  })
})

describe('prBodyLinksItem', () => {
  test('locally the body links the item; on staging the fake model\'s body names the key', () => {
    expect(prBodyLinksItem('Counts failed sign-ins.\n\nWork item: [NEX-1](http://localhost:5180/o/e2e/specs/NEX/items/NEX-1)', 'NEX-1', false)).toBe(true)
    expect(prBodyLinksItem('Counts failed sign-ins for work item NEX-1.', 'NEX-1', false)).toBe(false)
    expect(prBodyLinksItem('Counts failed sign-ins for work item NEX-1.', 'NEX-1', true)).toBe(true)
    expect(prBodyLinksItem('Counts failed sign-ins for work item NEX-12.', 'NEX-1', true)).toBe(false)
    expect(prBodyLinksItem('', 'NEX-1', true)).toBe(false)
  })
})

describe('local staging', () => {
  test('arguments: --out is required and made absolute; --domain is a domain name', () => {
    expect(parseLocalStagingArgs(['--out', '/tmp/p4'])).toEqual({ out: '/tmp/p4', domain: 'specs.test' })
    expect(parseLocalStagingArgs(['--out', 'rel', '--domain', 'example.test']).out).toBe(resolve('rel'))
    expect(() => parseLocalStagingArgs([])).toThrow(LocalStagingUsageError)
    expect(() => parseLocalStagingArgs(['--out'])).toThrow('--out needs a value')
    expect(() => parseLocalStagingArgs(['--out', '/x', '--domain', 'no spaces.test'])).toThrow(/is not a domain name/)
    expect(() => parseLocalStagingArgs(['--port', '1'])).toThrow('unknown option --port')
  })

  test('the staging entries\' names, so storage state files and E2E_PHASE4_PEOPLE agree', () => {
    const local = localStagingPeople('specs.test')
    expect(local).toEqual({ ...people, outsider: 'specs-outsider@specs.test' })
    expect(phase4People(staging(local))).toEqual(local)
  })

  test('the env file quotes values for a shell', () => {
    expect(envLine('E2E_PHASE4_PEOPLE', '{"asha":"a@b.test"}')).toBe(`E2E_PHASE4_PEOPLE='{"asha":"a@b.test"}'`)
    expect(envLine('X', "it's")).toBe(`X='it'\\''s'`)
  })

  test('only the web origin\'s cookies are kept', () => {
    const cookie = (domain: string): StoredCookie => ({ name: 'n', value: 'v', domain, path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' })
    expect(webOriginCookies([cookie('localhost'), cookie('.localhost'), cookie('127.0.0.1')], 'http://localhost:5180').map(c => c.domain)).toEqual(['localhost', '.localhost'])
  })
})

describe('uniqueMentionPrefix', () => {
  test('seeded names: three letters; staging names: up to the letter that tells them apart', () => {
    expect(uniqueMentionPrefix('Eddie Editor', ['Olivia Owner', 'Mia Member'])).toBe('Edd')
    expect(uniqueMentionPrefix('specs-ben', ['specs-asha', 'specs-chen', 'specs-vik'])).toBe('specs-b')
    expect(uniqueMentionPrefix('Ben', ['Benjamin'])).toBe('Ben')
  })

  test('a word of another name counts, as the mention list matches it; a name another one starts with is typed whole', () => {
    expect(uniqueMentionPrefix('Ortiz Ben', ['Ben Ortiz'])).toBe('Ortiz B')
    expect(uniqueMentionPrefix('Ben', ['Ben Ortiz'])).toBe('Ben')
    expect(uniqueMentionPrefix('Ann Lee', ['ann lee'])).toBe('Ann Lee')
  })
})
