/** MCH-9: a made-up company behind its proxy (`company.ts`) with a connected machine in it (`machine.ts`), which is this computer. */
import { Company } from './company.ts'
import { expect, type TestOrg } from './fixtures.ts'
import { DEV_GH_HOST } from './golden.ts'
import { OwnMachine } from './machine.ts'
import { stack } from './stack.ts'
import { asOwner } from './workspace.ts'

/** Where the models of the stack are for the company. */
export const MODELS = 'models.company.test'

/** The names lead to the servers of the stack: the machine finds none of them without the proxy. */
export async function companyWithMachine(): Promise<{ company: Company; machine: OwnMachine }> {
  const [web, github] = [new URL(stack.web), new URL(stack.fakeGithub)]
  const company = await new Company({
    [web.host]: { port: Number(web.port) },
    [DEV_GH_HOST]: { to: `https://localhost:${DEV_GH_HOST.split(':')[1]}` },
    [`host.docker.internal:${github.port}`]: { port: Number(github.port) },
    [`${MODELS}:443`]: { to: stack.fakeLlm },
  }).open()
  return { company, machine: await OwnMachine.make({ server: stack.web, name: 'build-01', proxy: company.proxy, certificates: company.certificates }) }
}

/** Connects the machine without the page, and waits until it takes work. The workspaces of the organisation may reach the company's models. */
export async function connect(org: TestOrg, machine: OwnMachine): Promise<void> {
  const params = { orgId: org.id }
  await asOwner(org, client => client.call('orgs.egress.set', { params, body: { allowedHosts: [MODELS] } }))
  const { key } = await asOwner(org, client => client.call('machines.keys.create', { params, body: {} }))
  await machine.type('pair', key, '--no-service')
  machine.start()
  await expect.poll(async () => (await asOwner(org, client => client.call('machines.list', { params }))).items[0]?.isReady, { timeout: 60_000 }).toBe(true)
}
