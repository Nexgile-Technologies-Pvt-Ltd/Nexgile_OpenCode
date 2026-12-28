/** CWK-4: what the browser of a session that tries a change out may reach: the application, what the project allows, never production. */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTryOutBrowsing, tryOutBrowsingOf, tryOutMayReach, tryOutRefusal, type TryOutBrowsing } from '../try-out-sessions'
import { projectTestAccountsNote, readTypedSecretsProject, resolveTypedText, TypedValueRegistry } from '../typed-secrets'

const refused: string[] = []
const browsing = (o: Partial<TryOutBrowsing> = {}): TryOutBrowsing => ({
  appOwner: 'thread-app-1', folder: '/none', address: 'http://localhost:4000', sites: [], production: [], made: new Map(), refused: host => { refused.push(host) }, ...o,
})
afterEach(() => {
  setTryOutBrowsing('s1', undefined)
  refused.length = 0
})

describe('addresses', () => {
  test('another session is asked nothing', () => {
    setTryOutBrowsing('s1', browsing())
    expect(tryOutRefusal('s2', 'https://shop.example')).toBeNull()
    expect(tryOutRefusal(null, 'https://shop.example')).toBeNull()
    expect([tryOutMayReach('s2', 'shop.example', 443), tryOutMayReach(null, 'shop.example', 443)]).toEqual([true, true])
    expect(tryOutBrowsingOf('s2')).toBeUndefined()
  })

  test('the application opens under every name of this machine and on every port, everything else is refused and told', () => {
    setTryOutBrowsing('s1', browsing())
    for (const address of ['http://localhost:4000/cart', 'http://127.0.0.1:5173', 'http://[::1]:80/', 'http://shop.localhost:4000', 'ws://localhost:4000/live', 'about:blank', 'data:text/html,x', 'blob:http://localhost:4000/1']) expect(tryOutRefusal('s1', address)).toBeNull()
    for (const address of ['https://shop.example/pay', 'http://169.254.169.254/latest', 'http://10.0.0.4', 'wss://live.example/x', 'https://localhost.example']) expect(tryOutRefusal('s1', address)).toMatchObject({ allowed: false, reason: 'not-allowed' })
    expect(refused).toEqual(['shop.example', '169.254.169.254', '10.0.0.4', 'live.example', 'localhost.example'])
    expect(tryOutMayReach('s1', '127.0.0.1', 4000)).toBe(true)
    expect(tryOutMayReach('s1', '::1', 4000)).toBe(true)
    expect(tryOutMayReach('s1', 'shop.example', 443)).toBe(false)
    expect(tryOutMayReach('s1', 'bad host', 443)).toBe(false)
  })

  test('what the browser calls for itself is refused and not told; the same host is told when a page asks for it', () => {
    setTryOutBrowsing('s1', browsing())
    for (const host of ['www.google.com', 'content-autofill.googleapis.com', 'clients2.google.com', 'r4.gvt1.com', 'update.googleapis.com']) expect(tryOutMayReach('s1', host, 443)).toBe(false)
    expect(refused).toEqual([])
    expect(tryOutMayReach('s1', 'www.google.com.evil.example', 443)).toBe(false)
    expect(tryOutRefusal('s1', 'https://www.google.com/recaptcha/api.js')).toMatchObject({ reason: 'not-allowed' })
    expect(refused).toEqual(['www.google.com.evil.example', 'www.google.com'])
  })

  test('an address that the project allows opens, on its path only, and production never', () => {
    setTryOutBrowsing('s1', browsing({ sites: ['https://cdn.example', 'https://sandbox.pay.example/v1/', '*.shop.example', '!no.example', 'not an address'], production: ['https://www.shop.example'] }))
    expect(tryOutRefusal('s1', 'https://cdn.example/a.css')).toBeNull()
    expect(tryOutRefusal('s1', 'https://sandbox.pay.example/v1/charge')).toBeNull()
    expect(tryOutRefusal('s1', 'https://sandbox.pay.example/admin')).toMatchObject({ reason: 'not-allowed' })
    expect(tryOutRefusal('s1', 'https://test.shop.example')).toBeNull()
    expect(tryOutRefusal('s1', 'https://www.shop.example/')).toMatchObject({ reason: 'blocked', rule: 'https://www.shop.example' })
    expect(tryOutRefusal('s1', 'https://no.example')).toMatchObject({ reason: 'not-allowed' })
    // a connection says no path
    expect(tryOutMayReach('s1', 'sandbox.pay.example', 443)).toBe(true)
    expect(tryOutMayReach('s1', 'www.shop.example', 443)).toBe(false)
  })
})

describe('test accounts', () => {
  const folder = mkdtempSync(join(tmpdir(), 'try-accounts-'))
  mkdirSync(join(folder, '.nexgile'))
  writeFileSync(join(folder, '.nexgile/browser.json'), JSON.stringify({
    environments: {
      live: { kind: 'production', url: 'https://shop.example', accounts: { boss: { email: 'boss@shop.test', password: 'secret:boss' } } },
      local: { kind: 'local', url: 'http://localhost:9999', accounts: { lea: { email: 'lea@shop.test', password: 'generate' }, max: { email: 'max@shop.test', password: 'secret:max' } } },
    },
  }))
  test.serial('are those of the local environment, at the address the application has now, with the passwords it was started with', async () => {
    setTryOutBrowsing('s1', browsing({ folder, made: new Map([['LOCAL_LEA_PASSWORD', 'made-1']]) }))
    const project = readTypedSecretsProject('/some/other/folder', 's1')!
    expect(project.parsed.environments.map(e => [e.name, e.url])).toEqual([['local', 'http://localhost:4000']])
    const registry = new TypedValueRegistry()
    const type = (text: string, pageUrl = 'http://localhost:4000/login') => resolveTypedText({ project, text, pageUrl, generated: new Map(), registry, secretRefs: true }).then(typed => typed.text)
    expect(await type('LOCAL_LEA_EMAIL')).toBe('lea@shop.test')
    expect(await type('LOCAL_LEA_PASSWORD')).toBe('made-1')
    expect(registry.redact('it says made-1')).toBe('it says [LOCAL_LEA_PASSWORD]')
    // nobody approved the file: a secret is not typed, and the words are for whoever tries it out
    await expect(type('LOCAL_MAX_PASSWORD')).rejects.toThrow('could_not_try')
    await expect(type('LOCAL_LEA_PASSWORD', 'http://localhost:5000/')).rejects.toThrow('not on it')
    // what is said at the first page: the made one was given to the application, the secret one types nothing
    const note = projectTestAccountsNote(project)!
    expect(note).toContain('LOCAL_LEA_EMAIL (lea@shop.test), LOCAL_LEA_PASSWORD, LOCAL_MAX_EMAIL (max@shop.test).')
    expect(note).toContain('LOCAL_LEA_PASSWORD: made for this try, and the application was given it when it started.')
    expect(note).toContain('LOCAL_MAX_PASSWORD: nothing is typed, because nobody approved the file')
    expect(note).not.toMatch(/made-1|LIVE_BOSS|project admin|Blocked|seed/)
    const approved = projectTestAccountsNote({ folder, parsed: project.parsed, approved: true, tryOut: true })!
    expect(approved).toContain('LOCAL_MAX_PASSWORD.')
    expect(approved).not.toMatch(/nothing is typed|made for this try/)
    expect(projectTestAccountsNote({ ...project, parsed: { ...project.parsed, environments: [] } })).toBeNull()
    // an account of production is only words here
    expect(await type('LIVE_BOSS_PASSWORD')).toBe('LIVE_BOSS_PASSWORD')
    rmSync(folder, { recursive: true, force: true })
    expect(readTypedSecretsProject('/some/other/folder', 's1')).toBeNull()
  })
})
