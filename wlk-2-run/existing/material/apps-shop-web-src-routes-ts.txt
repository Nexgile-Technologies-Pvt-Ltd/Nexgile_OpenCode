import { Refused } from '../../../packages/common/src/refused.ts'
import { Router } from '../../../packages/common/src/router.ts'
import { goTo } from '../../../packages/pages/src/forms.ts'
import { html } from '../../../packages/pages/src/html.ts'
import type { PageOf } from './pages.ts'
import { accountPage, forgottenPage, newPassword, newPasswordPage, register, registerPage, removeAccount, sendLink, signIn, signInPage, signOut } from './pages/account.ts'
import { basketPage, changeQuantity, changeVoucher } from './pages/basket.ts'
import { browse } from './pages/browse.ts'
import { checkout, orderNow } from './pages/checkout.ts'
import { cancel, newAddress, orderList, orderPage, payAgain, sendBack } from './pages/order.ts'
import { addToBasket, product } from './pages/product.ts'
import type { Services } from './services.ts'
import { show } from './show.ts'
import { visitorOf } from './visitor.ts'

/** A form that was refused goes back to its page, with the reason on top. */
function backWith(error: Refused, request: Request, url: URL): Response {
  const before = new URL(request.headers.get('referer') ?? '/', url)
  before.searchParams.delete('message')
  return goTo(`${before.pathname}${before.search}`, error.message)
}

export function shopRoutes(services: Services): Router {
  const router = new Router()
  const on = (method: 'GET' | 'POST', path: string, page: PageOf): void => {
    router.on(method, path, async asked => {
      const visitor = await visitorOf(asked.request, services)
      try {
        return await page(asked, visitor, services)
      } catch (error) {
        if (!(error instanceof Refused)) throw error
        return method === 'POST' ? backWith(error, asked.request, asked.url) : show(asked.url, visitor, error.status === 404 ? 'Not found' : 'That did not work', html`<p><a href="/">To the first page</a></p>`, error.message, error.status)
      }
    })
  }
  on('GET', '/', browse)
  on('GET', '/products/:id', product)
  on('POST', '/products/:id', addToBasket)
  on('GET', '/basket', basketPage)
  on('POST', '/basket/:id', changeQuantity)
  on('POST', '/basket-voucher', changeVoucher)
  on('GET', '/checkout', checkout)
  on('POST', '/checkout', orderNow)
  on('GET', '/orders', orderList)
  on('GET', '/orders/:id', orderPage)
  on('POST', '/orders/:id/cancel', cancel)
  on('POST', '/orders/:id/address', newAddress)
  on('POST', '/orders/:id/pay', payAgain)
  on('POST', '/orders/:id/return', sendBack)
  on('GET', '/sign-in', signInPage)
  on('POST', '/sign-in', signIn)
  on('GET', '/register', registerPage)
  on('POST', '/register', register)
  on('GET', '/account', accountPage)
  on('POST', '/account/delete', removeAccount)
  on('POST', '/sign-out', signOut)
  on('GET', '/password', forgottenPage)
  on('POST', '/password', sendLink)
  on('GET', '/password/new', newPasswordPage)
  on('POST', '/password/new', newPassword)
  return router
}
