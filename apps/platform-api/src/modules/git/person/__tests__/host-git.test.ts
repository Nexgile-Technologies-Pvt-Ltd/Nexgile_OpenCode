/** PRQ-6: what the platform reads of a push before it passes it on, and what a Git server's no means. */
import { describe, expect, test } from 'bun:test'
import { fitsRule } from '../gitlab.ts'
import { optionNotPassedOn, personAuthorization, readCommands, refusalOf } from '../host-git.ts'
import { commitEmail, commitName, serverName } from '../hosts.ts'

const NONE = '0'.repeat(40)
const OLD = '1'.repeat(40)
const NEW = '2'.repeat(40)
const line = (text: string) => (Buffer.byteLength(text) + 4).toString(16).padStart(4, '0') + text
const push = (...lines: string[]) => new TextEncoder().encode(`${lines.map(line).join('')}0000PACK…`)

describe('the commands of a push', () => {
  test('are read with what each does, a name that is not ASCII too', () => {
    expect(readCommands(push(`${OLD} ${NEW} refs/heads/main\0 report-status side-band-64k`, `${NONE} ${NEW} refs/heads/büro\n`, `${OLD} ${NONE} refs/tags/v1`))).toEqual({
      commands: [
        { ref: 'refs/heads/main', isNew: false, isGone: false },
        { ref: 'refs/heads/büro', isNew: true, isGone: false },
        { ref: 'refs/tags/v1', isNew: false, isGone: true },
      ],
      options: [],
    })
  })

  test('of a shallow clone and of SHA-256 are read', () => {
    const long = 'a'.repeat(64)
    expect(readCommands(push(`shallow ${OLD}\n`, `${long} ${long} refs/heads/x\0`))).toEqual({ commands: [{ ref: 'refs/heads/x', isNew: false, isGone: false }], options: [] })
    expect(readCommands(new TextEncoder().encode('0000'))).toEqual({ commands: [], options: [] })
  })

  test('cut off anywhere before their end ask for more, and never give half of them', () => {
    const whole = push(`${OLD} ${NEW} refs/heads/main\0 report-status`, `${OLD} ${NEW} refs/heads/other`)
    const end = whole.length - Buffer.byteLength('PACK…')
    for (let at = 0; at < end; at++) expect(readCommands(whole.slice(0, at))).toBe('more')
    expect(readCommands(whole.slice(0, end))).toMatchObject({ commands: { length: 2 } })
    // a view into a larger buffer, as a stream gives it
    const padded = new Uint8Array(whole.length + 7)
    padded.set(whole, 7)
    expect(readCommands(padded.subarray(7))).toMatchObject({ commands: { length: 2 } })
  })

  test('have the options of the push behind them, wherever they are said and wherever the bytes are cut', () => {
    const commands = [`${OLD} ${NEW} refs/heads/work\0 report-status push-options agent=git/2.45`, `${OLD} ${NEW} refs/heads/other`]
    const whole = new TextEncoder().encode(`${commands.map(line).join('')}0000${line('ci.skip')}${line('merge_request.auto_merge\n')}0000PACK…`)
    const end = whole.length - Buffer.byteLength('PACK…')
    for (let at = 0; at < end; at++) expect(readCommands(whole.slice(0, at))).toBe('more')
    expect(readCommands(whole)).toMatchObject({ commands: { length: 2 }, options: ['ci.skip', 'merge_request.auto_merge'] })
    // Git reads what the other side wants from every line, not only from the first
    const late = new TextEncoder().encode(`${[`${OLD} ${NEW} refs/heads/work`, `${OLD} ${NEW} refs/heads/other\0push-options`].map(line).join('')}0000${line('merge_request.create')}0000PACK…`)
    expect(readCommands(late)).toMatchObject({ options: ['merge_request.create'] })
    // said and none there; and said, with the pack where the options should be
    expect(readCommands(new TextEncoder().encode(`${line(commands[0]!)}00000000PACK`))).toMatchObject({ options: [] })
    expect(readCommands(new TextEncoder().encode(`${line(commands[0]!)}0000PACK…`))).toBeNull()
  })

  test('only the options that leave out checks are passed on; of every other one its name is said', () => {
    expect(optionNotPassedOn([])).toBeNull()
    expect(optionNotPassedOn(['ci.skip', 'ci.no_pipeline', 'integrations.skip_ci'])).toBeNull()
    for (const option of ['merge_request.auto_merge', 'merge_request.merge_when_pipeline_succeeds', 'merge_request.create', 'secret_push_protection.skip_all', 'security_policy.bypass_reason', 'ci.variable', 'anything']) {
      expect(optionNotPassedOn(['ci.skip', option])).toBe(option)
    }
    expect(optionNotPassedOn(['merge_request.description=A secret text'])).toBe('merge_request.description')
    expect(optionNotPassedOn(['ci.skip\nmerge_request.create'])).toBe('ci.skip merge_request.create')
    expect(optionNotPassedOn(['ci.skip\0x'])).toBe('ci.skip x')
    expect(optionNotPassedOn([`${'x'.repeat(200)}=1`])).toBe('x'.repeat(80))
  })

  test('that say anything else are not passed on', () => {
    expect(readCommands(push(`push-cert\0 report-status`))).toBeNull()
    expect(readCommands(push(`${OLD} ${NEW}refs/heads/main`))).toBeNull()
    expect(readCommands(push(`${OLD} main refs/heads/main`))).toBeNull()
    expect(readCommands(new TextEncoder().encode('0001'))).toBeNull()
    expect(readCommands(new TextEncoder().encode('0004'))).toBeNull()
    expect(readCommands(new TextEncoder().encode('zzzz'))).toBeNull()
    expect(readCommands(new TextEncoder().encode('+0a5'))).toBeNull()
  })
})

test('a refusal says what helps', () => {
  const plain = new Headers()
  expect(refusalOf(401, plain, '')).toBe('ended')
  expect(refusalOf(403, new Headers({ 'x-github-sso': 'required; url=https://github.example/sso' }), '')).toBe('sso')
  expect(refusalOf(403, plain, "remote: The 'acme' organization has enabled or enforced SAML SSO.")).toBe('sso')
  expect(refusalOf(403, plain, 'Write access to repository not granted.')).toBe('rights')
  expect(refusalOf(404, plain, '')).toBe('missing')
  expect([200, 302, 422, 500, 503].map((status) => refusalOf(status, plain, 'SAML SSO'))).toEqual([null, null, null, null, null])
})

test('a rule of GitLab takes a name with any letters where its stars are, and nothing else', () => {
  const fits: Array<[rule: string, name: string, does: boolean]> = [
    ['main', 'main', true], ['main', 'main2', false], ['main', 'x/main', false],
    ['release/*', 'release/1.0', true], ['release/*', 'release/a/b', true], ['release/*', 'release', false],
    ['*-stable', '16-0-stable', true], ['*', 'anything/at all', true], ['v*.*', 'v1.2', true], ['v*.*', 'v12', false],
    ['a.b', 'axb', false], ['a+(b)[c]', 'a+(b)[c]', true], ['', 'x', false],
  ]
  for (const [rule, name, does] of fits) expect([rule, name, fitsRule(rule, name)]).toEqual([rule, name, does])
})

test('each server takes the access of a person in its own way', () => {
  const as = (provider: 'github' | 'gitlab' | 'azure_devops' | 'bitbucket', baseUrl: string) => {
    const [way, value = ''] = personAuthorization({ provider, baseUrl }, 'secret').split(' ')
    return way === 'Basic' ? atob(value) : `${way} ${value}`
  }
  expect(as('github', 'https://github.com')).toBe('x-access-token:secret')
  expect(as('gitlab', 'https://git.contoso.test/gitlab')).toBe('oauth2:secret')
  expect(as('azure_devops', 'https://dev.azure.com/contoso')).toBe('Bearer secret')
  expect(as('bitbucket', 'https://bitbucket.org/contoso')).toBe('x-token-auth:secret')
  expect(as('bitbucket', 'https://bitbucket.contoso.test/git')).toBe('Bearer secret')
})

test('a name and an address become what Git takes in a commit', () => {
  expect(commitName('  Olivia <o@x.test>\n Müller ', 'olivia')).toBe('Olivia o@x.test Müller')
  for (const none of ['', ' .,', null, 7, '<>']) expect(commitName(none, 'olivia')).toBe('olivia')
  expect(commitEmail('olivia@contoso.test')).toBe('olivia@contoso.test')
  for (const none of ['olivia', 'a@b, c@d', 'a b@c', '<a@b>', `${'x'.repeat(320)}@b`, null]) expect(commitEmail(none)).toBeNull()
  expect([serverName('https://gitlab.com/'), serverName('https://dev.azure.com/contoso')]).toEqual(['gitlab.com', 'dev.azure.com/contoso'])
})
