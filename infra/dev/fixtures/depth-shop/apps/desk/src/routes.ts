import type { Neighbour } from '../../../packages/common/src/neighbour.ts'
import { Refused } from '../../../packages/common/src/refused.ts'
import { Router } from '../../../packages/common/src/router.ts'
import { goTo, typed } from '../../../packages/pages/src/forms.ts'
import { html, type Html } from '../../../packages/pages/src/html.ts'
import { page } from '../../../packages/pages/src/layout.ts'
import { colleagueOf, signedInCookie } from './colleague.ts'
import type { DeskPage } from './pages.ts'
import { find } from './pages/find.ts'
import { messagesPage } from './pages/messages.ts'
import { deskOrder, parcelIsHere } from './pages/order.ts'
import { saveStock, stockPage } from './pages/stock.ts'

const MENU = [['Find an order', '/'], ['Stock', '/stock'], ['Messages', '/messages']] as const

const signInForm: Html = html`<form method="post" action="/sign-in"><label>Your name <input name="name" required></label><label>Code of the desk <input name="code" type="password" required></label><button>Sign in</button></form>`

export function deskRoutes(services: { orders: Neighbour; catalogue: Neighbour; accounts: Neighbour }): Router {
  const router = new Router()
  const on = (method: 'GET' | 'POST', path: string, does: DeskPage): void => {
    router.on(method, path, async ({ request, url, params }) => {
      const colleague = colleagueOf(request)
      const message = url.searchParams.get('message')
      if (!colleague) return page({ title: 'Customer service', menu: [], message, body: signInForm }, 401)
      const show = (title: string, body: Html): Response => page({ title, menu: MENU, message, body })
      try {
        return await does({ url, params, form: method === 'POST' ? await typed(request) : {} }, { ...services, asColleague: { 'x-colleague': colleague }, show })
      } catch (error) {
        if (!(error instanceof Refused)) throw error
        return page({ title: 'That did not work', menu: MENU, message: error.message, body: html`<p><a href="/">To the first page</a></p>` }, error.status)
      }
    })
  }
  on('GET', '/', find)
  on('GET', '/orders/:id', deskOrder)
  on('POST', '/returns/:id', parcelIsHere)
  on('GET', '/stock', stockPage)
  on('POST', '/stock/:id', saveStock)
  on('GET', '/messages', messagesPage)
  return router.on('POST', '/sign-in', async ({ request }) => {
    const { name, code } = await typed(request)
    try {
      return goTo('/', undefined, signedInCookie(name ?? '', code ?? ''))
    } catch (error) {
      if (error instanceof Refused) return goTo('/', error.message)
      throw error
    }
  })
}
