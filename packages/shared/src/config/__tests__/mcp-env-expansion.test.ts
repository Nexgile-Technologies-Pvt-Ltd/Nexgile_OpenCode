/**
 * Approved-variable `${VAR}` expansion in MCP source config (issue #17, KR-113).
 */

import { describe, expect, it } from 'bun:test'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { pathToFileURL } from 'url'
import {
  DEFAULT_MCP_APPROVED_ENV_VARS,
  describeMcpEnvIssues,
  expandEnvString,
  expandMcpConfigEnv,
  findInvalidApprovedEnvVars,
  findMcpEnvReferences,
  isEnvVarApproved,
  normalizeApprovedEnvVarList,
  splitApprovedEnvVarText,
  validateApprovedEnvVarEntry,
} from '../mcp-env-expansion.ts'

const env = {
  HOME: '/home/ada',
  PATH: '/usr/bin:/bin',
  GITHUB_TOKEN: 'ghp_secret',
  MY_SERVER_PORT: '8123',
  EMPTY: '',
}

describe('the default approved list', () => {
  it('holds locations and locale settings, and no usual secrets', () => {
    for (const name of ['HOME', 'USER', 'PATH', 'TMPDIR', 'USERPROFILE', 'APPDATA', 'XDG_CONFIG_HOME', 'LANG']) {
      expect(isEnvVarApproved(name, DEFAULT_MCP_APPROVED_ENV_VARS)).toBe(true)
    }
    for (const name of ['GITHUB_TOKEN', 'GH_TOKEN', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'AWS_SECRET_ACCESS_KEY', 'NPM_TOKEN', 'DATABASE_URL']) {
      expect(isEnvVarApproved(name, DEFAULT_MCP_APPROVED_ENV_VARS)).toBe(false)
    }
    expect(findInvalidApprovedEnvVars([...DEFAULT_MCP_APPROVED_ENV_VARS])).toEqual([])
  })
})

describe('isEnvVarApproved', () => {
  it('matches names ignoring case, and prefixes ending in *', () => {
    expect(isEnvVarApproved('home', ['HOME'])).toBe(true)
    expect(isEnvVarApproved('MY_SERVER_PORT', ['MY_SERVER_*'])).toBe(true)
    expect(isEnvVarApproved('MY_SERVER', ['MY_SERVER_*'])).toBe(false)
    expect(isEnvVarApproved('HOMEDIR', ['HOME'])).toBe(false)
  })

  it('never treats a lone * or an invalid entry as approving anything', () => {
    expect(isEnvVarApproved('GITHUB_TOKEN', ['*'])).toBe(false)
    expect(isEnvVarApproved('GITHUB_TOKEN', ['GITHUB TOKEN'])).toBe(false)
  })
})

describe('approved-list entries', () => {
  it('validates names and prefixes', () => {
    expect(validateApprovedEnvVarEntry('HOME')).toBeNull()
    expect(validateApprovedEnvVarEntry('MY_SERVER_*')).toBeNull()
    expect(validateApprovedEnvVarEntry('_PRIVATE1')).toBeNull()
    expect(validateApprovedEnvVarEntry('*')).toContain('every variable')
    expect(validateApprovedEnvVarEntry('1ABC')).not.toBeNull()
    expect(validateApprovedEnvVarEntry('A-B')).not.toBeNull()
    expect(validateApprovedEnvVarEntry('A*B')).not.toBeNull()
    expect(validateApprovedEnvVarEntry('${HOME}')).not.toBeNull()
  })

  it('normalizes: trims, drops blanks, comments and duplicates (ignoring case)', () => {
    expect(normalizeApprovedEnvVarList([' HOME ', '', '# note', 'home', 'PATH', 42])).toEqual(['HOME', 'PATH'])
    expect(normalizeApprovedEnvVarList(undefined)).toEqual([])
  })

  it('splits the Settings text box on lines, commas and spaces, skipping comment lines', () => {
    expect(splitApprovedEnvVarText('HOME\nPATH, USER  LANG\n# GITHUB_TOKEN later\n\n')).toEqual(['HOME', 'PATH', 'USER', 'LANG'])
  })
})

describe('expandEnvString', () => {
  const options = { approved: ['HOME', 'PATH', 'MY_SERVER_*', 'UNSET_VAR', 'EMPTY'], env }

  it('expands approved variables, including prefix matches', () => {
    expect(expandEnvString('${HOME}/bin:${PATH}', 'command', options)).toEqual({ value: '/home/ada/bin:/usr/bin:/bin', issues: [] })
    expect(expandEnvString('--port=${MY_SERVER_PORT}', 'args[0]', options).value).toBe('--port=8123')
  })

  it('leaves a variable that is not approved as written and reports it', () => {
    expect(expandEnvString('Bearer ${GITHUB_TOKEN}', 'headers.Authorization', options)).toEqual({
      value: 'Bearer ${GITHUB_TOKEN}',
      issues: [{ variable: 'GITHUB_TOKEN', reason: 'not-approved', field: 'headers.Authorization' }],
    })
  })

  it('does not use the fallback of a variable that is not approved', () => {
    expect(expandEnvString('${GITHUB_TOKEN:-none}', 'env.T', options).value).toBe('${GITHUB_TOKEN:-none}')
  })

  it('reports an approved variable that is not set, unless a fallback is given', () => {
    expect(expandEnvString('${UNSET_VAR}', 'env.X', options)).toEqual({
      value: '${UNSET_VAR}',
      issues: [{ variable: 'UNSET_VAR', reason: 'not-set', field: 'env.X' }],
    })
    expect(expandEnvString('${UNSET_VAR:-/tmp/x}', 'env.X', options)).toEqual({ value: '/tmp/x', issues: [] })
    expect(expandEnvString('${EMPTY}', 'env.X', options)).toEqual({ value: '', issues: [] })
    expect(expandEnvString('${EMPTY:-d}', 'env.X', options).value).toBe('d')
  })

  it('ignores text that is not a reference', () => {
    expect(expandEnvString('$HOME ${ } ${1A} ${A-B} $${', 'args[0]', options)).toEqual({ value: '$HOME ${ } ${1A} ${A-B} $${', issues: [] })
  })

  it('looks names up ignoring case only when asked (Windows)', () => {
    const winEnv = { Path: 'C:\\Windows' }
    expect(expandEnvString('${PATH}', 'env.P', { approved: ['PATH'], env: winEnv }).value).toBe('${PATH}')
    expect(expandEnvString('${PATH}', 'env.P', { approved: ['PATH'], env: winEnv, caseInsensitiveLookup: true }).value).toBe('C:\\Windows')
  })
})

describe('expandMcpConfigEnv', () => {
  it('expands command, args, env, url and header values, and returns a copy', () => {
    const config = {
      transport: 'stdio' as const,
      command: '${HOME}/bin/server',
      args: ['--token', '${GITHUB_TOKEN}', '--path=${PATH}'],
      env: { GITHUB_TOKEN: '${GITHUB_TOKEN}', DATA: '${HOME}/data' },
      url: 'http://localhost:${MY_SERVER_PORT}/mcp',
      headers: { 'X-Home': '${HOME}' },
    }
    const original = JSON.parse(JSON.stringify(config))
    const { config: out, issues } = expandMcpConfigEnv(config, { approved: DEFAULT_MCP_APPROVED_ENV_VARS, env })
    expect(out).toEqual({
      transport: 'stdio',
      command: '/home/ada/bin/server',
      args: ['--token', '${GITHUB_TOKEN}', '--path=/usr/bin:/bin'],
      env: { GITHUB_TOKEN: '${GITHUB_TOKEN}', DATA: '/home/ada/data' },
      url: 'http://localhost:${MY_SERVER_PORT}/mcp',
      headers: { 'X-Home': '/home/ada' },
    })
    expect(issues).toEqual([
      { variable: 'MY_SERVER_PORT', reason: 'not-approved', field: 'url' },
      { variable: 'GITHUB_TOKEN', reason: 'not-approved', field: 'args[1]' },
      { variable: 'GITHUB_TOKEN', reason: 'not-approved', field: 'env.GITHUB_TOKEN' },
    ])
    expect(config).toEqual(original)
  })

  it('expands a secret once the user approves it', () => {
    const { config, issues } = expandMcpConfigEnv(
      { env: { GITHUB_TOKEN: '${GITHUB_TOKEN}' } },
      { approved: [...DEFAULT_MCP_APPROVED_ENV_VARS, 'GITHUB_TOKEN'], env },
    )
    expect(config.env).toEqual({ GITHUB_TOKEN: 'ghp_secret' })
    expect(issues).toEqual([])
  })

  it('expands nothing with an empty list', () => {
    const { config, issues } = expandMcpConfigEnv({ command: '${HOME}/x' }, { approved: [], env })
    expect(config.command).toBe('${HOME}/x')
    expect(issues.map((i) => i.variable)).toEqual(['HOME'])
  })
})

describe('findMcpEnvReferences', () => {
  it('lists every reference with whether it is approved, without reading values', () => {
    expect(findMcpEnvReferences(
      { command: '${HOME}/s', env: { T: '${GITHUB_TOKEN}' }, headers: { A: 'x ${API_KEY:-none}' } },
      ['HOME'],
    )).toEqual([
      { variable: 'HOME', field: 'command', approved: true },
      { variable: 'GITHUB_TOKEN', field: 'env.T', approved: false },
      { variable: 'API_KEY', field: 'headers.A', approved: false },
    ])
  })
})

describe('describeMcpEnvIssues', () => {
  it('names the variables, fields and the Settings location, never a value', () => {
    const message = describeMcpEnvIssues('github', [
      { variable: 'GITHUB_TOKEN', reason: 'not-approved', field: 'env.GITHUB_TOKEN' },
      { variable: 'GITHUB_TOKEN', reason: 'not-approved', field: 'args[1]' },
      { variable: 'XDG_DATA_HOME', reason: 'not-set', field: 'env.DATA' },
    ])
    expect(message).toBe(
      'Source "github" refers to ${GITHUB_TOKEN} (env.GITHUB_TOKEN, args[1]), which is not on the approved list for MCP config variables, so it was not expanded. ' +
      'To use it, approve GITHUB_TOKEN in Settings > Permissions > MCP config variables. ' +
      'Source "github" refers to ${XDG_DATA_HOME} (env.DATA), approved but not set in the app\'s environment, so it was not expanded.',
    )
  })

  it('uses the plural for several variables', () => {
    expect(describeMcpEnvIssues('s', [
      { variable: 'A', reason: 'not-approved', field: 'env.A' },
      { variable: 'B', reason: 'not-approved', field: 'env.B' },
    ])).toContain('which are not on the approved list for MCP config variables, so they were not expanded. To use them, approve A, B in')
  })
})

describe('getMcpApprovedEnvVars / setMcpApprovedEnvVars', () => {
  it('starts from the default list, round-trips through config.json, refuses invalid names and resets', () => {
    const configDir = mkdtempSync(join(tmpdir(), 'nexgile-mcp-env-'))
    const storage = pathToFileURL(join(import.meta.dir, '..', 'storage.ts')).href
    const run = Bun.spawnSync([
      process.execPath,
      '--eval',
      `import { writeFileSync, readFileSync } from 'fs'
       import { getMcpApprovedEnvVars, getMcpApprovedEnvVarSettings, setMcpApprovedEnvVars } from '${storage}'
       const file = ${JSON.stringify(join(configDir, 'config.json'))}
       writeFileSync(file, JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null }))
       const first = getMcpApprovedEnvVarSettings()
       console.log(JSON.stringify({ isDefault: first.isDefault, hasHome: first.variables.includes('HOME'), same: JSON.stringify(first.variables) === JSON.stringify(first.defaults) }))
       console.log(JSON.stringify(setMcpApprovedEnvVars([' HOME ', 'home', 'GITHUB_TOKEN', 'MY_*'])))
       console.log(JSON.stringify(JSON.parse(readFileSync(file, 'utf8')).mcpApprovedEnvVars))
       try { setMcpApprovedEnvVars(['HOME', '*']); console.log('saved') } catch (e) { console.log('error: ' + e.message) }
       console.log(JSON.stringify(getMcpApprovedEnvVars()))
       console.log(JSON.stringify(setMcpApprovedEnvVars([]).variables))
       const reset = setMcpApprovedEnvVars(null)
       console.log(JSON.stringify({ isDefault: reset.isDefault, key: 'mcpApprovedEnvVars' in JSON.parse(readFileSync(file, 'utf8')) }))`,
    ], { env: { ...process.env, NEXGILE_CONFIG_DIR: configDir }, stdout: 'pipe', stderr: 'pipe' })
    if (run.exitCode !== 0) throw new Error(`subprocess failed (exit ${run.exitCode})\n${run.stderr.toString()}`)
    const lines = run.stdout.toString().trim().split('\n')
    expect(lines[0]).toBe('{"isDefault":true,"hasHome":true,"same":true}')
    expect(JSON.parse(lines[1]!)).toMatchObject({ variables: ['HOME', 'GITHUB_TOKEN', 'MY_*'], isDefault: false })
    expect(lines[2]).toBe('["HOME","GITHUB_TOKEN","MY_*"]')
    expect(lines[3]).toMatch(/^error: Invalid variable name: "\*": a lone "\*"/)
    expect(lines[4]).toBe('["HOME","GITHUB_TOKEN","MY_*"]')
    expect(lines[5]).toBe('[]')
    expect(lines[6]).toBe('{"isDefault":true,"key":false}')
  })
})
