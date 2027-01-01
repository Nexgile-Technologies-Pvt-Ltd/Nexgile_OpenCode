/**
 * The abuse sources (OPS-13 step 6): RUN-09's `egress.decision` lines as the real gateway writes them (the fixture was
 * recorded from `bun run apps/cloud-runner/src/egress-gateway.ts` with curl through it), the Docker source against a
 * recorded `docker` (container lists, `inspect`, `stats`, `logs`), and the fake source's failure switch.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AbuseSourceError, DockerAbuseSource, FakeAbuseSource, parseEgressLine, type DockerExec } from '../source.ts'

const WS = '01970000-0000-7000-8000-00000000e9e9'
const ORG = '01970000-0000-7000-8000-00000000a001'
const WS2 = '01970000-0000-7000-8000-00000000e9ea'
const ORG2 = '01970000-0000-7000-8000-00000000b001'
const GATEWAY_LOG = readFileSync(join(import.meta.dir, 'fixtures', 'egress-gateway.log'), 'utf8')

describe('parseEgressLine', () => {
  test("reads the real gateway's JSON lines and skips its other events", () => {
    const decisions = GATEWAY_LOG.split('\n').map(parseEgressLine).filter((d) => d !== null)
    expect(decisions.map((d) => [d.workspaceId, d.host, d.port, d.allowed])).toEqual([
      [WS, 'xmr-eu1.nanopool.org', 14444, false],
      [WS, '203.0.113.9', 3333, false],
      [WS, 'mx.example.org', 25, false],
    ])
    expect(decisions[0]!.at.toISOString()).toBe('2026-11-30T20:06:41.750Z')
  })

  test('reads the text layout of RUN-09 tests and the browse listener, and normalises the host', () => {
    expect(parseEgressLine(`2026-11-30T12:00:00.000Z INFO  egress.decision {"host":"Pool.Example.","port":443,"allowed":true,"kind":"connect","workspaceId":"${WS}"}`)).toEqual({
      at: new Date('2026-11-30T12:00:00.000Z'),
      workspaceId: WS,
      host: 'pool.example',
      port: 443,
      allowed: true,
    })
    const browse = JSON.stringify({ ts: '2026-11-30T12:00:01.000Z', msg: 'egress.decision', event: 'egress.decision', workspace_id: WS, fields: { listener: 'browse', host: '[2001:db8::1]', port: 80, allowed: false, reason: 'address', kind: 'http', workspaceId: WS } })
    expect(parseEgressLine(browse)).toMatchObject({ host: '2001:db8::1', port: 80, allowed: false })
  })

  test('anything else is null: other events, broken JSON, a missing or bad field, a workspace that is not an id', () => {
    const line = (fields: Record<string, unknown>, extra: Record<string, unknown> = {}) => JSON.stringify({ ts: '2026-11-30T12:00:00.000Z', msg: 'egress.decision', event: 'egress.decision', workspace_id: null, fields, ...extra })
    const good = { host: 'a.example', port: 443, allowed: true, workspaceId: WS }
    expect(parseEgressLine(line(good))).not.toBeNull()
    for (const bad of [
      line(good, { msg: 'egress.closed', event: 'egress.closed' }),
      line({ ...good, workspaceId: 'unknown' }),
      line({ ...good, port: 0 }),
      line({ ...good, port: 70000 }),
      line({ ...good, allowed: 'yes' }),
      line({ ...good, host: '' }),
      line(good, { ts: 'yesterday' }),
      '{"msg":"egress.decision", broken',
      'egress.decision but not a line of the gateway',
      '',
    ]) {
      expect([bad.slice(0, 60), parseEgressLine(bad)]).toEqual([bad.slice(0, 60), null])
    }
    // The line's own workspace_id stands in when the fields have none
    expect(parseEgressLine(line({ host: 'a.example', port: 443, allowed: true }, { workspace_id: WS }))?.workspaceId).toBe(WS)
  })
})

/** A recorded `docker`: answers by the command, and records each call. */
function recordedDocker(answers: { runners?: string; inspect?: string; stats?: string; gateways?: string; logs?: Record<string, { code?: number; stdout?: string; stderr?: string }>; fail?: string }) {
  const calls: string[][] = []
  const exec: DockerExec = async (args) => {
    calls.push(args)
    const joined = args.join(' ')
    if (answers.fail && joined.startsWith(answers.fail)) return { code: 1, stdout: '', stderr: 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock.' }
    if (joined.includes('label=nexgile.instance')) return { code: 0, stdout: answers.runners ?? '', stderr: '' }
    if (joined.includes('label=nexgile.egress.workspace')) return { code: 0, stdout: answers.gateways ?? '', stderr: '' }
    if (args[0] === 'container' && args[1] === 'inspect') return { code: 0, stdout: answers.inspect ?? '', stderr: '' }
    if (args[0] === 'stats') return { code: 0, stdout: answers.stats ?? '', stderr: '' }
    if (args[0] === 'logs') {
      const a = answers.logs?.[args[3]!] ?? { code: 1, stderr: `Error response from daemon: No such container: ${args[3]}` }
      return { code: a.code ?? 0, stdout: a.stdout ?? '', stderr: a.stderr ?? '' }
    }
    return { code: 1, stdout: '', stderr: `unexpected docker ${joined}` }
  }
  return { exec, calls }
}

const RUNNERS = [
  `nexgile-runner-r1\trunning\t${ORG}\t${WS}`,
  `nexgile-runner-r2\trunning\t${ORG2}\t${WS2}`,
  `nexgile-runner-r0\texited\t${ORG}\t${WS}`,
  `someone-else\trunning\tnot-an-id\talso-not`,
].join('\n')

describe('DockerAbuseSource', () => {
  test('CPU as a share of each running runner’s --cpus limit (the host’s CPUs without one), kept as history', async () => {
    const d = recordedDocker({
      runners: RUNNERS,
      inspect: '/nexgile-runner-r1\t2000000000\n/nexgile-runner-r2\t0\n',
      stats: 'nexgile-runner-r1\t190.00%\nnexgile-runner-r2\t50.5%\n',
    })
    let now = Date.parse('2026-11-30T12:00:00.000Z')
    const source = new DockerAbuseSource({ exec: d.exec, now: () => now, hostCpus: 4, historyMinutes: 30 })
    const first = await source.runnerCpu(new Date(0))
    expect(first.map((s) => [s.orgId, s.workspaceId, s.cpuRatio])).toEqual([
      [ORG, WS, 0.95],
      [ORG2, WS2, 0.12625],
    ])
    // Only running runners PLT-07 labelled are asked about, by name, with an argument array
    expect(d.calls[1]).toEqual(['container', 'inspect', '--format', '{{.Name}}\t{{.HostConfig.NanoCpus}}', 'nexgile-runner-r1', 'nexgile-runner-r2'])
    expect(d.calls[2]).toEqual(['stats', '--no-stream', '--format', '{{.Name}}\t{{.CPUPerc}}', 'nexgile-runner-r1', 'nexgile-runner-r2'])
    now += 20 * 60_000
    expect((await source.runnerCpu(new Date(0))).length).toBe(4)
    // Each read adds the samples of that moment; `since` leaves out the older ones
    now += 5 * 60_000
    expect((await source.runnerCpu(new Date(now - 60_000))).map((s) => s.at.getTime())).toEqual([now, now])
    // Samples older than the history (30 minutes here) are dropped: the reads at +20 and +25 minutes stay
    now += 25 * 60_000
    const kept = await source.runnerCpu(new Date(0))
    expect(kept.length).toBe(6)
    expect(kept.every((s) => s.at.getTime() >= now - 30 * 60_000)).toBe(true)
  })

  test('no running runner: no inspect, no stats', async () => {
    const d = recordedDocker({ runners: `nexgile-runner-r0\texited\t${ORG}\t${WS}\n` })
    expect(await new DockerAbuseSource({ exec: d.exec }).runnerCpu(new Date(0))).toEqual([])
    expect(d.calls.length).toBe(1)
  })

  test("egress decisions from each gateway's logs since the time asked, with the organisation from the runners' labels", async () => {
    const otherWorkspaceLine = GATEWAY_LOG.split('\n')[1]!.replaceAll(WS, WS2)
    const d = recordedDocker({
      runners: RUNNERS,
      gateways: `nexgile-egress-${WS}\t${WS}\nnexgile-egress-${WS2}\t${WS2}\nnexgile-egress-gone\t01970000-0000-7000-8000-00000000dead\n`,
      logs: {
        [`nexgile-egress-${WS}`]: { stdout: GATEWAY_LOG },
        // A gateway speaks for its own workspace only
        [`nexgile-egress-${WS2}`]: { stdout: `${GATEWAY_LOG.split('\n')[1]}\n`, stderr: `${otherWorkspaceLine}\n` },
      },
    })
    const since = new Date('2026-11-30T20:00:00.000Z')
    const events = await new DockerAbuseSource({ exec: d.exec }).egressEvents(since)
    expect(events.map((e) => [e.orgId, e.workspaceId, e.host, e.port, e.allowed]).sort()).toEqual([
      [ORG, WS, '203.0.113.9', 3333, false],
      [ORG, WS, 'mx.example.org', 25, false],
      [ORG, WS, 'xmr-eu1.nanopool.org', 14444, false],
      [ORG2, WS2, 'xmr-eu1.nanopool.org', 14444, false],
    ])
    expect(d.calls.filter((c) => c[0] === 'logs').map((c) => c.slice(0, 3))).toEqual([
      ['logs', '--since', since.toISOString()],
      ['logs', '--since', since.toISOString()],
      ['logs', '--since', since.toISOString()],
    ])
    // Lines older than `since` (the daemon's --since is per second) are dropped
    expect(await new DockerAbuseSource({ exec: d.exec }).egressEvents(new Date('2026-11-30T20:06:41.755Z'))).toHaveLength(2)
  })

  test('a gateway or a runner that is just being removed does not hide the others', async () => {
    const removed = recordedDocker({
      runners: RUNNERS,
      gateways: `nexgile-egress-${WS2}\t${WS2}\nnexgile-egress-${WS}\t${WS}\n`,
      logs: {
        [`nexgile-egress-${WS2}`]: { code: 1, stderr: 'Error response from daemon: can not get logs from container which is dead or marked for removal' },
        [`nexgile-egress-${WS}`]: { stdout: GATEWAY_LOG },
      },
    })
    expect(await new DockerAbuseSource({ exec: removed.exec }).egressEvents(new Date('2026-11-30T20:00:00.000Z'))).toHaveLength(3)

    // `docker stats` ends without an answer when one of its containers goes away; the second list does not have it any more
    const now = Date.parse('2026-11-30T12:00:00.000Z')
    const left = recordedDocker({ runners: RUNNERS.split('\n')[0], inspect: '/nexgile-runner-r1\t2000000000', stats: 'nexgile-runner-r1\t150.00%' })
    let first = true
    const exec: DockerExec = async (args, timeoutMs) => {
      if (args[0] !== 'stats' || !first) return left.exec(args, timeoutMs)
      first = false
      return { code: 1, stdout: '', stderr: 'EOF' }
    }
    expect((await new DockerAbuseSource({ exec, now: () => now }).runnerCpu(new Date(0))).map((s) => [s.workspaceId, s.cpuRatio])).toEqual([[WS, 0.75]])
  })

  test('a daemon that does not answer throws AbuseSourceError, so the detector acts on nothing', async () => {
    const down = recordedDocker({ fail: 'container ls' })
    const source = new DockerAbuseSource({ exec: down.exec })
    await expect(source.runnerCpu(new Date(0))).rejects.toBeInstanceOf(AbuseSourceError)
    await expect(source.egressEvents(new Date(0))).rejects.toThrow('Cannot connect to the Docker daemon')
    const logsDown = recordedDocker({ runners: RUNNERS, gateways: `nexgile-egress-${WS}\t${WS}\n`, logs: { [`nexgile-egress-${WS}`]: { code: 1, stderr: 'permission denied' } } })
    await expect(new DockerAbuseSource({ exec: logsDown.exec }).egressEvents(new Date(0))).rejects.toThrow('docker logs failed (exit 1): permission denied')
  })
})

describe('FakeAbuseSource', () => {
  test('recorded samples since a time, and a failure switch for both reads or one', async () => {
    const at = (m: number) => new Date(Date.parse('2026-11-30T12:00:00.000Z') + m * 60_000)
    const f = new FakeAbuseSource({
      cpu: [{ orgId: ORG, workspaceId: WS, at: at(10), cpuRatio: 1 }, { orgId: ORG, workspaceId: WS, at: at(0), cpuRatio: 0.5 }],
      egress: [{ orgId: ORG, workspaceId: WS, at: at(5), host: 'a.example', port: 443, allowed: true }],
    })
    expect((await f.runnerCpu(at(0))).map((s) => s.cpuRatio)).toEqual([0.5, 1])
    expect(await f.egressEvents(at(6))).toEqual([])
    f.fail()
    await expect(f.runnerCpu(at(0))).rejects.toThrow('set to fail')
    await expect(f.egressEvents(at(0))).rejects.toThrow('set to fail')
    f.fail(new Error('egress only'), 'egress')
    expect(await f.runnerCpu(at(0))).toHaveLength(2)
    await expect(f.egressEvents(at(0))).rejects.toThrow('egress only')
    f.recover()
    expect(await f.egressEvents(at(0))).toHaveLength(1)
  })
})
