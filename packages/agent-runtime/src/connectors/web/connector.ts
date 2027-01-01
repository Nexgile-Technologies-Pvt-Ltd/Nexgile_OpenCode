/**
 * The web as a connection (CNX-10): a search with the service that the area names, a question that it answers with its sources (APP-4), one page
 * as a source, and a browser in a sealed box. All of them reach only the sites that the area allows and the package too, and nobody signs in anywhere. (docs/agents/web.md)
 *
 * What stands on a page comes from outside: anybody can have written it. So no page has a version that somebody could approve, and none is given
 * to a decision.
 */
import { DAY_USED_UP, type ToolConnector } from '../../contracts/index.ts'
import { createDocumentReader, type DocumentReader } from '../../documents/index.ts'
import { type Fetch, type LookUp, overHttpsProxy, type Reach } from '../../http/index.ts'
import type { DayLimitsHeard } from '../app/index.ts'
import { CallFailure } from '../failure.ts'
import { HttpWay, type HttpWayOptions } from '../http/way.ts'
import { outputSchemaOf } from '../output.ts'
import { browse, type WebBrowser } from './browser.ts'
import { filledOf, textOf, webOperationOf } from './operation.ts'
import { Pages } from './page.ts'
import { askWeb, noSite, search } from './search.ts'
import { NAME_OF_SEARCH, WebWaySchema } from './settings.ts'
import { allowedSites } from './sites.ts'
import { testWeb } from './test.ts'
import { wishedOf } from './wished.ts'

export interface WebConnectorOptions extends HttpWayOptions {
  reader?: DocumentReader
  /** The area reads Excel, PowerPoint, emails and more too (FIL-3). */
  readsEveryKind?(areaId: string): boolean
  /** How the program reaches the internet: what its proxy finds, and, for a test, the names of the made-up web. */
  reach?: Pick<Reach, 'isOpen' | 'isOverProxy'>
  lookUp?: LookUp
  /** For a test of a package: the pages that stand in it, and nothing else. */
  pagesFor?(areaId: string, connection: string): { fetch: Fetch; lookUp: LookUp }
  /** Where the browser of this connection runs. Null: there is none here, and the sentence says why. */
  browserFor?(areaId: string, connection: string): WebBrowser | { why: string }
  /** Hears when the plan of the search is used up, and when it searches again. */
  dayLimits?: DayLimitsHeard
}

export function createWebConnector({ reader = createDocumentReader(), readsEveryKind = () => false, reach = { isOpen: false, isOverProxy: (host) => overHttpsProxy(host) }, lookUp, pagesFor, browserFor, dayLimits, ...options }: WebConnectorOptions): ToolConnector & Required<Pick<ToolConnector, 'test'>> {
  const way = new HttpWay(WebWaySchema, options)
  const { now = () => new Date(), fetch = globalThis.fetch } = options
  const pages = new Pages({ reach, reader, wayFor: (areaId, connection) => pagesFor?.(areaId, connection) ?? { fetch, ...(lookUp && { lookUp }) } })

  return {
    kind: 'web',
    test: (asked) => testWeb(options, asked),
    async read(call, outer) {
      const operation = webOperationOf(call.operation)
      const schema = outputSchemaOf(call.outputSchema)
      const begun = performance.now()
      let searched: string | null = null
      const outcome = await way.run('read', call, async (system) => {
        // anybody can write on a page, so none of it decides anything
        if (call.onlyPages !== undefined) throw new CallFailure('refused', 'no_documents', 'Pages of the web can explain something, and decide nothing: nobody of the company has approved them.')
        const { settings, signal } = system
        const allowed = allowedSites(settings, operation.sites ?? null)
        if (allowed.sites?.length === 0) throw noSite()
        const at = now()
        if ('search' in operation || 'ask_web' in operation) {
          searched = settings.search === undefined ? null : NAME_OF_SEARCH[settings.search]
          const asked = { ...wishedOf(operation, settings, call, at), allowed, schema, at }
          if ('ask_web' in operation) return askWeb(system, textOf('The question', operation.ask_web, call), asked)
          return search(system, textOf('What is searched', operation.search, call), { ...asked, ...(operation.finds && { finds: operation.finds }), ...(operation.limit !== undefined && { limit: operation.limit }) })
        }
        if ('page' in operation) {
          const about = operation.about === undefined ? undefined : filledOf('What of the page is wanted', operation.about, call)
          return pages.read({
            address: textOf('The address of the page', operation.page, call), about: typeof about === 'string' && about.trim() !== '' ? about : null, limit: operation.limit,
            allowed, inside: settings.inside ?? [], schema, everyKind: readsEveryKind(call.areaId), of: call, at, system: system.name,
          }, signal, Math.max(0, call.timeoutMs / 2 - (performance.now() - begun)))
        }
        const browser = settings.browser ? browserFor?.(call.areaId, call.connection) : { why: 'An administrator of the area has not switched on the browser for this connection. A page can still be read by its address.' }
        if (!browser || 'why' in browser) throw new CallFailure('not_sent', 'no_browser', browser?.why ?? 'There is no browser here. A page can still be read by its address.')
        return browse(browser, {
          address: textOf('The address of the page', operation.browse, call), steps: operation.steps === undefined ? undefined : filledOf('What the browser does', operation.steps, call),
          allowed, forms: settings.forms ?? [], inside: settings.inside ?? [], language: settings.language ?? null, of: { areaId: call.areaId, connection: call.connection, ...(call.from && { from: call.from }) }, schema, at, system: system.name, withinMs: call.timeoutMs - (performance.now() - begun),
        }, signal)
      }, outer)
      // a page says nothing about the plan of the search, and a search that was not sent was told before
      if (searched !== null && outcome.kind === 'done') await dayLimits?.works(call.areaId, call.connection)
      else if (searched !== null && outcome.kind === 'refused' && outcome.code === DAY_USED_UP) await dayLimits?.usedUp(call.areaId, call.connection, searched)
      return outcome
    },
    write(call) {
      webOperationOf(call.operation)
      return Promise.resolve({ kind: 'refused', code: 'read_only', message: 'The web is only read. Nothing is changed there from here.' })
    },
  }
}

