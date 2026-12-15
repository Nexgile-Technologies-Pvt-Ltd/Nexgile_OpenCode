import { describe, expect, test } from 'bun:test'
import { KubectlControl, parseEnviron, type CommandRunner, type KubeTarget } from '../driver/control.ts'
import { loweredCap, planL4, wakeOffsets } from '../scenarios/L4-wake-storm.ts'

const TARGET: KubeTarget = { namespace: 'nexgile-platform-api', deployment: 'platform-api', container: 'platform-api', runnerNamespace: 'nexgile-runners', workspaceLabel: 'nexgile.workspace' }

/** A kubectl that answers from `answers` (first matching prefix) and records every command. */
function fakeRunner(answers: Array<[string, { status: number; output: string }]>) {
  const calls: string[] = []
  const run: CommandRunner = (argv) => {
    const line = argv.join(' ')
    calls.push(line)
    for (const [prefix, answer] of answers) if (line.includes(prefix)) return answer
    return { status: 0, output: '' }
  }
  return { run, calls }
}

describe('L4 plan', () => {
  test('beta scale: 100 workspaces in 60 s, half admitted at the lowered cap', () => {
    expect(planL4(1)).toEqual({ workspaces: 100, wakeWindowSeconds: 60, capAdmits: 50, capRefuses: 50 })
  })

  test('a smaller scale keeps the rate: 5 workspaces in 3 s', () => {
    expect(planL4(0.05)).toEqual({ workspaces: 5, wakeWindowSeconds: 3, capAdmits: 2, capRefuses: 3 })
    expect(planL4(0.001).workspaces).toBe(1)
    expect(planL4(0.001).capRefuses).toBe(1)
  })

  test('wakes are spread evenly over the window, the first at once', () => {
    expect(wakeOffsets(4, 60_000)).toEqual([0, 15_000, 30_000, 45_000])
    expect(wakeOffsets(1, 60_000)).toEqual([0])
  })

  test('the lowered cap is what the rest holds plus the admitted half, never 0', () => {
    expect(loweredCap(3, 2)).toBe(5)
    expect(loweredCap(0, 0)).toBe(1)
  })
})

describe('stack control', () => {
  test('parseEnviron reads a /proc environ, values with = kept whole', () => {
    expect(parseEnviron('A=1\0DATABASE_URL=postgres://u:p@h/db?x=y\0\0EMPTY=\0')).toEqual({ A: '1', DATABASE_URL: 'postgres://u:p@h/db?x=y', EMPTY: '' })
  })

  test('staging: the cap is set on the deployment, rolled out, and put back as it was', async () => {
    const { run, calls } = fakeRunner([['jsonpath={.spec.template', { status: 0, output: '32' }]])
    const control = new KubectlControl(TARGET, undefined, run)
    const log: string[] = []
    await control.setCap(7, (l) => log.push(l))
    await control.restoreCap((l) => log.push(l))
    expect(calls).toEqual([
      expect.stringContaining('kubectl -n nexgile-platform-api get deployment/platform-api -o jsonpath='),
      'kubectl -n nexgile-platform-api set env deployment/platform-api -c platform-api PLATFORM_MAX_RUNNING_RUNNERS=7',
      'kubectl -n nexgile-platform-api rollout status deployment/platform-api --timeout=10m',
      'kubectl -n nexgile-platform-api set env deployment/platform-api -c platform-api PLATFORM_MAX_RUNNING_RUNNERS=32',
      'kubectl -n nexgile-platform-api rollout status deployment/platform-api --timeout=10m',
    ])
    expect(log).toHaveLength(2)
  })

  test('staging: a cap the deployment did not set is removed again, and restoring twice does nothing more', async () => {
    const { run, calls } = fakeRunner([['jsonpath={.spec.template', { status: 0, output: '' }]])
    const control = new KubectlControl(TARGET, undefined, run)
    await control.setCap(3, () => {})
    await control.restoreCap(() => {})
    await control.restoreCap(() => {})
    expect(calls.filter((c) => c.includes('set env'))).toEqual([
      'kubectl -n nexgile-platform-api set env deployment/platform-api -c platform-api PLATFORM_MAX_RUNNING_RUNNERS=3',
      'kubectl -n nexgile-platform-api set env deployment/platform-api -c platform-api PLATFORM_MAX_RUNNING_RUNNERS-',
    ])
  })

  test('staging: killing an API instance deletes one pod without grace', async () => {
    const { run, calls } = fakeRunner([['get pods', { status: 0, output: 'pod/platform-api-a\npod/platform-api-b' }]])
    const at = await new KubectlControl(TARGET, undefined, run).killApiInstance(() => {})
    expect(at).toBeGreaterThan(0)
    expect(calls[1]).toBe('kubectl -n nexgile-platform-api delete pod/platform-api-a --grace-period=0 --force --wait=false')
  })

  test('staging: killing a runner host needs the operator\'s command, then runs it for the node of the first runner', async () => {
    const { run } = fakeRunner([])
    await expect(new KubectlControl(TARGET, undefined, run).killRunnerHost(['w1'], () => {})).rejects.toThrow('NEXGILE_LOAD_KILL_HOST_COMMAND')

    const fake = fakeRunner([['get pods', { status: 0, output: 'node-a\nnode-b\nnode-a\n' }]])
    const killed = await new KubectlControl(TARGET, 'stop-host {node}', fake.run).killRunnerHost(['w1', 'w2', 'w3'], () => {})
    expect(killed.runners).toBe(2)
    expect(fake.calls[0]).toContain("nexgile.workspace in (w1,w2,w3)")
    expect(fake.calls[1]).toBe('sh -c stop-host node-a')
  })

  test('staging: a node name that is not a DNS name is not put in a shell command', async () => {
    const fake = fakeRunner([['get pods', { status: 0, output: 'a;rm -rf /\n' }]])
    await expect(new KubectlControl(TARGET, 'stop-host {node}', fake.run).killRunnerHost(['w1'], () => {})).rejects.toThrow('not a DNS name')
    expect(fake.calls).toHaveLength(1)
  })

  test('staging: a failing kubectl says what failed', async () => {
    const { run } = fakeRunner([['get deployment', { status: 1, output: 'error: You must be logged in to the server (Unauthorized)' }]])
    await expect(new KubectlControl(TARGET, undefined, run).setCap(3, () => {})).rejects.toThrow('Unauthorized')
  })
})
