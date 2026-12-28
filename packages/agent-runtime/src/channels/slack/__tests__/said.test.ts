/** What people write in Slack, as they read it themselves. */
import { describe, expect, test } from 'bun:test'
import { namedPeople, saidOf } from '../said.ts'

const BOT = 'U0BOT'
const NAMES = new Map([['U0MIA', 'Mia <M.>']])

describe('a text of Slack', () => {
  test.each<[string, string, string]>([
    ['the bot, wherever it is named', '<@U0BOT> was it paid?', 'was it paid?'],
    ['the bot in the middle, with its name', 'hey <@U0BOT|agents>, was it paid?', 'hey  , was it paid?'],
    ['somebody whom we know, and somebody whom we do not', '<@U0MIA> and <@W0ELSE> and <@U0OLD|ben>', '@Mia <M.> and @somebody and @ben'],
    ['a channel', 'see <#C123|finance> and <#C124>', 'see #finance and #a channel'],
    ['everybody', '<!here> <!channel> <!subteam^S1|@finance> <!date^1392734382^{date}|18 February 2014>', '@here @channel @finance 18 February 2014'],
    ['an address', '<https://acme.test/a?b=1&amp;c=2>', 'https://acme.test/a?b=1&c=2'],
    ['an address with words', '<https://acme.test/a|the rules>', 'the rules (https://acme.test/a)'],
    ['an address that Slack has found itself', '<http://acme.test|acme.test>', 'http://acme.test'],
    ['an email address', '<mailto:mia@acme.test|mia@acme.test>', 'mia@acme.test'],
    ['the three signs that Slack writes in another way', '1 &lt; 2 &amp;&amp; 3 &gt; 2', '1 < 2 && 3 > 2'],
    ['somebody who writes such a sign', '&amp;lt;b&amp;gt; &amp;amp;', '&lt;b&gt; &amp;'],
    ['signs that are no link', 'a &lt;b&gt; c', 'a <b> c'],
    ['many lines and other scripts', '<@U0BOT>  שלום  \n• Größe\u00a05 € 🙂 ', 'שלום\n• Größe 5 € 🙂'],
    ['nothing', '<@U0BOT>', ''],
  ])('%s', (_, text, expected) => {
    expect(saidOf(text, BOT, NAMES)).toBe(expected)
  })

  test('whom it names, each once, without the bot', () => {
    expect(namedPeople('<@U0MIA> <@U0BOT> <@U0MIA|mia> <@W0ELSE> <#C1|x> U0OTHER', BOT)).toEqual(['U0MIA', 'W0ELSE'])
  })
})
