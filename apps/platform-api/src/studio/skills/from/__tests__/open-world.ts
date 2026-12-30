/** The people of `skills-world.ts`, and repositories that everybody can read on made-up Git hosts, real ones behind `git http-backend` (BLD-7). */
import { expect } from 'bun:test'
import { StudioSkill, StudioSkillAddresses, StudioSkillNewer, StudioSkillsFound, StudioSkillsTaken, StudioSkillsTogether, type StudioSkillAddressesNew, type StudioSkillsTake, type StudioSkillTakeNewer } from '@nexgile/platform-client'
import { createFakeNetwork } from '../../../../../test/fakes/fake-network.ts'
import { OPEN_HOSTS, OpenRepositories } from '../../../../../test/fakes/open-repositories.ts'
import { serveSources, type SourceServer } from '../../../../../test/fakes/source-server.ts'
import type { Person } from '../../../../../test/helpers/two-orgs.ts'
import { skillsWorld, textOf, type Folder, type SkillsWorld } from '../../__tests__/skills-world.ts'
import { setOpenGitRulesForTests, skillsEnv } from '../../env.ts'
import { lookAtSources } from '../jobs.ts'

type Answer = Awaited<ReturnType<SkillsWorld['create']>>
/** A server of a company, of which nobody knows what it is. */
export const OWN_HOST = 'git.acme.test'
export const MIT = 'MIT License\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\n'
export const below = (folder: string, files: Folder): Folder => Object.fromEntries(Object.entries(files).map(([path, content]) => [`${folder}/${path}`, content]))
export const skill = (name: string, description = `How ${name} is done.`, body = 'Do it well.\n'): string => textOf(name, description, body)

type Taken = StudioSkillsTaken['skills'][number]

export interface OpenWorld extends SkillsWorld {
  hosts: OpenRepositories
  server: SourceServer
  /** Requests at the made-up hosts since the last `forget`, without their addresses. */
  asked(): string[]
  allow(body: Partial<StudioSkillAddressesNew>, who?: Person): Promise<Answer>
  allowed(rule: 'none' | 'list' | 'all', list?: string[]): Promise<StudioSkillAddresses>
  look(address: string, who?: Person): Promise<Answer>
  found(address: string): Promise<StudioSkillsFound>
  takeIn(body: Omit<StudioSkillsTake, 'skills'> & { skills: Array<{ folder: string } & Partial<StudioSkillsTake['skills'][number]>> }, who?: Person): Promise<Answer>
  /** Looks at an address and takes in these folders, or all. */
  takeFrom(address: string, folders?: readonly string[], more?: Partial<StudioSkillsTake>): Promise<[Taken, ...Taken[]]>
  /** One skill from an address, approved. */
  openFrom(address: string, folder: string, name?: string): Promise<StudioSkill>
  together(id: string, who?: Person): Promise<StudioSkillsTogether>
  /** So much later, the job runs until nothing is due. */
  later(hours: number): Promise<{ looked: number; failed: number }>
  newer(id: string, who?: Person): Promise<Answer>
  newerOf(id: string): Promise<StudioSkillNewer>
  takeNewer(id: string, body: Partial<StudioSkillTakeNewer>, who?: Person): Promise<Answer>
}

/** Made-up Git hosts that platform-api asks in place of the internet. */
export async function openHosts(clock: { now: number }): Promise<{ hosts: OpenRepositories; server: SourceServer; close(): Promise<void> }> {
  const net = createFakeNetwork()
  const hosts = new OpenRepositories([...OPEN_HOSTS, OWN_HOST])
  const server = await serveSources([hosts], { now: () => clock.now })
  for (const host of [...OPEN_HOSTS, OWN_HOST]) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  net.route('git.inside.test', { addresses: ['10.1.2.3'], port: server.port })
  setOpenGitRulesForTests({ resolve: net.resolve, fetch: net.fetch })
  return {
    hosts, server,
    async close() {
      setOpenGitRulesForTests(null)
      await server.stop()
      hosts.clean()
    },
  }
}

export async function openWorld(tag: string): Promise<OpenWorld> {
  const s = await skillsWorld(tag)
  const { w, base } = s
  const { editor, admin, viewer } = s.c.members.A
  const { hosts, server, close } = await openHosts(w.clock)
  const ok = <T>(schema: { parse: (value: unknown) => T }, answer: Answer, status = 200): T => {
    expect([answer.status, answer.text.slice(0, 600)]).toEqual([status, expect.any(String)])
    return schema.parse(answer.body)
  }
  const later = 60_000
  const world: OpenWorld = {
    ...s, hosts, server,
    asked: () => server.seen.map(({ method, host, path }) => `${method} ${host}${path.replace(/\?.*/, '')}`),
    async allow(body, who = admin) {
      const { number } = ok(StudioSkillAddresses, await w.call(viewer, 'GET', `${base}/skill-addresses`))
      return w.call(who, 'PUT', `${base}/skill-addresses`, { base: number, rule: 'all', reason: 'For the test.', ...body })
    },
    allowed: async (rule, list = []) => ok(StudioSkillAddresses, await world.allow({ rule, list })),
    look: (address, who = editor) => w.call(who, 'POST', `${base}/skills/look`, { address }),
    found: async (address) => ok(StudioSkillsFound, await world.look(address)),
    takeIn: (body, who = editor) => w.call(who, 'POST', `${base}/skills/take`, { ...body, skills: body.skills.map((one) => ({ title: one.folder.split('/').at(-1) || 'The skill', ...one })) }),
    async takeFrom(address, folders, more = {}) {
      const { repository, ref, commit, skills } = await world.found(address)
      const answer = await world.takeIn({ from: { kind: 'address', address: repository.url! }, ref, commit, skills: skills.filter(({ folder }) => !folders || folders.includes(folder)).map(({ folder }) => ({ folder })), ...more })
      return ok(StudioSkillsTaken, answer).skills as [Taken, ...Taken[]]
    },
    async openFrom(address, folder, name) {
      const [{ id }] = await world.takeFrom(address, [folder], name === undefined ? {} : { skills: [{ folder, title: name, name }] })
      const { shown } = await s.get(id)
      return s.approved(id, 1, [...new Set(shown.notices.map(({ code }) => code))])
    },
    together: async (id, who = viewer) => ok(StudioSkillsTogether, await w.call(who, 'GET', `${base}/skills/${id}/together`)),
    async later(hours) {
      w.clock.now += hours * 3_600_000 + later
      // nobody has to sign in again in between
      const [now, end] = [new Date(w.clock.now), new Date(w.clock.now + 7 * 24 * 3_600_000)]
      await w.t.admin`update user_sessions set last_seen_at = ${now}, idle_expires_at = ${end}, absolute_expires_at = ${end}`
      const env = { ...skillsEnv(w.deps), now: () => w.clock.now }
      return lookAtSources({ env, enabled: () => true })
    },
    newer: (id, who = editor) => w.call(who, 'GET', `${base}/skills/${id}/newer`),
    newerOf: async (id) => ok(StudioSkillNewer, await world.newer(id)),
    async takeNewer(id, body, who = editor) {
      const { base: number, commit } = body.commit && body.base ? { base: body.base, commit: body.commit } : await world.newerOf(id)
      return w.call(who, 'POST', `${base}/skills/${id}/newer`, { base: number, commit, ...body })
    },
    async close() {
      await close()
      await s.close()
    },
  }
  return world
}
