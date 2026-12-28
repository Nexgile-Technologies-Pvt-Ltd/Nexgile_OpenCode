/** The test of a connection to SharePoint (CNX-1, #2009): with the account of the person who tests it, whether each site that the settings name opens, and the folder for files. */
import { type ConnectionTest, notAsked, saidNo, saidYes, type TestAsked } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { HttpWay, type HttpWayOptions } from '../http/way.ts'
import { aboutSignIn, oldOf, orFailure, signInAt, TEST_MS, testOverHttp } from '../test-over-http.ts'
import { FolderFiles, Libraries } from './files.ts'
import { Graph } from './graph.ts'
import { SharePointSettingsSchema } from './settings.ts'

const SITES_AT_ONCE = 4

export async function testSharePoint(options: HttpWayOptions, { signal, ...asked }: TestAsked): Promise<ConnectionTest> {
  const way = new HttpWay(SharePointSettingsSchema, options)
  const known = await orFailure(way.lookedUp({ ...asked, forPerson: null }))
  if (known instanceof CallFailure) return notAsked(known)
  const { sites, url, files } = known.settings
  return testOverHttp({
    system: `the system "${asked.connection}"`,
    address: `${url.replace(/\/+$/, '')}/sites/root`,
    fetch: options.fetch ?? globalThis.fetch,
    lacksPerson: asked.forPerson === null,
    async look(uses, door) {
      const closed: string[] = []
      const outcome = await way.run('read', { ...asked, uses, timeoutMs: TEST_MS }, async (system) => {
        const graph = new Graph(system)
        const left = [...sites]
        const next = async (): Promise<void> => {
          for (let site = left.shift(); site !== undefined; site = left.shift()) if (!(await graph.opens(site))) closed.push(site)
        }
        await Promise.all(Array.from({ length: SITES_AT_ONCE }, next))
        // whether it may write there is seen only by writing
        if (files && closed.length === 0) await (await FolderFiles.open(system, graph, new Libraries(() => new Date()), '', { changes: false })).opens()
        return { kind: 'done', output: null, at: '', version: null, more: false, notes: [] }
      }, signal)
      const failure = outcome.kind === 'done' ? null : outcome
      const inOrder = sites.filter((site) => closed.includes(site))
      const canRead = failure
        ? saidNo(failure)
        : inOrder.length > 0
          ? saidNo({ code: 'no_site', message: `Your account cannot open ${inOrder.map((site) => `"${site}"`).join(', ')}: the address is not right, or you have no right there.` })
          : saidYes(`Your account can open ${sites.length === 1 ? 'the site' : `all ${sites.length} sites`}${files ? ' and the folder for files' : ''}.`, { count: sites.length })
      return (failure && aboutSignIn(failure)) ?? { signIn: signInAt(door, { isIn: failure === null }), canRead }
    },
    old: () => oldOf(way.lookedUp(asked)),
  }, signal)
}
