/**
 * AUT-3: what happens in a repository of the made-up GitLab, Azure DevOps and Bitbucket besides its pull requests, by hand or from an end-to-end test:
 * a pipeline ends, a release, a deployment, an issue, a label, a comment below an issue. The host shows it as its real one does
 * (`fake-repository-news.ts`); whether it also tells its webhooks is up to the host. The made-up GitHub has pages of its own (`fake-github/news.ts`).
 */
import type { MadeUpEnd, MadeUpPerson, RepositoryNews } from '../../apps/platform-api/test/fakes/fake-repository-news.ts'
import { BadCommand, need, type Input } from './made-up-server.ts'

export const NEWS_TAKES =
  'what: "run" with branch?, name?, result?: "passed" | "failed" | "stopped" | "running"; "release" with tag, title?, text?; "deployment" with environment, result?, branch?; "issue" with title, text?, labels?; "label" with issue: <number>, label, off?: true; "comment" with issue: <number>, text; by?: <name> } what happens there besides pull requests, for the starts of tasks'

export interface NewsAt {
  news: RepositoryNews
  branch: string
  shaOf(branch: string): string | null | undefined
  person(name: string): MadeUpPerson
}
export type MadeNews = { what: 'run' | 'release' | 'deployment' | 'issue' | 'label' | 'comment'; id: number | string; result: MadeUpEnd | null }

const ENDS: readonly MadeUpEnd[] = ['passed', 'failed', 'stopped', 'running']
export function makeNews({ news, branch: main, shaOf, person }: NewsAt, i: Input): MadeNews {
  const by = person(String(i.by ?? 'mia'))
  const result = (i.result ?? 'passed') as MadeUpEnd
  if (!ENDS.includes(result)) throw new BadCommand(`result is one of ${ENDS.join(', ')}`)
  const branch = String(i.branch ?? main)
  const run = (as: MadeUpEnd) => news.run({ branch, sha: need(shaOf(branch), `the branch ${branch}`), by, result: as, ...(i.name ? { name: String(i.name) } : {}) })
  const issue = () => need(news.issues.find((one) => one.iid === i.issue), `the issue ${i.issue}`).iid
  switch (i.what) {
    case 'run': return { what: 'run', id: run(result).id, result }
    case 'release': return { what: 'release', id: news.release({ tag: String(need(i.tag, 'tag')), by, ...(i.title ? { name: String(i.title) } : {}), text: String(i.text ?? '') }).tag, result: null }
    case 'deployment': return { what: 'deployment', id: news.deploy({ environment: String(need(i.environment, 'environment')), run: run('passed'), result }).id, result }
    case 'issue': return { what: 'issue', id: news.issue({ title: String(need(i.title, 'title')), by, text: String(i.text ?? ''), labels: (i.labels ?? []).map(String) }).iid, result: null }
    case 'label': {
      news.label(issue(), String(need(i.label, 'label')), by, i.off === true ? 'remove' : 'add')
      return { what: 'label', id: issue(), result: null }
    }
    case 'comment': return { what: 'comment', id: news.say(issue(), String(need(i.text, 'text')), by), result: null }
    default: throw new BadCommand('what is run, release, deployment, issue, label or comment')
  }
}
