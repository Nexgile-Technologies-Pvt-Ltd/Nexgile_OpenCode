/** AUT-6: a session with limits gets only the secrets that were named for it, and its read-only mode runs the commands that were named, and nothing behind them. */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getExtraCommandEnv, getSecretCommandEnv, ruledOutSecrets, setExtraCommandEnv, setPlainCommandEnv } from '../extra-env.ts'
import { forChat, setRulesOfSessions } from '../../rule-sets/in-force.ts'
import { isReadOnlyBashCommandWithConfig } from '../mode-manager.ts'
import { buildClaudeSubprocessEnv } from '../options.ts'
import { permissionsConfigCache } from '../permissions-config.ts'
import { buildPiSubprocessEnv } from '../pi-agent.ts'
import { inheritSessionLimits, mayHaveSecret, readCommandsOf, setSessionLimits } from '../session-limits.ts'

afterEach(() => {
  setExtraCommandEnv(null)
  setPlainCommandEnv(null)
  setRulesOfSessions(null)
  for (const id of ['s1', 's2', 's3']) setSessionLimits(id, undefined)
})

describe('the secrets of a session', () => {
  const secrets = { LOGS_KEY: 'logs-1234567', DEPLOY_KEY: 'deploy-1234567' } // gitleaks:allow: a test value, not a secret (OPS-05)

  it('are those that were named, in the process of either agent; the variables that are no secrets stay', () => {
    setExtraCommandEnv(() => secrets)
    setPlainCommandEnv(() => ({ REGION: 'eu' }))
    setSessionLimits('s1', { secrets: ['LOGS_KEY'] })
    expect(forChat('s1', getExtraCommandEnv)).toEqual({ REGION: 'eu', LOGS_KEY: 'logs-1234567' }) // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(forChat('s2', getSecretCommandEnv)).toEqual(secrets)
    expect(getExtraCommandEnv()).toEqual({ REGION: 'eu', ...secrets })
    for (const env of [forChat('s1', () => buildClaudeSubprocessEnv()), forChat('s1', () => buildPiSubprocessEnv({} as never))]) {
      expect([env.LOGS_KEY, env.DEPLOY_KEY, env.REGION]).toEqual(['logs-1234567', undefined, 'eu'])
    }
    expect(forChat('s2', () => buildClaudeSubprocessEnv()).DEPLOY_KEY).toBe('deploy-1234567')
  })

  it('are fewer where a set of rules allows fewer, and none when both name others', () => {
    setExtraCommandEnv(() => secrets)
    setSessionLimits('s1', { secrets: ['LOGS_KEY', 'DEPLOY_KEY'] })
    setSessionLimits('s2', { secrets: ['LOGS_KEY'] })
    setRulesOfSessions(() => ({ rules: { secrets: ['DEPLOY_*'] }, saidBy: {} }))
    expect(['s1', 's2', 's3'].map((id) => Object.keys(forChat(id, getSecretCommandEnv)))).toEqual([['DEPLOY_KEY'], [], ['DEPLOY_KEY']])
    // what a process got already is taken away from the next command, by the rules and by the names
    expect(['s1', 's2', 's3', null].map((id) => ruledOutSecrets(['DEPLOY_KEY', 'LOGS_KEY'], id))).toEqual([['LOGS_KEY'], ['DEPLOY_KEY', 'LOGS_KEY'], ['LOGS_KEY'], ['LOGS_KEY']])
    // the chat inside another one counts, and the one around it again after that
    expect(forChat('s2', () => [Object.keys(forChat('s1', getSecretCommandEnv)), Object.keys(getSecretCommandEnv())])).toEqual([['DEPLOY_KEY'], []])
  })

  it('none for an empty list, and no more for a session that this one starts', () => {
    setSessionLimits('s1', { secrets: [] })
    inheritSessionLimits('s1', 's2')
    inheritSessionLimits(undefined, 's3')
    inheritSessionLimits('unknown', 's3')
    expect(['s1', 's2', 's3', undefined].map((id) => mayHaveSecret(id, 'DEPLOY_KEY'))).toEqual([false, false, true, true])
  })
})

describe('commands that only read', () => {
  it('run in the read-only mode by their beginning, alone or in a pipe of such commands, and with nothing of a shell behind them', () => {
    const root = mkdtempSync(join(tmpdir(), 'aut6-'))
    try {
      setSessionLimits('s1', { readCommands: ['./ops/logs --env prod', 'shopctl logs'] })
      const mine = permissionsConfigCache.getMergedConfig({ workspaceRootPath: root, readCommands: readCommandsOf('s1') })
      const others = permissionsConfigCache.getMergedConfig({ workspaceRootPath: root, readCommands: readCommandsOf('s2') })
      const runs = (command: string) => isReadOnlyBashCommandWithConfig(command, mine)
      expect(['./ops/logs --env prod checkout', './ops/logs  --env prod', 'shopctl logs checkout | shopctl logs -'].map(runs)).toEqual([true, true, true])
      expect(['./ops/logs --env production', './ops/logs --env test', 'shopctl delete checkout', 'shopctl logsx', 'xshopctl logs', 'shopctl logs; shopctl delete all', 'shopctl logs && rm -rf x', 'shopctl logs > /tmp/x', 'shopctl logs $(rm x)', 'shopctl logs `rm x`', 'shopctl logs | sh'].map(runs)).toEqual(Array(11).fill(false))
      expect(isReadOnlyBashCommandWithConfig('shopctl logs checkout', others)).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
