/**
 * #793 in the web app, without a browser: the Test accounts tab of a project's settings. The checks of a key and a
 * value before they are sent (as the service makes them: 1 to 100 of `[A-Za-z0-9._-]`, 1 to 4,096 bytes of UTF-8), the
 * keys the file names, each refusal's sentence, and the file as the tab shows it in each state: names and where each
 * value comes from, never an entry that is not valid; **Approve this file** only for a file not approved (or changed)
 * that has a digest, for a project admin; the production warning; a value set or missing for each `secret:` key.
 * The tab's address and who sees it: `role-visibility.test.tsx` and below. The clicks are checked in a browser.
 */
import { describe, expect, test } from 'bun:test'
import { TEST_ACCOUNTS_FILE_STATES, type TestAccountsFile, type TestAccountsFileAnswer } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { matchSpecsRoute } from '../../paths'
import { accountsNotReady, checkSecretInput, FILE_STATE_KEYS, FileView, MissingKey, secretKeysOfFile, testAccountsProblem, unnamedKeySentence, withApproval, withoutApproval } from '../TestAccountsSettings'

const DIGEST = 'ab'.repeat(32)
const FILE: TestAccountsFile = {
  repository: 'acme/shop',
  path: '.nexgile/browser.json',
  exists: true,
  digest: DIGEST,
  errors: [],
  warnings: ['environments.staging.seed: runs only in local and dev environments.'],
  sites: ['cdn.shop.test'],
  block: ['ads.example'],
  environments: [
    {
      name: 'staging',
      kind: 'staging',
      url: 'https://staging.shop.test/',
      sites: [],
      siteSignIn: false,
      accounts: [
        {
          name: 'admin',
          fields: [
            { field: 'email', source: 'literal', ref: 'admin@shop.test', fillName: 'STAGING_ADMIN_EMAIL' },
            { field: 'password', source: 'secret', ref: 'secret:staging-admin', fillName: 'STAGING_ADMIN_PASSWORD' },
            { field: 'authenticator', source: 'secret', ref: 'secret:staging-totp', fillName: 'STAGING_ADMIN_OTP' },
          ],
        },
        { name: 'mistake', fields: [{ field: 'password', source: 'invalid', ref: null, fillName: 'STAGING_MISTAKE_PASSWORD' }] },
        { name: 'fresh', fields: [{ field: 'password', source: 'generate', ref: 'generate', fillName: 'STAGING_FRESH_PASSWORD' }] },
      ],
    },
  ],
  commands: ['bun run seed'],
}
const answer = (state: TestAccountsFileAnswer['state'], file: TestAccountsFile | null = FILE): TestAccountsFileAnswer => ({ state, file, approval: null })
const view = (a: TestAccountsFileAnswer, options: { mayManage?: boolean; set?: string[]; busy?: boolean } = {}) =>
  render(<FileView answer={a} secretKeys={new Set(options.set ?? ['staging-admin'])} mayManage={options.mayManage ?? true} approving={{ busy: options.busy ?? false, problem: null }} onApprove={() => {}} />)

describe('a key and a value before they are sent', () => {
  test('the service\'s rules, in UTF-8 bytes', () => {
    expect(checkSecretInput({ key: 'staging-admin', value: 'pw' })).toEqual({})
    expect(checkSecretInput({ key: 'a.b_C-9', value: '🔑'.repeat(1024) })).toEqual({})
    expect(checkSecretInput({ key: 'k'.repeat(100), value: ' spaces kept ' })).toEqual({})
    expect(checkSecretInput({ key: '', value: '' })).toEqual({ key: 'specs.tests.accounts.errors.keyRequired', value: 'specs.tests.accounts.errors.valueRequired' })
    for (const key of ['a/b', '../x', 'a b', 'k'.repeat(101), 'clé', 'secret:x']) expect(checkSecretInput({ key, value: 'v' }).key).toBe('specs.tests.accounts.errors.keyRule')
    expect(checkSecretInput({ key: 'k', value: `${'🔑'.repeat(1024)}x` }).value).toBe('specs.tests.accounts.errors.valueTooLong')
    expect(checkSecretInput({ key: 'k', value: 'x'.repeat(4097) }).value).toBe('specs.tests.accounts.errors.valueTooLong')
  })

  test('the keys the file names: secret: entries only, once each, in the file\'s order', () => {
    const twice: TestAccountsFile = { ...FILE, environments: [...FILE.environments, { ...FILE.environments[0]!, name: 'preview', kind: 'preview' }] }
    expect(secretKeysOfFile(twice)).toEqual(['staging-admin', 'staging-totp'])
    expect(secretKeysOfFile(null)).toEqual([])
  })
})

describe('a name of the file without a value', () => {
  test('one the cloud can keep has Set value; one with a slash says how to write it instead', () => {
    const kept = render(<ul><MissingKey name="staging-admin" onSet={() => {}} /></ul>)
    expect(kept).toContain('data-test-account-set="staging-admin"')
    expect(kept).not.toContain('data-test-account-refused')
    const slash = render(<ul><MissingKey name="staging/admin" onSet={() => {}} /></ul>)
    expect(slash).not.toContain('data-test-account-set')
    expect(textOf(slash)).toContain(en('cloud.browser.testAccountKeyRefused', { detail: 'staging/admin', suggestion: 'staging-admin' }))
    expect(render(<ul><MissingKey name="staging-admin" onSet={null} /></ul>)).not.toContain('data-test-account-set')
  })
})

describe('refusals', () => {
  const error = (code: string, status: number, details?: Record<string, unknown>) => ({ code, status, details })
  test('each code of the tab has its sentence; the rest are SPC-16\'s', () => {
    expect(testAccountsProblem(error('test_accounts_file_changed', 409, { digest: DIGEST }))).toEqual({ key: 'specs.tests.accounts.errors.fileChanged', fileChanged: true })
    expect(testAccountsProblem(error('test_accounts_nothing_to_approve', 409, { state: 'missing' })).key).toBe('specs.tests.accounts.errors.nothingToApprove')
    expect(testAccountsProblem(error('invalid_test_account', 422, { field: 'params.key', rule: 'too_many', max: 200 }))).toEqual({ key: 'specs.tests.accounts.errors.full', values: { max: 200 } })
    expect(testAccountsProblem(error('invalid_test_account', 422, { field: 'body.value', rule: 'value_bytes' }))).toMatchObject({ key: 'specs.tests.accounts.errors.valueTooLong', valueField: true })
    expect(testAccountsProblem(error('invalid_test_account', 422, { field: 'body.value', rule: 'required' }))).toMatchObject({ key: 'specs.tests.accounts.errors.valueRequired', valueField: true })
    expect(testAccountsProblem(error('invalid_test_account', 422, { rule: 'other' })).key).toBe('specs.tests.accounts.errors.invalid')
    expect(testAccountsProblem(error('validation_failed', 400, { fields: ['params.key'] })).key).toBe('specs.tests.accounts.errors.keyRule')
    expect(testAccountsProblem(error('unavailable', 503, { reason: 'runner_timeout' }))).toEqual({ key: 'specs.tests.accounts.errors.workspaceUnavailable', retryable: true })
    expect(testAccountsProblem(error('unavailable', 503)).key).toBe('specs.project.errors.unavailable')
    expect(testAccountsProblem(error('forbidden', 403))).toMatchObject({ notAllowed: true })
    expect(testAccountsProblem(error('not_found', 404))).toMatchObject({ gone: true })
    expect(testAccountsProblem(error('feature_disabled', 403)).key).toBe('specs.project.errors.disabled')
    for (const key of ['specs.tests.accounts.errors.fileChanged', 'specs.tests.accounts.errors.nothingToApprove', 'specs.tests.accounts.errors.workspaceUnavailable']) expect(en(key)).not.toBe(key)
    expect(en('specs.tests.accounts.errors.full', { max: 200 })).toContain('200')
  })
})

describe('the file as the tab shows it', () => {
  test('every state has its sentence', () => {
    for (const state of TEST_ACCOUNTS_FILE_STATES) expect(en(FILE_STATE_KEYS[state])).not.toBe(FILE_STATE_KEYS[state])
  })

  test('not approved: where it is, its accounts with the names the agent types and where each value comes from, and Approve', () => {
    const markup = view(answer('not_approved'))
    const text = textOf(markup)
    expect(text).toContain(en('specs.tests.accounts.state.notApproved'))
    expect(text).toContain('.nexgile/browser.json in acme/shop')
    expect(text).toContain(`fingerprint ${DIGEST.slice(0, 12)}`)
    expect(text).toContain('STAGING_ADMIN_EMAIL')
    expect(text).toContain(en('specs.tests.accounts.source.literal', { ref: 'admin@shop.test' }))
    expect(markup).toContain('data-test-accounts-field="STAGING_ADMIN_PASSWORD"')
    // a value set for secret:staging-admin, none for secret:staging-totp
    expect(markup).toMatch(/secret:staging-admin<\/code> <span[^>]*data-test-accounts-value="set"/)
    expect(markup).toMatch(/secret:staging-totp<\/code> <span[^>]*data-test-accounts-value="missing"/)
    // an entry that is not valid: its sentence, never its text
    expect(text).toContain(en('specs.tests.accounts.source.invalid'))
    expect(text).toContain(en('specs.tests.accounts.source.generate'))
    expect(text).toContain('cdn.shop.test')
    expect(text).toContain('ads.example')
    expect(text).toContain('bun run seed')
    expect(text).toContain('runs only in local and dev environments')
    expect(markup).toContain('data-test-accounts-approve=""')
    expect(text).not.toContain(en('specs.tests.accounts.production'))
  })

  test('changed: the same, as an alert; approved, nothing to approve or no file: no Approve', () => {
    expect(view(answer('changed'))).toContain('role="alert"')
    expect(view(answer('changed'))).toContain('data-test-accounts-approve=""')
    expect(view(answer('approved'))).not.toContain('data-test-accounts-approve')
    expect(view(answer('allows_nothing', { ...FILE, digest: undefined, environments: [] }))).not.toContain('data-test-accounts-approve')
    // a digest that did not come: never an Approve that would send nothing
    expect(view(answer('not_approved', { ...FILE, digest: undefined }))).not.toContain('data-test-accounts-approve')
    for (const state of ['missing', 'no_repositories', 'no_agent_workspace'] as const) {
      const markup = view(answer(state, null))
      expect(textOf(markup)).toContain(en(FILE_STATE_KEYS[state]))
      expect(markup).not.toContain('data-test-accounts-approve')
      expect(markup).not.toContain('data-test-accounts-environment')
    }
  })

  test('approved: it names the accounts that still cannot sign in, and says "every account" only when all can', () => {
    const [staging] = FILE.environments
    const only = (accounts: (typeof FILE)['environments'][number]['accounts'], extra: TestAccountsFile['environments'] = []): TestAccountsFile => ({ ...FILE, environments: [{ ...staging!, accounts }, ...extra] })
    const account = (name: string, ...fields: Array<TestAccountsFile['environments'][number]['accounts'][number]['fields'][number]>) => ({ name, fields })
    const field = (source: 'secret' | 'seed' | 'op' | 'vault' | 'env' | 'generate', ref: string | null) => ({ field: 'password' as const, source, ref, fillName: 'X' })
    const every = en('specs.tests.accounts.state.approved')

    const some = textOf(view(answer('approved')))
    expect(some).toContain(en('specs.tests.accounts.state.approvedSome', { accounts: 'staging.admin, staging.mistake' }))
    expect(some).not.toContain(every)
    // before the approval the sentence is about the approval
    expect(textOf(view(answer('not_approved')))).toContain(en('specs.tests.accounts.state.notApproved'))

    const ready = only([account('a', field('secret', 'secret:staging-admin')), account('b', field('generate', 'generate')), account('c', field('env', 'env:PW'))])
    expect(textOf(view(answer('approved', ready)))).toContain(every)
    // production is never opened, and a run in the cloud does not reach a developer's computer: theirs are no news
    const elsewhere = only(ready.environments[0]!.accounts, (['production', 'local'] as const).map((kind) => ({ ...staging!, name: kind, kind, accounts: [account('x', field('secret', 'secret:none'))] })))
    expect(accountsNotReady(elsewhere, new Set(['staging-admin']))).toEqual([])
    expect(accountsNotReady(only([account('s', field('seed', 'seed')), account('o', field('op', 'op://a/b/c')), account('v', field('vault', 'vault:a/b'))]), new Set())).toEqual(['staging.s', 'staging.o', 'staging.v'])
    expect(accountsNotReady(null, new Set())).toEqual([])
  })

  test('after the approval is revoked the file is not approved, also one that had changed since; the other states stay', () => {
    expect(TEST_ACCOUNTS_FILE_STATES.filter((state) => withoutApproval(answer(state)).state === 'not_approved')).toEqual(TEST_ACCOUNTS_FILE_STATES.filter((state) => ['approved', 'not_approved', 'changed'].includes(state)))
    expect(withoutApproval(answer('missing', null)).state).toBe('missing')
    expect(view(withoutApproval(answer('changed')))).toContain('data-test-accounts-approve')
  })

  test('an approval that somebody else gave or took back changes where the file read here stands', () => {
    const given = (digest: string) => ({ digest, approvedBy: null, approvedAt: '2026-12-29T10:00:00.000Z' })
    const read = { ...answer('not_approved'), approval: null }
    expect(withApproval(read, given(DIGEST))).toMatchObject({ state: 'approved', approval: { digest: DIGEST } })
    // they approved the file as it was before, or as it is since
    expect(withApproval(read, given('cd'.repeat(32))).state).toBe('changed')
    expect(withApproval({ ...read, state: 'approved', approval: given(DIGEST) }, null)).toMatchObject({ state: 'not_approved', approval: null })
    expect(withApproval({ state: 'missing', file: null, approval: null }, given(DIGEST)).state).toBe('missing')
    // nothing new
    const still = { ...read, state: 'approved' as const, approval: given(DIGEST) }
    expect(withApproval(still, given(DIGEST))).toEqual(still)
  })

  test('someone who may not manage sees the file and no Approve; while approving the button says so and is disabled', () => {
    expect(view(answer('not_approved'), { mayManage: false })).not.toContain('data-test-accounts-approve')
    const busy = view(answer('not_approved'), { busy: true })
    expect(busy).toMatch(/<button[^>]*disabled=""[^>]*data-test-accounts-approve=""[^>]*>Approving…<\/button>/)
  })

  test('a production environment warns before the approval', () => {
    const prod: TestAccountsFile = { ...FILE, environments: [{ ...FILE.environments[0]!, name: 'prod', kind: 'production', url: 'https://shop.test/' }] }
    const text = textOf(view(answer('not_approved', prod)))
    expect(text).toContain(en('specs.tests.accounts.production'))
    expect(text).toContain(en('specs.tests.accounts.kind.production'))
  })

  test('the file\'s errors are listed; long names and addresses wrap', () => {
    const broken: TestAccountsFile = { ...FILE, digest: undefined, errors: ['environments.staging.accounts.admin.password: A password is never written in the project file.'], environments: [] }
    const markup = view(answer('allows_nothing', broken))
    expect(textOf(markup)).toContain(en('specs.tests.accounts.errorsTitle'))
    expect(textOf(markup)).toContain('A password is never written in the project file.')
    expect(view(answer('not_approved'))).toContain('break-all')
  })

  test('a key that no account names: while the file has a mistake, the account with it may be the one that names the key', () => {
    expect(en(unnamedKeySentence(FILE))).toBe('The file no longer names this key.')
    expect(en(unnamedKeySentence({ ...FILE, errors: ['environments.staging is left out, with all its accounts, until this is put right.'] })))
      .toBe('No account that could be read names this key. Put the problems in the file right before you delete it.')
    expect(en(unnamedKeySentence(null))).toBe('The file no longer names this key.')
  })
})

describe('the tab\'s address', () => {
  test('settings/test-accounts is the Test accounts tab', () => {
    expect(matchSpecsRoute('NEX/settings/test-accounts')).toEqual({ page: 'settings', key: 'NEX', tab: 'test-accounts' })
    expect(en('specs.project.settings.testAccounts')).toBe('Test accounts')
  })
})
