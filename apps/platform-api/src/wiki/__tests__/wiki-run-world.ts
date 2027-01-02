/** A wiki with nothing around it: a database, one repository in memory, and a model that a test can stop, break and count. */
import type { Logger } from '../../observability/logger.ts'
import { madeUpWiki } from '../../../../../infra/dev/made-up-wiki.ts'
import { platformTestDb, type PlatformTestDb } from '../../../test/helpers/platform-db.ts'
import { gitBlobSha } from '../../specs/repo-sync/git-host.ts'
import { InMemoryGitHostClient } from '../../specs/repo-sync/__tests__/memory-host.ts'
import { LINES_RE, linesOf, printOf, rangesIn } from '../lines.ts'
import { ModelRefused, type ModelAnswer, type WikiModel, type WikiModels } from '../model.ts'
import type { Question } from '../prompts.ts'
import { workOn, type WikiRunEnv } from '../run.ts'
import * as store from '../store.ts'
import { pageOf } from '../text.ts'

export interface Asked extends Question {
  kind: 'plan' | 'page' | 'again' | 'check'
}
export const kindOf = ({ instructions, message }: Question): Asked['kind'] =>
  instructions.startsWith('You plan') ? 'plan' : instructions.startsWith('You check') ? 'check' : message.includes('This is the page as it stands') ? 'again' : 'page'

export const USD = 0.01

/** The model of a test: it answers as the made-up one of the local stack, notes what it was asked, and can be stopped or broken. */
export function testModel() {
  const asked: Asked[] = []
  const model = {
    /** What the model says in place of the made-up one; undefined: that one. */
    answer: (_: Asked): string | Error | undefined | Promise<string | Error | undefined> => undefined,
    mostUsd: USD * 2,
    usd: USD,
    isThere: true,
    /** What a second question with more room can cost together with the first one, for a model that only thought. */
    thinksFor: null as number | null,
    /** The files that a rule of the organisation keeps from models. */
    leavesOut: (_path: string): boolean => false,
  }
  const wikiModel: WikiModel = {
    name: 'made-up',
    mostUsd: () => model.mostUsd,
    leavesOut: (path) => model.leavesOut(path),
    async ask(question, { signal, mayCost }): Promise<ModelAnswer> {
      const one = { ...question, kind: kindOf(question) }
      asked.push(one)
      const said = await model.answer(one)
      if (signal.aborted) throw new ModelRefused('busy', true, 0)
      if (said instanceof Error) throw said
      if (model.thinksFor !== null && !(await mayCost!(model.thinksFor))) throw new ModelRefused('answer', false, model.usd, null, true)
      return { text: said ?? madeUpWiki(question)!, usd: model.usd, tokensIn: 100, tokensOut: 20, isCut: false }
    },
  }
  const models: WikiModels = { of: async () => (model.isThere ? wikiModel : null), names: async () => (model.isThere ? ['made-up'] : []) }
  return { asked, model, models }
}

export async function wikiRunWorld() {
  const t: PlatformTestDb = await platformTestDb()
  const clock = { now: Date.parse('2027-01-10T09:00:00Z') }
  const lines: string[] = []
  const log = { info: (message: string, fields: object) => void lines.push(JSON.stringify({ message, ...fields })), warn: (message: string, fields: object) => void lines.push(JSON.stringify({ message, ...fields })) } as unknown as Logger
  const { asked, model, models } = testModel()
  const hosts = new Map<string, InMemoryGitHostClient>()
  const env: WikiRunEnv = {
    db: t.db,
    now: () => clock.now,
    log,
    host: (_, { gitRepositoryId }) => hosts.get(gitRepositoryId)!,
    isHostOn: () => true,
    models,
  }

  const [orgId, installation, person] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await t.admin`insert into organizations (id, slug, name) values (${orgId}, 'wiki-tests', 'Wiki tests')`
  await t.admin`insert into users (id, primary_email, display_name) values (${person}, 'eddie@acme.test', 'Eddie Editor')`
  await t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${orgId}, 'github', '1', 'northwind', 'Organization', 'all', '{}'::jsonb, null, now(), now())`

  let count = 0
  /** A connected repository with its wiki, not written yet. */
  async function repository(files: Record<string, string | Uint8Array>, opts: { branch?: string | null } = {}) {
    const id = Bun.randomUUIDv7()
    const host = new InMemoryGitHostClient('main', files)
    hosts.set(id, host)
    const name = `northwind/shop-${++count}`
    await t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
      values (${id}, ${orgId}, ${installation}, 'github', ${String(count)}, ${name}, ${opts.branch === undefined ? 'main' : opts.branch}, true, ${`https://github.com/${name}`}, ${`https://github.com/${name}.git`}, now(), now())`
    await tx((org) => store.makeWiki(org, id, { userId: null, isAutomatic: false, language: 'en' }))
    return { id, host }
  }
  const tx = <T,>(run: Parameters<typeof t.db.withOrg<T>>[1]): Promise<T> => t.db.withOrg(orgId, run, { name: 'test' })

  const open = async (repositoryId: string, kind: store.RunKind = 'first'): Promise<string> => (await tx((org) => store.openRun(org, repositoryId, kind, null, new Date(clock.now)))).id
  /** Works on a run until it ends; the time that it waits passes at once. */
  async function finish(runId: string, over: Partial<WikiRunEnv> = {}): Promise<store.RunRow> {
    for (let slice = 0; slice < 60; slice++) {
      const end = await workOn({ ...env, ...over }, orgId, runId, new AbortController().signal)
      if (!end.goesOn) break
      clock.now = Math.max(clock.now, end.at.getTime())
    }
    return (await tx((org) => store.runById(org, runId)))!
  }
  const write = async (repositoryId: string, kind: store.RunKind = 'first', over: Partial<WikiRunEnv> = {}) => finish(await open(repositoryId, kind), over)

  /** The pages as they are read: their text with the lines behind it. */
  async function pages(repositoryId: string) {
    return tx(async (org) => {
      const rows = await store.pagesOf(org, repositoryId)
      const sections = await store.sectionsOf(org, rows.map((row) => row.id))
      return rows.map((row) => {
        const own = sections.filter((section) => section.pageId === row.id)
        return { ...row, sections: own, text: pageOf(own.filter((section) => !section.isRemoved).map(({ heading, body }) => ({ heading, text: body }))) }
      })
    })
  }
  const wiki = (repositoryId: string) => tx((org) => store.wikiById(org, repositoryId)) as Promise<store.WikiRow>
  /** A person writes one part of a page, as the page does it. */
  async function byHand(repositoryId: string, slug: string, heading: string, body: string, isRemoved = false) {
    const page = (await pages(repositoryId)).find((one) => one.slug === slug)!
    const host = hosts.get(repositoryId)!
    const linesIn = (text: string) =>
      [...text.matchAll(LINES_RE)].flatMap(([, inner]) => rangesIn(inner!)).map((range) => {
        const file = host.fileAt('main', range.path)!
        return { ...range, blob: gitBlobSha(file), print: printOf(linesOf(file), range) }
      })
    await tx(async (org) => {
      await store.putSections(org, page.id, page.sections.map((s, position) => ({
        id: s.id, position, heading: s.heading, lines: s.heading === heading ? linesIn(body) : s.lines, body: s.heading === heading ? body : s.body, byHand: s.byHand || s.heading === heading, writtenBy: s.heading === heading ? person : s.writtenBy,
        writtenAt: s.writtenAt, isRemoved: s.isRemoved || (s.heading === heading && isRemoved), look: null,
      })))
      await store.pageChanged(org, page.id, { commit: page.commit, at: new Date(clock.now), isWritten: true, hasNewText: true })
    })
  }
  return { t, env, clock, lines, asked, model, orgId, person, tx, repository, open, finish, write, pages, wiki, byHand, workOn: (runId: string, signal = new AbortController().signal, over: Partial<WikiRunEnv> = {}) => workOn({ ...env, ...over }, orgId, runId, signal), close: () => t.drop() }
}
export type WikiRunWorld = Awaited<ReturnType<typeof wikiRunWorld>>
