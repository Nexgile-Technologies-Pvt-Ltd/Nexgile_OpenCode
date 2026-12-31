/**
 * MCH-9 (#2334): the network of the workspaces on this machine. Each has one of its own without a way out but its gateway (RUN-09's, from the runner image,
 * `infra/runner/security/docker-egress.ts`). What it lets through is what the organisation allows, less what the machine's administrator takes away; an address
 * in the company's network only where the administrator opened it (`Settings.network`). The way to Nexgile is the workspace's own socket (./doors.ts).
 */
import { DOOR_SOCKET, startWorkspaceEgress, stopWorkspaceEgress, workspaceEgressPorts, type EgressOnMachine } from '../../../infra/runner/security/docker-egress.ts'
import { DEV_HOST, DEV_HOST_PORTS } from '../../cloud-runner/src/egress-allow-list.ts'
import { dockerCall, HEALTH_PORT, RPC_PORT, type DockerEgress, type DockerExec } from '../../platform-api/src/modules/runners/providers/docker.ts'
import { SOCKET, type Doors } from './doors.ts'
import type { CompanyProxy, Settings } from './settings.ts'

/** The network through which the gateways go out. */
export const OUTSIDE = 'nexgile-machine'

if (SOCKET !== DOOR_SOCKET) throw new Error('the door has two names')

/** What the machine's administrator says, as the gateway reads it. */
export function gatewayVariables({ network }: Pick<Settings, 'network'>, proxy: CompanyProxy | null): Array<[string, string]> {
  return [
    ...(network.only ? [['NEXGILE_EGRESS_MACHINE_ONLY', network.only.join(',')] as [string, string]] : []),
    ['NEXGILE_EGRESS_MACHINE_NETWORKS', network.reach.join(',')],
    ...(proxy ? [['NEXGILE_EGRESS_UPSTREAM', proxy.url] as [string, string], ['NEXGILE_EGRESS_UPSTREAM_DIRECT', proxy.noProxy] as [string, string]] : []),
  ]
}

/** Containers there cannot speak to each other: one workspace's gateway is no way for another one. */
export async function outsideNetwork(exec: DockerExec, labels: Readonly<Record<string, string>>): Promise<void> {
  if ((await dockerCall(exec, ['network', 'inspect', '--format', '{{.Name}}', OUTSIDE], { ok: ['not_found'] })).kind === null) return
  const said = Object.entries(labels).flatMap(([k, v]) => ['--label', `${k}=${v}`])
  await dockerCall(exec, ['network', 'create', '--opt', 'com.docker.network.bridge.enable_icc=false', '--label', 'nexgile.managed=1', ...said, OUTSIDE], { ok: ['exists'] })
}

export function machineEgress(o: { exec: DockerExec; labels: Readonly<Record<string, string>>; doors: Doors; settings: Settings; proxy: CompanyProxy | null }): DockerEgress {
  const env = gatewayVariables(o.settings, o.proxy)
  return {
    async start(asked) {
      await outsideNetwork(o.exec, o.labels)
      const onMachine: EgressOnMachine = { labels: o.labels, door: o.doors.open(asked.workspaceId), env }
      // the made-up Git servers and the model of a developer's computer
      const near = asked.env.NEXGILE_ENV === 'development' ? DEV_HOST_PORTS.map((port) => `${DEV_HOST}:${port}`) : []
      const { network, runnerEnv } = await startWorkspaceEgress({
        workspaceId: asked.workspaceId,
        image: asked.image,
        externalNetwork: asked.externalNetwork,
        env: { ...asked.env, NEXGILE_EGRESS_ALLOWED_DOMAINS: [asked.env.NEXGILE_EGRESS_ALLOWED_DOMAINS ?? '', ...near].filter(Boolean).join(',') },
        platformUrl: asked.platformUrl,
        publish: { runnerHost: asked.runnerHost, ports: [asked.runnerPorts.rpc, asked.runnerPorts.health].map((runnerPort) => ({ hostPort: 0, runnerPort })) },
        onMachine,
      })
      return { network, runnerEnv: { ...runnerEnv } }
    },
    async stop(workspaceId) {
      await stopWorkspaceEgress(workspaceId)
      o.doors.close(workspaceId)
    },
    ports: (workspaceId) => workspaceEgressPorts(workspaceId, { rpc: RPC_PORT, health: HEALTH_PORT }),
  }
}
