/**
 * WEB-11 step 2: the web suite's stack addresses. OPS-01's defaults, each `NEXGILE_E2E_*` override,
 * a moved port moving its default, the runner's address of the fake model in provider mode, bad
 * values naming their variable, and the web origin that must be platform-api's public URL.
 */
import { describe, expect, it } from 'bun:test'
import { originOf, STACK_VARIABLES, stackFromEnv } from '../stack.ts'

describe('stackFromEnv', () => {
  it('has OPS-01\'s defaults, with the web app on localhost', () => {
    expect(stackFromEnv({})).toEqual({
      web: 'http://localhost:5180',
      api: 'http://127.0.0.1:4100',
      frames: 'http://127.0.0.1:5181',
      oidc: 'http://127.0.0.1:9400',
      fakeGithub: 'http://127.0.0.1:4110',
      fakeLlm: 'http://127.0.0.1:4120',
      fakeLlmForRunner: 'http://127.0.0.1:4120/v1',
      objectStorage: 'http://127.0.0.1:9500',
      fakeOauthMcp: 'http://127.0.0.1:4130',
      fakeDocuments: 'http://127.0.0.1:4140',
      fakeAzureDevOps: 'http://127.0.0.1:4141',
      fakeBitbucket: 'http://127.0.0.1:4142',
      fakeOpenGit: 'http://127.0.0.1:4143',
      mail: 'http://127.0.0.1:8025',
      fakeGitlab: 'https://localhost:4111',
    })
  })

  it('takes each NEXGILE_E2E_* override, without a trailing slash', () => {
    const env: Record<string, string> = {}
    for (const v of STACK_VARIABLES) env[v.env] = `https://${v.key.toLowerCase()}.example.test:8443/`
    const urls = stackFromEnv(env)
    for (const v of STACK_VARIABLES) expect(urls[v.key]).toBe(`https://${v.key.toLowerCase()}.example.test:8443`)
    expect(stackFromEnv({ NEXGILE_E2E_FAKE_LLM_FOR_RUNNER_URL: 'http://10.0.0.2:4120/v1/' }).fakeLlmForRunner).toBe('http://10.0.0.2:4120/v1')
  })

  it('moves a default with its NEXGILE_DEV_*_PORT', () => {
    const urls = stackFromEnv({ NEXGILE_DEV_WEB_PORT: '6180', NEXGILE_DEV_LLM_PORT: '4999', NEXGILE_DEV_PLATFORM_PORT: '4200', NEXGILE_DEV_FRAMES_PORT: '6181', NEXGILE_DEV_MAIL_UI_PORT: '9025', NEXGILE_DEV_GITLAB_PORT: '4211' })
    expect(urls.fakeGitlab).toBe('https://localhost:4211')
    expect(urls.web).toBe('http://localhost:6180')
    expect(urls.fakeLlm).toBe('http://127.0.0.1:4999')
    expect(urls.fakeLlmForRunner).toBe('http://127.0.0.1:4999/v1')
    expect(urls.api).toBe('http://127.0.0.1:4200')
    expect(urls.frames).toBe('http://127.0.0.1:6181')
    expect(urls.mail).toBe('http://127.0.0.1:9025')
  })

  it('points the runner at host.docker.internal for runner containers', () => {
    expect(stackFromEnv({ NEXGILE_DEV_RUNNERS: 'provider' }).fakeLlmForRunner).toBe('http://host.docker.internal:4120/v1')
    expect(stackFromEnv({ NEXGILE_DEV_RUNNERS: 'host' }).fakeLlmForRunner).toBe('http://127.0.0.1:4120/v1')
    // The fixtures still reach the fake model itself on this machine
    expect(stackFromEnv({ NEXGILE_DEV_RUNNERS: 'provider' }).fakeLlm).toBe('http://127.0.0.1:4120')
  })

  it('reads the frames origin and object storage from the stack\'s own variables', () => {
    expect(stackFromEnv({ NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: 'http://127.0.0.1:7181' }).frames).toBe('http://127.0.0.1:7181')
    expect(stackFromEnv({ OBJECT_STORAGE_PUBLIC_ENDPOINT: 'http://127.0.0.1:9600' }).objectStorage).toBe('http://127.0.0.1:9600')
  })

  it('refuses bad values, naming the variable', () => {
    expect(() => stackFromEnv({ NEXGILE_E2E_WEB_URL: 'localhost:5180' })).toThrow('NEXGILE_E2E_WEB_URL must be an http or https address')
    expect(() => stackFromEnv({ NEXGILE_E2E_API_URL: 'ftp://127.0.0.1' })).toThrow('NEXGILE_E2E_API_URL must be an http or https address')
    expect(() => stackFromEnv({ NEXGILE_E2E_WEB_URL: 'http://u:p@localhost:5180' })).toThrow('NEXGILE_E2E_WEB_URL must not hold')
    expect(() => stackFromEnv({ NEXGILE_DEV_WEB_PORT: 'abc' })).toThrow('NEXGILE_DEV_WEB_PORT must be a port number')
    expect(() => stackFromEnv({ NEXGILE_DEV_LLM_PORT: '70000' })).toThrow('NEXGILE_DEV_LLM_PORT must be a port number')
  })

  it('refuses a web origin other than platform-api\'s public URL, where the session cookie lives', () => {
    expect(() => stackFromEnv({ NEXGILE_E2E_WEB_URL: 'http://127.0.0.1:5180', PLATFORM_PUBLIC_URL: 'http://localhost:5180' })).toThrow('must be platform-api\'s PLATFORM_PUBLIC_URL (http://localhost:5180)')
    expect(stackFromEnv({ PLATFORM_PUBLIC_URL: 'http://localhost:5180/' }).web).toBe('http://localhost:5180')
  })
})

describe('originOf', () => {
  it('gives a WebSocket the origin of its site, and keeps others', () => {
    expect(originOf('ws://localhost:5180/?token=x')).toBe('http://localhost:5180')
    expect(originOf('wss://app.example.test/socket')).toBe('https://app.example.test')
    expect(originOf('http://127.0.0.1:5181/kit/chart.js')).toBe('http://127.0.0.1:5181')
  })
})
