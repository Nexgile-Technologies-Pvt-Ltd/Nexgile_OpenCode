/**
 * SRC-2 (#896): the guides for a customer's administrators (`docs/specs/connect-*.md`) against the code. The rights the
 * code asks for (`KNOWLEDGE_CONNECTION_RIGHTS`, which the check compares with), the sentence for each in the form, and the
 * guides' tables name the same ones: a right that is added to one of them alone fails here. The guides can be shown as they
 * are written, and say what an administrator has to be told: what is kept and how to stop it.
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_PARTS } from '../../cloud/KnowledgeGuide'
import { WEAK_CODE_PARTS } from '../../cloud/WeakCodeGuide'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { API_CALLER_LIMITS, KNOWLEDGE_COMPANY_RIGHTS, KNOWLEDGE_CONNECTION_KINDS, KNOWLEDGE_CONNECTION_PLACE_RIGHTS, KNOWLEDGE_CONNECTION_RIGHTS, KNOWLEDGE_READER_PLACE_RIGHTS, KNOWLEDGE_READER_RIGHTS } from '@nexgile/platform-client'
import { ACCOUNT_FIELDS, browserEnvironmentKinds, parseBrowserProjectFile } from '@nexgile/shared/config/browser-project-file'
import { isCloudSecretKey } from '@nexgile/shared/config/browser-secret-key'
import { environmentForUrl, listFillNames } from '@nexgile/shared/config/browser-test-accounts'
import { inlineText, parseMarkdown, type Block } from '../../legal/markdown'
import { COMPANY_RIGHT_KEYS, PLACE_RIGHT_KEYS, READER_PLACE_RIGHT_KEYS, READER_RIGHT_KEYS, RIGHT_KEYS } from '../../settings/pages/connection-model'
import { rightsOf } from '../../settings/pages/publish-model'
import { en } from '../../specs/__tests__/fixtures'
import { GITHUB_EVENT_KEYS, GITLAB_EVENT_KEYS, LINEAR_EVENT_KEYS } from '../../specs/trackers/sync-model'
import { asShown, CONNECTION_GUIDES, GUIDE_FILES, guidePath, guideProblems, GUIDES, isGuide, readGuide, type GuideId } from '../guides'

const REPO = resolve(import.meta.dir, '../../../../..')
/** As the app shows it. */
const source = (id: GuideId) => asShown(readFileSync(join(REPO, GUIDE_FILES[id]), 'utf8').replace(/\r\n/g, '\n'), GUIDE_FILES[id])
const guide = (id: GuideId) => readGuide(source(id))!

/** The guides of the document systems and trackers, whose rights the code compares with (SRC-2, JSY-1); the one of Azure DevOps' repositories is a Git host's (RPO-3). */
const SYSTEMS = [...new Set(Object.values(CONNECTION_GUIDES))]
/** Those for who gives Nexgile an account in another system; `api-logs` (IMP-4) is for who exports a table. */
const ACCOUNTS = GUIDES.filter((id) => id.startsWith('connect-'))

/** What the tables of a guide list under "Permission". */
const permissionsOf = (blocks: Block[]): string[] =>
  blocks.flatMap((block) => (block.type === 'table' && inlineText(block.head[0]!) === 'Permission' ? block.rows.map((row) => inlineText(row[0]!)) : []))
/** What the code asks the administrator for who reads this guide. */
const asked = (id: GuideId): string[] => [...new Set<string>(KNOWLEDGE_CONNECTION_KINDS.filter((kind) => CONNECTION_GUIDES[kind] === id).flatMap((kind) => [...KNOWLEDGE_CONNECTION_RIGHTS[kind], KNOWLEDGE_CONNECTION_PLACE_RIGHTS[kind] ?? []].flat()))].sort()

describe('the rights in the code, the form and the guides', () => {
  test('each guide names every right the code asks for, and none that it does not ask for', () => {
    for (const id of SYSTEMS) expect({ id, permissions: permissionsOf(guide(id).blocks).sort() }).toEqual({ id, permissions: asked(id) })
    // the comparison sees something: each guide has its table, but for the relay's, whose file says what it reads (SRC-10), and that of an MCP server, which has tools and no rights
    expect(SYSTEMS.map((id) => asked(id).length)).toEqual([2, 2, 6, 2, 0, 4, 3, 3, 2, 2, 3, 6, 4, 0, 4, 2, 2])
  })

  test('what only copied permissions need stands apart, in the guides and in the form (SRC-6.3)', () => {
    const table = (id: GuideId) => guide(id).blocks.flatMap((block) => (block.type === 'table' && inlineText(block.head[0]!) === 'Right for permissions' ? block.rows.map((row) => inlineText(row[0]!)) : []))
    const needed = (id: GuideId) => KNOWLEDGE_CONNECTION_KINDS.filter((kind) => CONNECTION_GUIDES[kind] === id).flatMap((kind): string[] => [...KNOWLEDGE_READER_RIGHTS[kind], KNOWLEDGE_READER_PLACE_RIGHTS[kind] ?? []].flat())
    // Microsoft has two rights of this name; the key of the organisation is only for people who hide their address
    const besides: Partial<Record<GuideId, string[]>> = { 'connect-sharepoint': ['Sites.Selected of SharePoint'], 'connect-confluence': ['read:directories:admin'] }
    for (const id of SYSTEMS) expect({ id, rights: table(id).sort() }).toEqual({ id, rights: [...needed(id), ...(besides[id] ?? [])].sort() })
    expect(Object.keys(READER_RIGHT_KEYS).sort()).toEqual([...new Set<string>(Object.values(KNOWLEDGE_READER_RIGHTS).flat())].sort())
    expect(Object.keys(READER_PLACE_RIGHT_KEYS).sort()).toEqual(Object.values(KNOWLEDGE_READER_PLACE_RIGHTS).filter((right) => right !== null).sort())
    for (const key of [...Object.values(READER_RIGHT_KEYS), ...Object.values(READER_PLACE_RIGHT_KEYS)]) expect(en(key)).toMatch(/^[A-Z].{20,}\.$/)
  })

  test('what only files for the whole company need stands apart from both (SRC-7)', () => {
    const table = (id: GuideId) => guide(id).blocks.flatMap((block) => (block.type === 'table' && inlineText(block.head[0]!) === 'Right for the whole company' ? block.rows.map((row) => inlineText(row[0]!)) : []))
    for (const id of SYSTEMS) expect({ id, rights: table(id) }).toEqual({ id, rights: KNOWLEDGE_CONNECTION_KINDS.filter((kind) => CONNECTION_GUIDES[kind] === id).flatMap((kind): string[] => [...KNOWLEDGE_COMPANY_RIGHTS[kind]]) })
    expect(Object.keys(COMPANY_RIGHT_KEYS).sort()).toEqual([...new Set<string>(Object.values(KNOWLEDGE_COMPANY_RIGHTS).flat())].sort())
    for (const key of Object.values(COMPANY_RIGHT_KEYS)) expect(en(key)).toMatch(/^[A-Z].{20,}\.$/)
  })

  test('the second account of Jira, which may write, is given the rights that the code asks Jira for', () => {
    const [, list] = /WRITER_PERMISSIONS = \[([^\]]+)\]/.exec(readFileSync(join(REPO, 'apps/platform-api/src/trackers/jira/writer.ts'), 'utf8'))!
    const asksFor = [...list!.matchAll(/'([A-Z_]+)'/g)].map(([, name]) => name!.replaceAll('_', ' ').toLowerCase())
    const tables = guide(CONNECTION_GUIDES.jira_cloud).blocks.flatMap((block) => (block.type === 'table' && inlineText(block.head[0]!) === 'Right' ? [block] : []))
    expect(tables.flatMap((table) => table.rows.map((row) => inlineText(row[0]!).toLowerCase())).sort()).toEqual(asksFor.sort())
  })

  test('the second one of Azure DevOps, which may write, is given the right and the scope that the code asks for (JSY-4)', () => {
    const code = readFileSync(join(REPO, 'apps/platform-api/src/trackers/azure/writer.ts'), 'utf8')
    const asksFor = ['AZURE_WRITER_PERMISSION', 'AZURE_WRITER_SCOPE'].map((name) => new RegExp(`${name} = '([^']+)'`).exec(code)![1]!)
    const tables = guide(CONNECTION_GUIDES.azure_devops).blocks.flatMap((block) => (block.type === 'table' && inlineText(block.head[0]!) === 'Right' ? [block] : []))
    expect(tables.flatMap((table) => table.rows.map((row) => inlineText(row[0]!)))).toEqual(asksFor)
    // the header of the service hooks, and their events
    const hooks = readFileSync(join(REPO, 'apps/platform-api/src/trackers/azure/webhooks.ts'), 'utf8')
    const text = source(CONNECTION_GUIDES.azure_devops).replace(/\s+/g, ' ')
    expect(text).toContain(`\`${/SECRET_HEADER = '([^']+)'/.exec(hooks)![1]}:\``)
    for (const [, event] of hooks.matchAll(/'workitem\.([a-z]+)'/g)) expect([event, text.includes(`**Work item ${event}`)]).toEqual([event, true])
  })

  test('the one of GitHub, of GitLab and of Linear that may write is given the right and the role that the code asks for; the webhook has the events of the form', () => {
    for (const [kind, folder, names, events] of [['github_issues', 'github', ['GITHUB_WRITER_PERMISSION', 'GITHUB_WRITER_ROLE'], GITHUB_EVENT_KEYS], ['gitlab_issues', 'gitlab', ['GITLAB_WRITER_SCOPE', 'GITLAB_WRITER_ROLE'], GITLAB_EVENT_KEYS], ['linear', 'linear', ['LINEAR_WRITER_SCOPE', 'LINEAR_WRITER_ACCESS'], LINEAR_EVENT_KEYS]] as const) {
      const id = CONNECTION_GUIDES[kind]
      const code = readFileSync(join(REPO, `apps/platform-api/src/trackers/${folder}/writer.ts`), 'utf8')
      const asksFor = names.map((name) => new RegExp(`${name} = '([^']+)'`).exec(code)![1]!)
      const tables = guide(id).blocks.flatMap((block) => (block.type === 'table' && inlineText(block.head[0]!) === 'Right' ? [block] : []))
      expect(tables.flatMap((table) => table.rows.map((row) => inlineText(row[0]!)))).toEqual(asksFor)
      for (const key of events) expect([key, source(id).includes(`**${en(key)}**`)]).toEqual([key, true])
    }
  })

  test('the account that publishes approved specs is given the rights that the code asks for, in the words of the form (SRC-17)', () => {
    const kinds = { confluence_cloud: 'connect-confluence', sharepoint: 'connect-sharepoint' } as const
    for (const kind of ['confluence_cloud', 'sharepoint'] as const) {
      const { blocks } = guide(kinds[kind])
      const from = blocks.findIndex((block) => block.type === 'heading' && block.id === 'publish-approved-specs')
      expect(from).toBeGreaterThan(0)
      const table = blocks.slice(from).find((block) => block.type === 'table')!
      if (table.type !== 'table') throw new Error('no table')
      const rows = table.rows.map((row) => inlineText(row[0]!))
      expect(rows.sort()).toEqual(rightsOf(kind).map(([right]) => right).sort())
      for (const [, key] of rightsOf(kind)) expect(en(key)).toMatch(/^[A-Z].{20,}\.$/)
    }
    // a Data Center has no scopes: the rights in the space are the same
    expect(rightsOf('confluence_datacenter')).toEqual(rightsOf('confluence_cloud').slice(-1))
  })

  test('what Figma needs for a webhook stands apart: it is not asked for, and says what it gives', () => {
    const tables = guide(CONNECTION_GUIDES.figma).blocks.flatMap((block) => (block.type === 'table' && inlineText(block.head[0]!) === 'Right' ? [block] : []))
    expect(tables.flatMap((table) => table.rows.map((row) => inlineText(row[0]!)))).toEqual(['webhooks:write', 'can edit'])
  })

  test('each permission in the tables has where it is given and why it is needed', () => {
    for (const id of GUIDES) for (const block of guide(id).blocks) if (block.type === 'table') for (const row of block.rows) for (const cell of row) expect(inlineText(cell)).toMatch(/^\d+$|.{3}/) // a number, or words: the shortest one is GitLab's `api`
  })

  test('the form has one sentence for each right, in words and not in the name again', () => {
    expect(Object.keys(RIGHT_KEYS).sort()).toEqual([...new Set<string>(Object.values(KNOWLEDGE_CONNECTION_RIGHTS).flat())].sort())
    expect(Object.keys(PLACE_RIGHT_KEYS).sort()).toEqual([...new Set<string>(Object.values(KNOWLEDGE_CONNECTION_PLACE_RIGHTS).filter((right) => right !== null))].sort())
    for (const key of [...Object.values(RIGHT_KEYS), ...Object.values(PLACE_RIGHT_KEYS)]) {
      const sentence = en(key)
      expect(sentence).not.toBe(key)
      expect(sentence).toMatch(/^[A-Z].{20,}\.$/)
    }
  })

  test("the server's code names no other permission of Microsoft Graph or scope of Confluence, Jira, Figma or Slack", () => {
    // a call that needs a right outside the list would name it; words in comments count too, on purpose
    const folder = join(REPO, 'apps/platform-api/src/knowledge/connections')
    const named = new Set<string>(
      readdirSync(folder)
        .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
        .flatMap((file) => [...(readFileSync(join(folder, file), 'utf8').match(/\b(?:Sites|Files|User|Group|GroupMember|Directory|Channel[A-Za-z]*|Chat[A-Za-z]*)\.[A-Z][\w.]*\b|\b(?:read|write|delete):[a-z.-]+:confluence\b|\b(?:read|write|manage):jira-[a-z-]+\b|\b(?:file_[a-z_]+|webhooks|projects|files|library_[a-z_]+|team_[a-z_]+):(?:read|write)\b|\b(?:channels|groups|im|mpim|users|chat|team|search):(?:read|write|history)(?:\.\w+)?\b/g) ?? [])]),
    )
    // the scopes that the check tries because a token must not have them
    for (const tried of ['write:page:confluence', 'write:jira-work', 'file_comments:write', 'file_dev_resources:write']) expect(named.delete(tried)).toBe(true)
    // stronger ones that hold what we ask for, so that it is not called missing
    for (const stronger of ['GroupMember.Read.All', 'Group.Read.All', 'Directory.Read.All', 'User.Read.All']) expect(named.delete(stronger)).toBe(true)
    const known = new Set<string>([...Object.values(KNOWLEDGE_CONNECTION_RIGHTS), ...Object.values(KNOWLEDGE_READER_RIGHTS)].flat())
    expect([...named].filter((right) => !known.has(right))).toEqual([])
    expect(named.size).toBeGreaterThan(4)
  })
})

describe('the texts', () => {
  test('can be shown as they are written', () => {
    for (const id of GUIDES) expect({ id, problems: guideProblems(source(id)) }).toEqual({ id, problems: [] })
  })

  test('say what is kept and for how long, who can read the copies, what the check does and how to take it back', () => {
    for (const id of ACCOUNTS) {
      const { title, blocks } = guide(id)
      expect(title).toMatch(/^Connect (?:(?:SharePoint|Google Drive|Confluence|Notion|Jira|Azure DevOps Boards|GitHub Issues|GitLab Issues|Linear|Figma|Slack|Microsoft Teams|the meetings of Microsoft Teams|Zoom|Google Meet|your own network|another system over MCP) to Nexgile Specs|(?:GitLab|Azure DevOps|Bitbucket|a Bitbucket Data Center server|another Git server|a Git server in your own network) to Nexgile)$/)
      const headings = blocks.flatMap((b) => (b.type === 'heading' ? [inlineText(b.content)] : []))
      for (const wanted of ['What the check does', 'What Nexgile keeps, and for how long', 'How to stop it', 'For your firewall and your logs']) expect(headings).toContain(wanted)
      const text = source(id)
      // a relay keeps what it signs in with, so nothing of it is encrypted here (SRC-10, RPO-9)
      for (const wanted of [...(SYSTEMS.includes(id) ? ['Who can read the copies'] : []), '35 days', 'User-Agent', id.endsWith('-relay') ? 'your passwords are never sent' : 'Encrypted with a key of your organisation']) expect({ id, wanted, there: text.includes(wanted) }).toEqual({ id, wanted, there: true })
    }
  })

  test('the one about logs says what may not be in the table, and has a query for each common system (IMP-4)', () => {
    const { title, blocks } = guide('api-logs')
    expect(title).toBe('Export who calls an API from a gateway or a log system')
    const headings = blocks.flatMap((b) => (b.type === 'heading' ? [inlineText(b.content)] : []))
    expect(headings).toEqual(expect.arrayContaining(['The table', 'Which days to take', 'What to leave out', 'Kong Gateway', 'Amazon API Gateway', 'Azure API Management', 'Splunk', 'Elasticsearch and Kibana', 'NGINX', 'Before you send the file']))
    // no query reads what the platform would refuse
    for (const block of blocks) if (block.type === 'pre') expect(block.text).not.toMatch(/user_?id|userArn|remote_user|email|sourceIp|remote_addr|client_ip|CallerIpAddress|identity\.apiKey"/i)
    // the files the guide makes can be the ones the form takes
    expect(source('api-logs')).toContain(`${API_CALLER_LIMITS.rows.toLocaleString('en')} rows and ${API_CALLER_LIMITS.fileBytes / 1024 / 1024} MB`)
  })

  test('the one about wiki, code, data, look back and memory has each part that a page leads to (#2301)', () => {
    const ids = guide('knowledge').blocks.flatMap((block) => (block.type === 'heading' ? [block.id] : []))
    for (const [part, id] of Object.entries(KNOWLEDGE_PARTS)) expect({ part, there: ids.includes(id) }).toEqual({ part, there: true })
  })

  test('the one about weak code has each part that a page leads to (#2300)', () => {
    const ids = guide('weak-code').blocks.flatMap((block) => (block.type === 'heading' ? [block.id] : []))
    for (const [part, id] of Object.entries(WEAK_CODE_PARTS)) expect({ part, there: ids.includes(id) }).toEqual({ part, there: true })
  })

  test("have only addresses of the systems' makers and PnP, of the open standard a request is signed by, our releases, names that stand for the reader's own, and those Microsoft's documentation makes up", () => {
    const allowed = /(?:^|\.)(?:contoso(?:-my)?\.(?:com|sharepoint\.com|onmicrosoft\.com|atlassian\.net)|(?:dev|portal)\.azure\.com|microsoft\.com|atlassian\.com|bitbucket\.org|gitlab\.com|figma\.com|app\.notion\.com|api\.slack\.com|marketplace\.zoom\.us|console\.cloud\.google\.com|docs\.cloud\.google\.com|admin\.google\.com|support\.google\.com|www\.googleapis\.com|iam\.googleapis\.com|linear\.app|pnp\.github\.io|github\.com|the-address-your-colleague-told-you|the-address-of-your-nexgile|shop\.example|developer\.konghq\.com|docs\.(?:aws\.amazon|apigee|datadoghq)\.com|www\.elastic\.co|www\.standardwebhooks\.com|developer\.hashicorp\.com|opentofu\.org|go\.dev|code\.nexgile\.com|app\.example\.com)$/
    for (const id of GUIDES) for (const [, host] of source(id).matchAll(/https:\/\/([a-z0-9.-]+)/g)) expect({ id, host, ok: allowed.test(host!) }).toEqual({ id, host, ok: true })
  })

  test('each link to a section of its own goes to one that exists', () => {
    for (const id of GUIDES) {
      const ids = new Set(guide(id).blocks.flatMap((b) => (b.type === 'heading' ? [b.id] : [])))
      for (const [, at] of source(id).matchAll(/\]\(#([^)]+)\)/g)) expect({ id, at, there: ids.has(at!) }).toEqual({ id, at, there: true })
    }
  })
})

describe("the file with the test agent's accounts (#1740)", () => {
  const blocks = guide('test-accounts').blocks
  const examples = blocks.flatMap((b) => (b.type === 'pre' ? [b.text] : []))

  test('each example is read by the app without a problem, and signs in with what it shows', () => {
    const files = examples.map((text) => parseBrowserProjectFile(text))
    expect(files.length).toBe(2)
    for (const file of files) expect({ valid: file.valid, errors: file.errors, warnings: file.warnings }).toEqual({ valid: true, errors: [], warnings: [] })
    expect(listFillNames(files[0]!).flatMap((e) => e.names.map((n) => n.name))).toEqual(['STAGING_CUSTOMER_EMAIL', 'STAGING_CUSTOMER_PASSWORD', 'STAGING_ADMIN_USERNAME', 'STAGING_ADMIN_PASSWORD'])
    expect(environmentForUrl(files[1]!, 'https://login.contoso.com/signin')?.name).toBe('staging')
    expect(environmentForUrl(files[0]!, 'https://login.contoso.com/signin')).toBeNull()
    // a password goes under a key that the cloud keeps
    for (const file of files) for (const e of file.environments) for (const a of Object.values(e.accounts)) expect(isCloudSecretKey(a.password!.slice('secret:'.length))).toBe(true)
  })

  test('its table names every field of an account, and the kinds are those of the file', () => {
    const fields = blocks.flatMap((b) => (b.type === 'table' && inlineText(b.head[0]!) === 'Field' ? b.rows.map((row) => inlineText(row[0]!)) : []))
    expect(fields.sort()).toEqual([...ACCOUNT_FIELDS].sort())
    for (const kind of browserEnvironmentKinds) expect(source('test-accounts')).toContain(`\`${kind}\``)
  })
})

describe('the links of the pages of the settings and the account', () => {
  test('lead to a guide, and to a section that it has', () => {
    const folder = join(REPO, 'apps/web/src')
    const links = [...new Bun.Glob('**/*.tsx').scanSync(folder)].flatMap((file) =>
      [...readFileSync(join(folder, file), 'utf8').matchAll(/<SettingsGuide guide="([\w-]+)"(?: section="([\w-]+)")? \/>/g)].map(([, id, section]) => ({ file, id: id as GuideId, section })))
    expect(links.map(({ file, id }) => `${basename(file)} ${id}`).sort()).toEqual([
      'BrowserSignInsPage.tsx show-others', 'DictationPanel.tsx phone-voice-languages', 'EnvironmentsPage.tsx workspace-machines', 'GroupsPage.tsx company-control', 'HowOwnSecretsWork.tsx company-control',
      'LanguagesPage.tsx phone-voice-languages', 'MachinesPage.tsx workspace-machines', 'OrgAutomationsPage.tsx automations', 'OrgContainersPanel.tsx workspace-machines', 'OrgPhonesPanel.tsx workspace-machines',
      'OrgPushPanel.tsx phone-voice-languages', 'OwnNow.tsx company-control', 'OwnSourcesCard.tsx company-control', 'PersonalSecretsCard.tsx company-control', 'PreviewsPage.tsx show-others',
      'PublishedPagesPage.tsx show-others', 'RolesPage.tsx company-control', 'RuleSetsPage.tsx company-control', 'SharedChatsPage.tsx show-others', 'TalkPanel.tsx phone-voice-languages', 'UsagePage.tsx company-control',
    ])
    for (const { id, section } of links) expect(guide(id).blocks.flatMap((block) => (block.type === 'heading' ? [block.id] : []))).toContain(section!)
  })
})
describe('reading a guide', () => {
  test('a link to another document opens it in the app when it is there, and is only words when it is not', () => {
    const file = GUIDE_FILES['company-map']
    expect(asShown('See [ask](company-map-ask.md), [the switches](company-map-run.md#the-switches), [the switch](../runbooks/kill-switches.md#x) and [the API](rest-api.md).', file)).toBe('See [ask](/guides/company-map-ask), [the switches](/guides/company-map-run#the-switches), the switch and the API.')
    expect(asShown('[Folders](meetings-arrive.md)', GUIDE_FILES['connect-zoom'])).toBe('[Folders](/guides/meetings-arrive)')
    const others = '[here](#part) [there](https://example.test/a.md) [a page](/pricing) ![A picture](assets/company-map-first.webp)'
    expect(asShown(others, file)).toBe(others)
  })
  test('each link from one guide to a part of another one leads to a heading that is there', () => {
    const headings = new Map(GUIDES.map((id) => [id, guide(id).blocks.flatMap((block) => (block.type === 'heading' ? [block.id] : []))]))
    const lost = GUIDES.flatMap((id) => [...source(id).matchAll(/\]\(\/guides\/([a-z-]+)(?:#([^)]+))?\)/g)].filter(([, to, part]) => !isGuide(to) || (part !== undefined && !headings.get(to)!.includes(part))).map(([link]) => `${GUIDE_FILES[id]}: ${link}`))
    expect(lost).toEqual([])
  })
  test('its first line is the title; without one it is no guide', () => {
    expect(readGuide('# A title\r\n\r\nText.\r\n')).toEqual({ title: 'A title', blocks: parseMarkdown('Text.') })
    for (const text of ['', 'Text.', '## Section\n', '\n# Late\n']) {
      expect(readGuide(text)).toBeNull()
      expect(guideProblems(text)).toEqual(['no title: the first line must be "# …"'])
    }
  })

  test("problems have the line of the file, and what is in a code block is nobody's problem", () => {
    expect(guideProblems('# T\n\nText\n\n![a](/b)\n')).toEqual(['line 5: an image (one of assets/ as .webp, alone on its line, with words that say what is to be seen)'])
    expect(guideProblems('# T\n\n```\n<b># x</b>\n> y\n```\n')).toEqual([])
    expect(guideProblems('# T\n\n```\nnever ends\n')).toEqual(['a code block that does not end'])
  })

  test('its address, and which names are guides', () => {
    expect(guidePath('connect-sharepoint')).toBe('/guides/connect-sharepoint')
    expect(GUIDES.every(isGuide)).toBe(true)
    for (const id of [undefined, '', 'terms', '__proto__', 'constructor', 'toString', 'connect-sharepoint/']) expect(isGuide(id)).toBe(false)
  })
})
