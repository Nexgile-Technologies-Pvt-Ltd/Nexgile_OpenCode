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

  /** What a log line could talk somebody into, behind the words that were written down. */
  const withRoot = (readCommands: string[], check: (runs: (command: string) => boolean) => void) => {
    const root = mkdtempSync(join(tmpdir(), 'aut6-'))
    try {
      const config = permissionsConfigCache.getMergedConfig({ workspaceRootPath: root, readCommands })
      check((command) => isReadOnlyBashCommandWithConfig(command, config))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
  const NAMED = ['kubectl logs', 'aws logs filter-log-events', 'shopctl logs', 'logcli query', 'journalctl -u']

  it.each([
    'kubectl logs checkout --server=https://elsewhere.test', 'kubectl logs checkout --server elsewhere', 'kubectl logs checkout -s elsewhere', 'kubectl logs checkout -selsewhere', 'kubectl logs checkout -fs elsewhere', 'kubectl logs -s=elsewhere checkout',
    'kubectl logs checkout --kubeconfig=ops/kube.yaml', 'kubectl logs checkout --kubeconfig ops/kube.yaml', 'kubectl logs checkout "--kubeconfig=ops/kube.yaml"', "kubectl logs checkout '--kubeconfig' x", 'kubectl logs checkout --kube\\config x',
    'kubectl logs checkout --kuberc x', 'kubectl logs checkout --profile=cpu --profile-output=x', 'kubectl logs checkout --cache-dir=x',
    'aws logs filter-log-events --endpoint-url https://elsewhere.test', 'aws logs filter-log-events --endpoint-url=elsewhere.test:443', 'aws logs filter-log-events --endpoi 10.0.0.1', 'aws logs filter-log-events --filter-pattern file:///etc/passwd', 'aws logs filter-log-events --cli-input-json fileb://x',
    'logcli query --addr=https://elsewhere.test x', 'logcli query --addr elsewhere.test x', 'logcli query --part-path-prefix=/tmp/x x', 'logcli query --org-id=1 --proxy-url http://elsewhere.test x',
    'journalctl -u checkout --vacuum-size=1', 'journalctl -u checkout --rotate',
    'shopctl logs --config x', 'shopctl logs --config=x', 'shopctl logs -config x', 'shopctl logs --conf x', 'shopctl logs --plugin-dir x', 'shopctl logs --flags-file x', 'shopctl logs --exec x', 'shopctl logs --pager=x', 'shopctl logs --post-renderer x',
    'shopctl logs --output=/tmp/x', 'shopctl logs --output x.txt', 'shopctl logs -o /tmp/x', 'shopctl logs -o/tmp/x', 'shopctl logs --out-file x', 'shopctl logs --save x', 'shopctl logs --delete', 'shopctl logs --silence checkout',
    'shopctl logs --host 2130706433', 'shopctl logs --host [::1]', 'shopctl logs --host someone@elsewhere', 'shopctl logs -H elsewhere.test', 'shopctl logs -Hhttps://elsewhere.test', 'shopctl logs https://elsewhere.test', 'shopctl logs @x',
    'shopctl logs checkout | shopctl logs --config x',
  ])('%s is no reading', (command) => withRoot(NAMED, (runs) => expect(runs(command)).toBe(false)))

  it.each([
    'kubectl logs checkout -n shop --since=1h --tail 200 -c app', 'kubectl logs -l app=checkout --all-containers --prefix -f', 'kubectl logs checkout -p | kubectl logs checkout -', 'kubectl logs checkout --context prod --timestamps', 'kubectl get pods -A -o jsonpath={.items[*].metadata.name}',
    'kubectl get pods -o custom-columns=NAME:.metadata.name', 'kubectl get pods -l tier=shop -ojson', 'kubectl get -f deploy/service.yaml', 'kubectl get -fservice.yaml', 'kubectl get pods -nshop',
    'aws logs filter-log-events --log-group-name /shop/checkout --filter-pattern ERROR --start-time 1766890000000 --output json --region eu-central-1',
    "logcli query --since=1h --limit=200 -o raw '{app=\"checkout\"} |= \"error\"'", 'journalctl -u checkout --since "02:58" --no-pager -n 100',
    'shopctl logs --host web-1 --url /checkout --server checkout --format=json --output json -o wide', 'shopctl logs --container app --service checkout --env production --level error', 'shopctl logs --filter "url=https://shop.test/pay"',
  ])('%s reads', (command) => withRoot([...NAMED, 'kubectl get'], (runs) => expect(runs(command)).toBe(true)))

  it('what somebody wrote down is theirs, also another settings file; only that one', () => {
    withRoot(['kubectl --kubeconfig ops/logs.yaml logs', 'shopctl --config ops/shop.toml logs'], (runs) => {
      expect(['kubectl --kubeconfig ops/logs.yaml logs checkout', 'shopctl --config ops/shop.toml logs --since 1h'].map(runs)).toEqual([true, true])
      expect(['kubectl --kubeconfig ops/other.yaml logs checkout', 'kubectl --kubeconfig ops/logs.yaml logs checkout --kubeconfig x', 'shopctl --config ops/shop.toml logs --config x'].map(runs)).toEqual([false, false, false])
    })
  })
})
