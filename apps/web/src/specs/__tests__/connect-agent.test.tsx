/**
 * HND-04 step 4: the Connect a coding agent page (`connect-agent/ConnectAgentPage.tsx`) and its pure parts: the route,
 * the picker (required clients first), the snippet for the organisation's own cloud address, the token form, the
 * "Verified with …" or "Not verified yet" line and "Last connected" from the person's grants. CAG-2: the
 * `nexgile-work-item` skill's zip and each agent's steps to install it.
 */
import { describe, expect, test } from 'bun:test'
import type { OAuthGrantItem } from '@nexgile/platform-client'
import { strFromU8, unzipSync } from 'fflate'
import { CODING_CLIENTS, connectSnippets, REQUIRED_CODING_CLIENTS, skillInstall, skillInstalls } from '@nexgile/platform-client/connect-snippets'
import { workItemSkillFiles } from '@nexgile/spec-model/skills/coding-agent/work-item-skill'
import { ConnectAgentView, type ConnectAgentViewProps } from '../connect-agent/ConnectAgentPage'
import { CLIENT_NAME_WORDS, formOf, isCodingClient, lastConnectedGrant, mcpUrlOf, skillReferenceCount, verifiedLine, workItemSkillZip } from '../connect-agent/connect-agent-model'
import { connectAgentPath, matchSpecsRoute } from '../paths'
import { render, textOf } from './fixtures'

const URL_ = 'https://cloud.acme.example/mcp'
const NOW = Date.parse('2026-12-03T12:00:00Z')

function grant(name: string, lastUsedAt: string | null, id = '01900000-0000-7000-8000-00000000000a'): OAuthGrantItem {
  return {
    id,
    client: { id: `ngc_${name.length}`, name, kind: 'registered', host: null, verified: false },
    scopes: ['specs:read', 'specs:write'],
    resources: ['/mcp'],
    createdAt: '2026-12-01T09:00:00Z',
    lastUsedAt,
    lastClientInfo: null,
  }
}

function view(over: Partial<ConnectAgentViewProps> = {}): string {
  const props: ConnectAgentViewProps = {
    orgSlug: 'acme',
    mcpUrl: URL_,
    today: '2026-12-03',
    now: NOW,
    client: 'claude-code',
    wantsToken: false,
    grants: [],
    copied: null,
    onClient: () => {},
    onToken: () => {},
    onCopy: () => {},
    ...over,
  }
  return render(<ConnectAgentView {...props} />)
}

describe('the address', () => {
  test('connect-agent is its own page (a project key cannot be one) and its path can open a client', () => {
    expect(matchSpecsRoute('connect-agent')).toEqual({ page: 'connectAgent' })
    expect(matchSpecsRoute('connect-agent/x')).toEqual({ page: 'notFound' })
    expect(connectAgentPath('acme')).toBe('/o/acme/specs/connect-agent')
    expect(connectAgentPath('acme', 'cursor')).toBe('/o/acme/specs/connect-agent?client=cursor')
  })

  test("the MCP address is the platform's resource, else this origin's /mcp", () => {
    expect(mcpUrlOf('https://cloud.acme.example/mcp', 'https://app.acme.example')).toBe('https://cloud.acme.example/mcp')
    expect(mcpUrlOf(null, 'http://localhost:5180')).toBe('http://localhost:5180/mcp')
    expect(mcpUrlOf('https://cloud.acme.example/api', 'http://localhost:5180/')).toBe('http://localhost:5180/mcp')
  })
})

describe('the model', () => {
  test('the token form only where the client has one', () => {
    expect(formOf('cursor', true)).toBe('token')
    expect(formOf('cursor', false)).toBe('oauth')
    expect(formOf('zed', true)).toBe('oauth')
    expect(isCodingClient('cursor')).toBe(true)
    expect(isCodingClient('emacs')).toBe(false)
  })

  test('"Verified with …" for a recent passing row, otherwise "Not verified yet"', () => {
    const [proposed] = connectSnippets({ mcpUrl: URL_, auth: 'oauth', today: '2026-12-03', rows: [] })
    expect(verifiedLine(proposed!)).toEqual({ key: 'specs.connectAgent.notVerified' })
    expect(verifiedLine({ displayName: 'Cursor', verified: { version: '2.3.1', os: 'macOS 15', date: '2026-12-02' } }, 'en')).toEqual({
      key: 'specs.connectAgent.verified',
      values: { client: 'Cursor', version: '2.3.1', date: 'Dec 2, 2026', os: 'macOS 15' },
    })
    // A calendar day stays that day in every language's format, whatever the browser's time zone.
    expect(verifiedLine({ displayName: 'Cursor', verified: { version: '2.3.1', os: 'macOS 15', date: '2026-12-02' } }, 'de').values?.date).toBe('02.12.2026')
  })

  test("Last connected is the client's grant used last, by the words of its name", () => {
    const grants = [grant('Claude Code (nexgile-specs)', '2026-12-03T11:58:00Z', 'a'), grant('Claude Code', '2026-12-01T10:00:00Z', 'b'), grant('Visual Studio Code', null, 'c'), grant('Zedonk', '2026-12-03T11:00:00Z', 'd')]
    expect(lastConnectedGrant(grants, 'claude-code')?.id).toBe('a')
    expect(lastConnectedGrant(grants, 'vscode-copilot')?.id).toBe('c')
    expect(lastConnectedGrant(grants, 'zed')).toBeNull()
    expect(lastConnectedGrant(grants, 'cursor')).toBeNull()
    for (const client of CODING_CLIENTS) expect(CLIENT_NAME_WORDS[client].length).toBeGreaterThan(0)
  })
})

describe('the page', () => {
  test('the picker lists the four required clients first, then the others', () => {
    const html = view()
    const options = [...html.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1])
    expect(options).toEqual([...CODING_CLIENTS])
    expect(options.slice(0, 4)).toEqual([...REQUIRED_CODING_CLIENTS])
    expect(html).toMatch(/<optgroup label="Most used">(<option[^>]*>[^<]+<\/option>){4}<\/optgroup>/)
  })

  test("the snippet carries the organisation's own cloud address and the steps end with the test prompt", () => {
    const html = view({ client: 'cursor' })
    const text = textOf(html)
    expect(text).toContain(`"url": "${URL_}"`)
    expect(text).toContain('Save it as .cursor/mcp.json at the top of your repository.')
    expect(text).toContain('Ask the agent: "List my Nexgile work items".')
    expect(text).toContain('Not verified yet.')
    expect(html).toContain('data-connect-agent-setup="cursor:oauth"')
    expect(html).toContain('aria-live="polite"')
    expect(text).not.toContain('NEXGILE_TOKEN')
  })

  test("the token form reads its variable (Cursor's NEXGILE_MCP_AUTH) and links to the API tokens page; a client without one says so", () => {
    const html = view({ client: 'cursor', wantsToken: true })
    expect(html).toContain('data-connect-agent-setup="cursor:token"')
    expect(textOf(html)).toContain('${env:NEXGILE_MCP_AUTH}')
    // the note and the first step name the variable the snippet reads, not NEXGILE_TOKEN
    expect(textOf(html)).toContain('environment variable NEXGILE_MCP_AUTH')
    expect(textOf(html)).toContain('Cursor does not read a variable whose name ends in _TOKEN')
    expect(textOf(html)).not.toContain('NEXGILE_TOKEN')
    expect(textOf(view({ client: 'claude-code', wantsToken: true }))).toContain('environment variable NEXGILE_TOKEN')
    expect(html).toContain('href="/account/api-tokens"')
    const zed = view({ client: 'zed', wantsToken: true })
    expect(zed).toContain('data-connect-agent-setup="zed:oauth"')
    expect(zed).toContain('data-connect-agent-no-token=""')
    expect(zed).toMatch(/<input[^>]*disabled=""[^>]*data-connect-agent-token-switch=""/)
  })

  test('Copy says "Copied" in its live region, or how to copy by hand', () => {
    expect(textOf(view({ copied: 'yes' }))).toContain('Copied')
    expect(textOf(view({ copied: 'no' }))).toContain('Could not copy.')
  })

  test('"Last connected" names the app and when; "has not connected yet" without a grant; nothing while unknown', () => {
    const used = view({ grants: [grant('Claude Code', '2026-12-03T11:59:00Z')] })
    expect(used).toContain('data-connect-agent-last="yes"')
    expect(textOf(used)).toMatch(/Last connected: Claude Code, 1 minute ago\./)
    expect(textOf(view({ grants: [] }))).toContain('Claude Code has not connected yet.')
    expect(view({ grants: null })).toContain('data-connect-agent-last="unknown"')
    // a token leaves no sign-in: the token form sends the person to the list of tokens instead of "has not connected yet"
    const token = view({ client: 'claude-code', wantsToken: true, grants: [] })
    expect(token).toContain('data-connect-agent-last="token"')
    expect(textOf(token)).not.toContain('has not connected yet')
    expect(textOf(token)).toContain('The day your token was last used is in its row of the list. API tokens')
  })

  test('the limits: an agent cannot mark an item Done', () => {
    expect(textOf(view())).toContain('It cannot mark an item Done')
  })
})

describe('CAG-2: the nexgile-work-item skill', () => {
  const zipEntries = () => unzipSync(workItemSkillZip())

  test('the download is a zip of the folder nexgile-work-item/ with the files the library is seeded with, the same bytes each time', () => {
    const entries = zipEntries()
    expect(Object.keys(entries).sort()).toEqual(workItemSkillFiles().map((f) => `nexgile-work-item/${f.path}`).sort())
    for (const f of workItemSkillFiles()) expect(strFromU8(entries[`nexgile-work-item/${f.path}`]!)).toBe(f.text)
    expect(workItemSkillZip()).toEqual(workItemSkillZip())
    expect(skillReferenceCount()).toBe(workItemSkillFiles().length - 1)
  })

  test('every listed agent has install steps: a project folder, its documentation, and a way to start it on an item', () => {
    for (const client of CODING_CLIENTS) {
      const install = skillInstall(client)
      expect(install.projectDir).toMatch(/^\.[a-z]+\/skills\/$/)
      expect(install.personalDir === null || /^~\/(\.[a-z]+\/)+skills\/$/.test(install.personalDir)).toBe(true)
      expect(install.docsUrl).toMatch(/^https:\/\//)
      expect(install.steps[0]).toBe('specs.connectAgent.skill.steps.unzip')
      expect(install.steps).toContain('specs.connectAgent.skill.steps.project')
      expect(install.steps).toContain('specs.connectAgent.skill.steps.connected')
      expect(install.invoke === null ? install.steps.at(-1) : install.invoke).toMatch(install.invoke === null ? /geminiAsk$/ : /^[/$]nexgile-work-item SPD-12$/)
      expect(install.personalDir === null).toBe(!install.steps.includes('specs.connectAgent.skill.steps.personal'))
    }
    expect(skillInstalls().map((i) => i.client)).toEqual([...CODING_CLIENTS])
    expect(skillInstall('claude-code')).toMatchObject({ projectDir: '.claude/skills/', personalDir: '~/.claude/skills/', invoke: '/nexgile-work-item SPD-12' })
    expect(skillInstall('codex-cli')).toMatchObject({ projectDir: '.agents/skills/', invoke: '$nexgile-work-item SPD-12' })
    expect(skillInstall('vscode-copilot').projectDir).toBe('.github/skills/')
  })

  test('the section offers the download and follows the picker: Claude Code, Codex, Gemini CLI and JetBrains steps', () => {
    const claude = view()
    expect(claude).toContain('data-connect-agent-skill="claude-code"')
    expect(claude).toContain('data-connect-agent-skill-download=""')
    const text = textOf(claude)
    expect(text).toContain('Work on items with the Nexgile skill')
    expect(text).toContain('A zip of the folder nexgile-work-item: SKILL.md and 3 reference files.')
    expect(text).toContain('Install it in Claude Code')
    expect(text).toContain('Unzip nexgile-work-item.zip. It holds the folder nexgile-work-item.')
    expect(text).toContain('Put the folder in .claude/skills/ at the top of your repository')
    expect(text).toContain('Or put it in ~/.claude/skills/ to have it in every repository of yours.')
    expect(text).toContain('Connect the nexgile-specs server as shown above')
    expect(text).toContain('Ask the agent: "/nexgile-work-item SPD-12", with your item\'s key, or "Work on Nexgile item SPD-12".')
    expect(claude).toContain('href="https://code.claude.com/docs/en/skills"')

    expect(textOf(view({ client: 'codex-cli' }))).toContain('"$nexgile-work-item SPD-12"')
    const gemini = textOf(view({ client: 'gemini-cli' }))
    expect(gemini).toContain('Put the folder in .gemini/skills/')
    expect(gemini).toContain('Gemini CLI asks before it uses the skill: allow it.')
    expect(gemini).not.toContain('with your item\'s key')
    const jetbrains = textOf(view({ client: 'jetbrains' }))
    expect(jetbrains).toContain('Put the folder in .agents/skills/')
    expect(jetbrains).toContain('Settings, Tools, AI Assistant, Skills')
    expect(jetbrains).not.toContain('Or put it in')
  })

  test('the download says it started, or to try again, in its live region', () => {
    expect(view()).toContain('data-connect-agent-skill-status=""')
    expect(textOf(view({ skillDownload: 'yes' }))).toContain('Downloaded nexgile-work-item.zip.')
    expect(textOf(view({ skillDownload: 'no' }))).toContain('The download did not start. Try again.')
  })
})
