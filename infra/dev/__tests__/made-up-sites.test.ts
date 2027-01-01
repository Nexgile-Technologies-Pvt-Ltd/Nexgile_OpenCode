import { expect, test } from 'bun:test'
import { searchUrlOf, searchUrlProblem } from '@nexgile/shared/specs/agent-web'
import { answerAsSite, MADE_UP_SEARCH } from '../made-up-sites.ts'

const ask = async (url: string) => {
  const answer = answerAsSite(new Request(url, { headers: { host: new URL(url).host } }))
  return { status: answer.status, text: await answer.text() }
}

test('the search is one that platform-api takes in development, and leads to a page that is there', async () => {
  expect(searchUrlProblem(MADE_UP_SEARCH, { allowHttp: true })).toBeNull()
  const { status, text } = await ask(searchUrlOf(MADE_UP_SEARCH, 'contrast & <b>text</b>'))
  expect(status).toBe(200)
  expect(text).toContain('<title>contrast &amp; &lt;b&gt;text&lt;/b&gt; at Contoso Search</title>')
  const [first] = [...text.matchAll(/<h2><a href="([^"]+)"/g)].map(match => match[1]!)
  expect((await ask(first!)).text).toContain('4.5 to 1')
})

test('it asks a robot for a captcha, and another name or path is not there', async () => {
  expect((await ask(searchUrlOf(MADE_UP_SEARCH, 'a robot'))).text).toContain('captcha')
  expect((await ask('http://guide.fabrikam.test/other')).status).toBe(404)
  for (const url of ['http://example.com/', 'http://constructor/', 'http://search.contoso.test:8080/html/?q=a']) expect((await ask(url)).status).toBe(502)
})
