import { describe, expect, it } from 'bun:test'
import { guidesAsLinks, isGuideAddress } from '../guide-links.ts'
import { getNexgileDocsUrl } from '../../nexgile-services.ts'

const at = (page: string) => `${getNexgileDocsUrl()}/${page}`

describe('the guides of the app in an answer of an agent', () => {
  it('a link to the file of a guide opens the page behind Help, and a name alone becomes its title', () => {
    const cases: [string, string][] = [
      ['See [Editing specs](./specs-editing.md#suggestions).', `See [Editing specs](${at('specs-editing#suggestions')}).`],
      ['([Notifications in Cloud](/data/config/docs/cloud-notifications.md))', `([Notifications in Cloud](${at('cloud-notifications')}))`],
      ['[Approvals](<file:///data/config/docs/specs-approvals.md>) **[Work](specs-work-items.md)**', `[Approvals](${at('specs-approvals')}) **[Work](${at('specs-work-items')})**`],
      ['(specs-editing.md, `specs-places.md`).', `([Editing specs](${at('specs-editing')}), [Where everything is in Specs](${at('specs-places')})).`],
      ['[Archive, copy or delete](~/.nexgile-opencode/docs/specs-getting-started.md)', `[Archive, copy or delete](${at('specs-getting-started')})`],
      ['Source: specs-agents.md.', `Source: [The agent in Specs](${at('specs-agents')}).`],
      ['[specs-editing.md](./specs-editing.md) and [](specs-mcp.md)', `[Editing specs](${at('specs-editing')}) and [Connect a coding agent](${at('specs-mcp')})`],
    ]
    for (const [text, expected] of cases) {
      expect(guidesAsLinks(text)).toBe(expected)
      // an answer that is read again, as the web app does, stays as it is
      expect(guidesAsLinks(expected)).toBe(expected)
    }
  })

  it('leaves everything else as it is: files of the project, other guides, code blocks and addresses', () => {
    for (const text of ['docs/specs-editing.md', '[a](docs/specs-editing.md)', 'my-specs-editing.md', 'specs-editing.mdx', 'specs-editing.md/a', 'specs-other.md', '[the plan](./plan.md)', '`cat specs-editing.md`',
      '```\n[a](./specs-editing.md)\n```', '~~~\nspecs-editing.md\n~~~', 'https://a.test/specs-editing.md', '[a](https://a.test/specs-editing.md)', '[code:acme/api/specs-editing.md:3]', '[kb:specs-editing.md]', '']) expect(guidesAsLinks(text)).toBe(text)
  })

  it('knows its own addresses, and reads a long text in time', () => {
    expect([at('specs-editing'), `${getNexgileDocsUrl()}.evil.test/specs-editing`, 'https://a.test/docs/specs-editing', './specs-editing.md'].map(isGuideAddress)).toEqual([true, false, false, false])
    const start = performance.now()
    guidesAsLinks(`${'['.repeat(200_000)}${'[a](./specs-'.repeat(20_000)}.md`)
    expect(performance.now() - start).toBeLessThan(2_000)
  })
})
