/** What a browser does in a sign-in, for tests: it keeps cookies by their path and host for as long as they last, and follows redirects. */
export interface Visit {
  url: string
  status: number
  text: string
  headers: Headers
  /** Every address on the way, the first and the last one too. */
  way: string[]
}

interface Cookie {
  host: string
  name: string
  value: string
  path: string
  secure: boolean
  /** Null: until the browser is closed. */
  endsAt: number | null
}

/** A browser drops a cookie whose name and value are longer. */
const LONGEST_COOKIE = 4096

export class TestBrowser {
  private cookies: Cookie[] = []
  /** Every `Set-Cookie` line, as it came. */
  readonly lines: string[] = []

  /** `now`: the time for this browser, for a test with a clock of its own. */
  constructor(
    private readonly headers: Record<string, string> = {},
    private readonly now: () => number = Date.now,
  ) {}

  cookiesFor(address: string): string {
    const url = new URL(address)
    this.cookies = this.cookies.filter(({ endsAt }) => endsAt === null || endsAt > this.now())
    return this.cookies
      .filter(({ host, path, secure }) => host === url.host && (url.pathname === path || url.pathname.startsWith(path.endsWith('/') ? path : `${path}/`)) && (!secure || url.protocol === 'https:'))
      .map(({ name, value }) => `${name}=${value}`)
      .join('; ')
  }

  async send(address: string, init: RequestInit = {}): Promise<Response> {
    const url = new URL(address)
    const cookie = this.cookiesFor(address)
    const response = await fetch(address, { ...init, redirect: 'manual', headers: { ...this.headers, ...(cookie ? { cookie } : {}), ...(init.headers as Record<string, string>) } })
    for (const line of response.headers.getSetCookie()) {
      this.lines.push(line)
      const [pair = '', ...attributes] = line.split(';').map((part) => part.trim())
      const name = pair.slice(0, pair.indexOf('='))
      const attribute = (wanted: string) => attributes.find((one) => one.toLowerCase().startsWith(`${wanted}=`))?.slice(wanted.length + 1)
      const path = attribute('path') ?? '/'
      const lasts = attribute('max-age')
      if (pair.length > LONGEST_COOKIE) continue
      this.cookies = this.cookies.filter((one) => !(one.host === url.host && one.name === name && one.path === path))
      if (lasts !== '0') this.cookies.push({ host: url.host, name, value: pair.slice(pair.indexOf('=') + 1), path, secure: attributes.includes('Secure'), endsAt: lasts === undefined ? null : this.now() + Number(lasts) * 1000 })
    }
    return response
  }

  /** Opens a page. `until` stops the way before an address is opened. */
  async open(address: string, until: (address: string) => boolean = () => false): Promise<Visit> {
    const way = [address]
    for (let url = address; ; ) {
      const response = await this.send(url)
      const to = response.headers.get('location')
      if (to === null) return { url, status: response.status, text: await response.text(), headers: response.headers, way }
      await response.body?.cancel()
      url = new URL(to, url).toString()
      way.push(url)
      if (until(url)) return { url, status: response.status, text: '', headers: response.headers, way }
      if (way.length > 20) throw new Error(`The way does not end: ${way.join('\n')}`)
    }
  }
}
