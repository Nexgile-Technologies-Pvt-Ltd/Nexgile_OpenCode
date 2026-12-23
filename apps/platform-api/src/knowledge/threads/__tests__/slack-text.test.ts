/** SRC-13 (#916): Slack's own form of a text as Markdown (https://docs.slack.dev/messaging/formatting-message-text). */
import { describe, expect, test } from 'bun:test'
import { mentionedIn, slackParts } from '../slack/text.ts'

const names: Record<string, string> = { U0MIA: 'Mia', W0ADAM: 'Adam' }
/** With `@Name` where somebody is mentioned. */
const markdown = (text: string) => slackParts(text, (key) => ({ key, name: names[key] ?? '' })).map((p) => (typeof p === 'string' ? p : `@{${p.mention.name || p.mention.key}}`)).join('')

test('bold, italic and struck words', () => {
  for (const [slack, md] of [
    ['*Decision:* half up', '**Decision:** half up'],
    ['_perhaps_ and ~never~', '_perhaps_ and ~~never~~'],
    ['*_both_*', '**_both_**'],
    ['(*yes*), *no*.', '(**yes**), **no**.'],
    ['2*3*4 = 24', '2*3*4 = 24'],
    ['* a * b', '* a * b'],
    ['a*b* c', 'a*b* c'],
    ['*over\nlines*', '*over\nlines*'],
  ]) expect([slack, markdown(slack!)]).toEqual([slack, md!])
})

test('lists and quotes', () => {
  expect(markdown('• one\n    ◦ two\n1. three')).toBe('- one\n    - two\n1. three')
  expect(markdown('&gt; as *agreed*\n&gt;&gt; before\nyes, 3 &gt; 2')).toBe('>  as **agreed**\n>>  before\nyes, 3 > 2')
})

describe('links and names', () => {
  test('a link with words, one without, and a mail address', () => {
    expect(markdown('See <https://x.test/a?b=1&amp;c=2|the plan> or <https://x.test>')).toBe('See [the plan](https://x.test/a?b=1&c=2) or <https://x.test>')
    expect(markdown('<https://x.test/a|https://x.test/a>')).toBe('<https://x.test/a>')
    expect(markdown('<mailto:a@b.test|a@b.test>')).toBe('a@b.test')
    expect(markdown('*<https://x.test|Plan>*')).toBe('**[Plan](https://x.test)**')
  })
  test('what is no address of the web is its words', () => {
    for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'https://x.test/a) [b](https://evil.test']) expect(markdown(`<${bad}|click [me](x)>`)).toBe('click \\[me\\](x)')
  })
  test('people are parts of their own; channels, groups and dates are words', () => {
    expect(slackParts('Hi <@U0MIA>, and <@W0ADAM|adam>!', (key) => ({ key, name: names[key]! }))).toEqual(['Hi ', { mention: { key: 'U0MIA', name: 'Mia' } }, ', and ', { mention: { key: 'W0ADAM', name: 'Adam' } }, '!'])
    expect(markdown('*<@U0MIA> decides*')).toBe('**@{Mia} decides**')
    expect(markdown('<#C012|payments> <#C013|> <#C014>')).toBe('#payments a channel a channel')
    expect(markdown('<!here> <!channel|@channel> <!subteam^S1|@finance> <!subteam^S2> <!date^1392734382^{date}|18 February 2014>')).toBe('@here @channel @finance @a group 18 February 2014')
    expect(mentionedIn('<@U0MIA> <@W0ADAM|adam> <#C1|x> @U0X <@U0MIA>')).toEqual(['U0MIA', 'W0ADAM', 'U0MIA'])
  })
})

test('code is kept letter for letter', () => {
  expect(markdown('Run `a *b* &lt;c&gt;` now')).toBe('Run `a *b* <c>` now')
  expect(markdown('So:```let a = &quot;*x*&quot;;\n# b &amp;&amp; c```done')).toBe('So:\n```\nlet a = &quot;*x*&quot;;\n# b && c\n```\ndone')
  expect(markdown('```see <https://x.test|x.test>```').trim()).toBe('```\nsee x.test\n```')
})

test('HTML that somebody wrote is text', () => {
  expect(markdown('&lt;script&gt;alert(1)&lt;/script&gt; &amp;amp;')).toBe('\\<script>alert(1)\\</script> &amp;')
})

test('signs that hold a place here cannot be written by somebody', () => {
  expect(markdown('a\uE0000\uE001b <@U0MIA>')).toBe('a0b @{Mia}')
})
