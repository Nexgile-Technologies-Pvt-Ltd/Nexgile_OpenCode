/**
 * The browser comes back to this computer after somebody has agreed on the page of a service (OAuth 2.0, for a program on the computer of a person: RFC 8252).
 * A service that sends people only to an address with https cannot reach it. Then the browser shows a page that does not open, and its address is all that is needed.
 */
import { createServer } from 'node:http'
import { NobodyThere, type Terminal } from './terminal.ts'
import { CannotSignIn } from './cannot-sign-in.ts'

export async function comeBack({ terminal, redirect, state, url }: { terminal: Terminal; redirect: string; state: string; url: string }): Promise<string> {
  const { hostname, port, pathname, protocol } = new URL(redirect)
  const isHere = protocol === 'http:' && ['localhost', '127.0.0.1'].includes(hostname)
  let came: (address: string) => void = () => {}
  const back = new Promise<string>((resolve) => { came = resolve })
  const server = createServer((request, response) => {
    const address = new URL(request.url ?? '/', redirect)
    const isIt = address.pathname === pathname && address.searchParams.get('state') === state
    response.writeHead(isIt ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
    response.end(`<!doctype html><title>Nexgile check</title><p>${isIt ? 'You can close this page and go back to the terminal.' : 'There is nothing here.'}</p>`)
    if (isIt) came(address.href)
  })
  if (isHere) {
    await new Promise<void>((resolve, reject) => {
      server.once('error', () => reject(new CannotSignIn(`Another program answers at ${redirect} already. End it, or name another address with --redirect.`)))
      server.listen(Number(port || 80), '127.0.0.1', resolve)
    })
  }
  try {
    terminal.say('Open this page in a browser, sign in with the account for tests, and agree:')
    terminal.say(`  ${url}`)
    for (;;) {
      const typed = terminal.ask('When the browser shows a page that does not open, paste its address here. Else just wait:')
      const address = isHere ? await Promise.race([back, typed]) : await typed
      // the question stays open when the browser was faster
      typed.catch(() => {})
      const code = codeIn(address, state)
      if (typeof code === 'object') return code.code
      terminal.say(code)
    }
  } catch (error) {
    if (error instanceof NobodyThere && isHere && !process.stdin.isTTY) return (codeIn(await back, state) as { code: string }).code
    throw error
  } finally {
    server.close()
    server.closeAllConnections()
    terminal.leave()
  }
}

function codeIn(address: string, state: string): { code: string } | string {
  if (!URL.canParse(address)) return 'This is no address. It begins with http.'
  const { searchParams: said } = new URL(address)
  if (said.get('state') !== state) return 'This address is not from this sign-in. Open the page once more.'
  const error = said.get('error')
  if (error !== null) throw new CannotSignIn(`The service says no (${error.slice(0, 200)}). ${(said.get('error_description') ?? '').slice(0, 500)}`.trim())
  const code = said.get('code')
  return code === null || code === '' ? 'There is no code in this address.' : { code }
}
