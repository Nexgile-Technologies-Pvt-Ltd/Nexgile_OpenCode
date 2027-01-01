/** MCH-13: the subject of a token is a promise. A policy that a customer wrote stays right, so the examples here never change; a new rule gets new examples. */
import { describe, expect, test } from 'bun:test'
import { audienceOf, CLOUD_SIGN_IN_LIMITS, CloudSettings, CreateCloudSignInBody, identitySubject, isFilledIn, OUTSIDE_PREFIX, type SubjectOf, subjectPart, usualAudience } from '../src/index.ts'

const of = (more: Partial<SubjectOf> & { repo?: string; branch?: string } = {}) => {
  const { repo = 'acme/shop-demo', branch = 'main', ...rest } = more
  return identitySubject({ organization: 'acme-dev', repository: { name: repo, branch }, workspaceId: '01a2273d-97a2-7000-9e62-918f72541c92', isOutside: false, ...rest })
}

describe('the subject', () => {
  test('is written down, and these never change', async () => {
    expect(await of()).toBe('org:acme-dev:repo:acme/shop-demo:branch:main')
    expect(await of({ isOutside: true })).toBe('outside:org:acme-dev:repo:acme/shop-demo:branch:main')
    expect(await of({ branch: 'release/2026.12' })).toBe('org:acme-dev:repo:acme/shop-demo:branch:release/2026.12')
    expect(await of({ repo: 'gitlab.com/acme/group/shop' })).toBe('org:acme-dev:repo:gitlab.com/acme/group/shop:branch:main')
    expect(await of({ repository: null })).toBe('org:acme-dev:workspace:01a2273d-97a2-7000-9e62-918f72541c92')
    expect(await of({ repository: null, workspaceId: null })).toBe('org:acme-dev:workspace:none')
    expect(await of({ branch: 'fix/größe:a*b?$~%' })).toBe('org:acme-dev:repo:acme/shop-demo:branch:fix/gr%C3%B6%C3%9Fe%3Aa%2Ab%3F%24%7E%25')
    // the branch is cut first, and only then the repository
    expect(await of({ branch: 'a'.repeat(100) })).toBe(`org:acme-dev:repo:acme/shop-demo:branch:${'a'.repeat(58)}~2816597888e4a0d3a36b`)
    expect(await of({ repo: `acme/${'long-name-'.repeat(12)}`, branch: 'b'.repeat(100) })).toBe('org:acme-dev:repo:acme/long-name-long-name-long-name-long-na~91d2972b49d7613af2ae:branch:bbbbbbbbb~d6cbb053abf2933889a0')
  })

  test('is never too long, has only signs that every cloud takes, and says who is outside at its beginning', async () => {
    const names = ['x', 'x'.repeat(40), 'ü'.repeat(60), '🦊'.repeat(40), 'a/b'.repeat(80), 'مرحبا/shop', '<b>*?${aws:x}', ' ', ':branch:main']
    const all = new Set<string>()
    let n = 0
    for (const organization of ['abc', 'o'.repeat(40)]) for (const repo of names) for (const branch of names) for (const isOutside of [false, true]) {
      const subject = await of({ organization, repo, branch, isOutside })
      n++
      all.add(subject)
      expect(subject.length).toBeLessThanOrEqual(CLOUD_SIGN_IN_LIMITS.subject)
      expect(subject).toMatch(/^(?:outside:)?org:[a-z-]+:repo:[A-Za-z0-9._/@%~-]+:branch:[A-Za-z0-9._/@%~-]+$/)
      expect(subject.startsWith(OUTSIDE_PREFIX)).toBe(isOutside)
      expect(await of({ organization, repo, branch, isOutside })).toBe(subject)
    }
    // two that differ never look the same
    expect(all.size).toBe(n)
  })

  test('a name cannot pretend to be another repository or branch', async () => {
    expect(await of({ repo: 'acme/shop:branch:main', branch: 'x' })).toBe('org:acme-dev:repo:acme/shop%3Abranch%3Amain:branch:x')
    expect(await of({ branch: 'main~2816597888e4a0d3a36b' })).toBe('org:acme-dev:repo:acme/shop-demo:branch:main%7E2816597888e4a0d3a36b')
    // the same letters written in two ways are one name
    expect(subjectPart('gro\u0308ße')).toBe(subjectPart('größe'))
  })
})

describe('the names that a cloud gave', () => {
  const role = 'arn:aws:iam::123456789012:role/nexgile-readonly'
  const provider = 'projects/123456789012/locations/global/workloadIdentityPools/nexgile/providers/nexgile'
  test('are what the cloud calls them, or empty', () => {
    expect(CloudSettings.parse({ cloud: 'aws' })).toEqual({ cloud: 'aws', role: '', region: '' })
    expect(CloudSettings.parse({ cloud: 'vault' })).toEqual({ cloud: 'vault', address: '', role: '', mount: 'jwt', namespace: '' })
    for (const good of [{ cloud: 'aws', role, region: 'eu-central-1' }, { cloud: 'aws', role: 'arn:aws-us-gov:iam::123456789012:role/path/x', region: 'us-gov-west-1' }, { cloud: 'google', provider, account: 'reader@shop-demo.iam.gserviceaccount.com', project: 'shop-demo' }, { cloud: 'azure', tenant: 'acme.example', client: '01A2273d-97a2-4000-9e62-918f72541c92' }, { cloud: 'vault', address: 'https://vault.acme.test:8200/base', role: 'nexgile', mount: 'auth/jwt', namespace: 'admin/team/' }, { cloud: 'other' }])
      expect(CloudSettings.safeParse(good).success).toBe(true)
    for (const bad of [{ cloud: 'aws', role: 'nexgile-readonly' }, { cloud: 'aws', role: `${role}\n` }, { cloud: 'aws', role: `${role} x` }, { cloud: 'aws', region: 'evil.test/' }, { cloud: 'aws', key: 'AKIA' }, { cloud: 'google', provider: `//iam.googleapis.com/${provider}` }, { cloud: 'google', account: 'a@evil.test' }, { cloud: 'azure', tenant: '../x' }, { cloud: 'azure', client: 'x' }, { cloud: 'vault', address: 'file:///etc/passwd' }, { cloud: 'vault', address: 'https://a@vault.test' }, { cloud: 'vault', mount: '../sys' }, { cloud: 'moon' }, {}])
      expect([bad, CloudSettings.safeParse(bad).success]).toEqual([bad, false])
  })
  test('say the audience, and whether the tools of the cloud can begin', () => {
    const settings = (value: unknown) => CloudSettings.parse(value)
    expect(usualAudience(settings({ cloud: 'aws' }))).toBe('sts.amazonaws.com')
    expect(usualAudience(settings({ cloud: 'azure' }))).toBe('api://AzureADTokenExchange')
    expect(usualAudience(settings({ cloud: 'google' }))).toBeNull()
    expect(usualAudience(settings({ cloud: 'google', provider }))).toBe(`https://iam.googleapis.com/${provider}`)
    expect(usualAudience(settings({ cloud: 'vault', address: 'https://vault.acme.test:8200/' }))).toBe('https://vault.acme.test:8200')
    expect(audienceOf({ audience: 'own', settings: settings({ cloud: 'aws' }) })).toBe('own')
    expect(audienceOf({ audience: '', settings: settings({ cloud: 'other' }) })).toBeNull()
    expect([{ cloud: 'aws' }, { cloud: 'aws', role }, { cloud: 'google', provider }, { cloud: 'azure', tenant: 'acme.example' }, { cloud: 'vault', address: 'https://v.test' }, { cloud: 'other' }].map((one) => isFilledIn(settings(one)))).toEqual([false, true, true, false, false, false])
  })
  test('a sign-in is for something, and a token never good for more than an hour', () => {
    const id = '01a2273d-97a2-7000-9e62-918f72541c92'
    const body = { name: 'aws-readonly', settings: { cloud: 'aws' }, repositoryIds: [id] }
    expect(CreateCloudSignInBody.parse(body)).toMatchObject({ minutes: 15, outside: false, audience: '' })
    for (const bad of [{ repositoryIds: [] }, { minutes: 61 }, { minutes: 4 }, { minutes: 15.5 }, { name: 'AWS' }, { name: '../x' }, { name: 'a--b' }, { name: 'x'.repeat(61) }, { name: '' }, { audience: 'two words' }, { audience: 'x'.repeat(601) }, { extra: 1 }])
      expect([bad, CreateCloudSignInBody.safeParse({ ...body, ...bad }).success]).toEqual([bad, false])
  })
})
