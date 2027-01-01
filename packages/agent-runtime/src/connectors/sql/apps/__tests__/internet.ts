/** The made-up systems at the addresses that the real ones have, so that a connection with the settings of a company reaches them. */
type At = Readonly<Record<string, string>>

/** `at`: where the made-up one answers for each host, such as `{ 'fabrikam.my.salesforce.com': 'http://127.0.0.1:4160/…' }`. Any other host is not there. */
export const internetOf = (at: At, seen: string[] = []): ((input: string | URL | Request, init?: RequestInit) => Promise<Response>) => async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  const base = at[url.hostname]
  if (base === undefined || url.protocol !== 'https:') throw Object.assign(new Error(`Nobody answers at ${url.origin}.`), { code: 'ENOTFOUND' })
  seen.push(`${init?.method ?? 'GET'} ${url.hostname}${url.pathname}${decodeURIComponent(url.search)}`)
  const answer = await fetch(`${base}${url.pathname}${url.search}`, init)
  const { status, headers } = answer
  const text = await answer.text()
  // the address of the next page is one of the real system
  const said = Object.entries(at).reduce((all, [host, own]) => all.replaceAll(own, `https://${host}`), text)
  return new Response([204, 304].includes(status) ? null : said, { status, headers: [...headers].filter(([name]) => !['content-length', 'content-encoding', 'transfer-encoding'].includes(name)) })
}
