import { afterEach, describe, expect, it } from 'bun:test'
import { graphqlEndpoint, otherHostName, parseRemoteUrl, setExtraRemoteHosts } from './remote-url'

describe('parseRemoteUrl', () => {
  it('parses the forms git accepts', () => {
    const expected = { host: 'github.com', owner: 'craft-ai-agents', repo: 'craft-agents' }
    expect(parseRemoteUrl('git@github.com:craft-ai-agents/craft-agents.git')).toEqual(expected)
    expect(parseRemoteUrl('git@github.com:craft-ai-agents/craft-agents')).toEqual(expected)
    expect(parseRemoteUrl('https://github.com/craft-ai-agents/craft-agents.git')).toEqual(expected)
    expect(parseRemoteUrl('https://github.com/craft-ai-agents/craft-agents')).toEqual(expected)
    expect(parseRemoteUrl('https://x-access-token:abc@github.com/craft-ai-agents/craft-agents.git')).toEqual(expected)
    expect(parseRemoteUrl('ssh://git@github.com/craft-ai-agents/craft-agents.git')).toEqual(expected)
    expect(parseRemoteUrl('ssh://git@github.com:22/craft-ai-agents/craft-agents.git')).toEqual(expected)
    expect(parseRemoteUrl('git://github.com/craft-ai-agents/craft-agents.git')).toEqual(expected)
    expect(parseRemoteUrl('  https://GitHub.com/craft-ai-agents/craft-agents/  ')).toEqual(expected)
  })

  it('keeps enterprise hosts and repo names with dots', () => {
    expect(parseRemoteUrl('git@ghe.acme.io:platform/api.v2.git')).toEqual({ host: 'ghe.acme.io', owner: 'platform', repo: 'api.v2' })
  })

  it('rejects what is not owner/repo on a host', () => {
    expect(parseRemoteUrl('/Users/me/repos/local-mirror')).toBeNull()
    expect(parseRemoteUrl('file:///tmp/repo.git')).toBeNull()
    expect(parseRemoteUrl('https://gitlab.com/group/subgroup/repo.git')).toBeNull()
    expect(parseRemoteUrl('')).toBeNull()
  })
})

describe('graphqlEndpoint', () => {
  it('uses api.github.com for github.com and /api/graphql for enterprise', () => {
    expect(graphqlEndpoint('github.com')).toBe('https://api.github.com/graphql')
    expect(graphqlEndpoint('ghe.acme.io')).toBe('https://ghe.acme.io/api/graphql')
  })
})

describe('setExtraRemoteHosts (RUN-19: the cloud runner\'s GitLab connections)', () => {
  afterEach(() => setExtraRemoteHosts(null))

  it('reads a GitLab remote with subgroups as its namespace and project, in every form git accepts', () => {
    setExtraRemoteHosts([{ host: 'GitLab.Example.com', pathPrefix: '', kind: 'gitlab' }])
    const expected = { host: 'gitlab.example.com', owner: 'acme/platform', repo: 'api', kind: 'gitlab' as const }
    for (const url of [
      'https://gitlab.example.com/acme/platform/api.git',
      'https://gitlab.example.com/acme/platform/api',
      'https://gitlab.example.com:8443/acme/platform/api/',
      'https://nexgile:x@gitlab.example.com/acme/platform/api.git',
      'git@gitlab.example.com:acme/platform/api.git',
      'ssh://git@gitlab.example.com:22/acme/platform/api.git',
      '  https://gitlab.example.com/acme/platform/api.git  ',
    ]) expect(parseRemoteUrl(url)).toEqual(expected)
    expect(parseRemoteUrl('https://gitlab.example.com/acme/api.git')).toEqual({ host: 'gitlab.example.com', owner: 'acme', repo: 'api', kind: 'gitlab' as const })
  })

  it('a sub-path install: https carries the sub-path, SSH does not', () => {
    setExtraRemoteHosts([{ host: 'git.example.com', pathPrefix: '/gitlab/', kind: 'gitlab' }])
    const expected = { host: 'git.example.com', owner: 'team', repo: 'app', kind: 'gitlab' as const }
    expect(parseRemoteUrl('https://git.example.com/gitlab/team/app.git')).toEqual(expected)
    expect(parseRemoteUrl('https://git.example.com/GitLab/team/app.git')).toEqual(expected)
    expect(parseRemoteUrl('git@git.example.com:team/app.git')).toEqual(expected)
    expect(parseRemoteUrl('ssh://git@git.example.com/team/app.git')).toEqual(expected)
    // Without the sub-path it is not this connection's: GitHub's reading applies (owner/repo), still not GitLab's
    expect(parseRemoteUrl('https://git.example.com/team/app.git')).toEqual({ host: 'git.example.com', owner: 'team', repo: 'app' })
  })

  it('other hosts, paths with dot segments or one segment, and a cleared list read as before', () => {
    setExtraRemoteHosts([{ host: 'gitlab.example.com', pathPrefix: '', kind: 'gitlab' }])
    expect(parseRemoteUrl('https://github.com/acme/app.git')).toEqual({ host: 'github.com', owner: 'acme', repo: 'app' })
    expect(parseRemoteUrl('https://gitlab.example.com/acme/../api.git')).toBeNull()
    expect(parseRemoteUrl('https://gitlab.example.com/api.git')).toBeNull()
    expect(parseRemoteUrl('https://gitlab.example.com/acme/my%20app.git')).toEqual({ host: 'gitlab.example.com', owner: 'acme', repo: 'my%20app' })
    setExtraRemoteHosts(null)
    expect(parseRemoteUrl('https://gitlab.example.com/acme/platform/api.git')).toBeNull()
    expect(parseRemoteUrl('https://gitlab.example.com/acme/api.git')).toEqual({ host: 'gitlab.example.com', owner: 'acme', repo: 'api' })
  })
})

describe('setExtraRemoteHosts: two servers on one host name (#1839)', () => {
  afterEach(() => setExtraRemoteHosts(null))

  it('a remote on another port than the connected GitLab is not its project: it reads as a repository of GitHub', () => {
    // the local stack: the made-up GitHub on port 4110, the made-up GitLab on 4111, one host name
    setExtraRemoteHosts([{ host: 'host.docker.internal', ports: ['4111'], pathPrefix: '', kind: 'gitlab' }])
    expect(parseRemoteUrl('http://host.docker.internal:4110/open-data-office/magda.git')).toEqual({ host: 'host.docker.internal', owner: 'open-data-office', repo: 'magda' })
    expect(otherHostName('http://host.docker.internal:4110/open-data-office/magda.git')).toBeNull()
    expect(parseRemoteUrl('http://host.docker.internal:4111/open-data-office/tools/site.git')).toEqual({ host: 'host.docker.internal', owner: 'open-data-office/tools', repo: 'site', kind: 'gitlab' })
    expect(otherHostName('http://host.docker.internal:4111/open-data-office/site.git')).toBe('GitLab')
    // without a port the remote is on the protocol's own, which this connection does not have
    expect(parseRemoteUrl('https://host.docker.internal/open-data-office/magda.git')).toEqual({ host: 'host.docker.internal', owner: 'open-data-office', repo: 'magda' })
  })

  it('the protocol\'s own port is written or left out; an SSH remote says nothing about the web port', () => {
    setExtraRemoteHosts([{ host: 'git.example.com', ports: [''], pathPrefix: '', kind: 'gitlab' }])
    const project = { host: 'git.example.com', owner: 'team/sub', repo: 'app', kind: 'gitlab' as const }
    for (const url of ['https://git.example.com/team/sub/app.git', 'https://git.example.com:443/team/sub/app.git', 'http://git.example.com:80/team/sub/app.git', 'git@git.example.com:team/sub/app.git', 'ssh://git@git.example.com:2222/team/sub/app.git']) {
      expect(parseRemoteUrl(url), url).toEqual(project)
    }
    // GitHub Enterprise Server of the same company on port 8443
    expect(parseRemoteUrl('https://git.example.com:8443/team/app.git')).toEqual({ host: 'git.example.com', owner: 'team', repo: 'app' })
    expect(parseRemoteUrl('https://git.example.com:8443/team/sub/app.git')).toBeNull()
  })

  it('a connection that is reached on two ports has both; Azure DevOps and Bitbucket follow the same rule', () => {
    setExtraRemoteHosts([
      { host: 'git.example.com', ports: ['', '8443'], pathPrefix: '', kind: 'gitlab' },
      { host: 'code.example.com', ports: ['7990'], pathPrefix: 'bitbucket', kind: 'bitbucket' },
    ])
    expect(parseRemoteUrl('https://git.example.com:8443/team/sub/app.git')?.kind).toBe('gitlab')
    expect(parseRemoteUrl('https://git.example.com/team/sub/app.git')?.kind).toBe('gitlab')
    expect(parseRemoteUrl('https://git.example.com:9000/team/app.git')).toEqual({ host: 'git.example.com', owner: 'team', repo: 'app' })
    expect(parseRemoteUrl('https://code.example.com:7990/bitbucket/scm/pay/shop.git')).toEqual({ host: 'code.example.com', owner: 'pay', repo: 'shop', kind: 'bitbucket' })
    expect(parseRemoteUrl('https://code.example.com:8443/bitbucket/scm/pay/shop.git')?.kind).toBeUndefined()
  })
})

describe('setExtraRemoteHosts (RPO-3.3: Azure DevOps)', () => {
  afterEach(() => setExtraRemoteHosts(null))
  const azure = { host: 'dev.azure.com', pathPrefix: 'Contoso', kind: 'azure_devops' as const }

  it('reads a clone address with its names decoded, in any case, and the short one', () => {
    setExtraRemoteHosts([azure])
    const expected = { host: 'dev.azure.com', owner: 'contoso/Rückgaben & Zahlung', repo: 'Web Shop', kind: 'azure_devops' as const }
    for (const url of ['https://dev.azure.com/contoso/R%C3%BCckgaben%20%26%20Zahlung/_git/Web%20Shop', 'https://contoso@DEV.azure.com:443/contoso/R%C3%BCckgaben%20&%20Zahlung/_git/Web%20Shop/']) expect(parseRemoteUrl(url)).toEqual(expected)
    expect(parseRemoteUrl('https://dev.azure.com/contoso/_git/Tools')).toEqual({ host: 'dev.azure.com', owner: 'contoso/Tools', repo: 'Tools', kind: 'azure_devops' })
  })

  it('no other organisation, page or host; nor without the connection, as on the desktop', () => {
    setExtraRemoteHosts([azure, { host: 'gitlab.example.com', pathPrefix: '', kind: 'gitlab' }])
    for (const url of ['https://dev.azure.com/fabrikam/Shop/_git/web', 'https://dev.azure.com/contoso/Shop/_git/web/pullrequest/1', 'https://dev.azure.com/contoso/%E0%A4%A/_git/web', 'https://example.com/contoso/Shop/_git/web', 'git@ssh.dev.azure.com:v3/contoso/Shop/web']) expect({ url, kind: parseRemoteUrl(url)?.kind }).toEqual({ url, kind: undefined })
    expect(parseRemoteUrl('https://gitlab.example.com/acme/platform/api.git')?.kind).toBe('gitlab')
    setExtraRemoteHosts(null)
    expect(parseRemoteUrl('https://dev.azure.com/contoso/Shop/_git/web')).toBeNull()
  })
})

describe('setExtraRemoteHosts (RPO-4: Bitbucket)', () => {
  afterEach(() => setExtraRemoteHosts(null))
  const cloud = { host: 'bitbucket.org', pathPrefix: 'contoso', kind: 'bitbucket' as const }
  const server = { host: 'code.example.com', pathPrefix: 'bitbucket', kind: 'bitbucket' as const }

  it("reads the clone addresses of a connected workspace and of a server below its path", () => {
    setExtraRemoteHosts([cloud, server])
    for (const url of ['https://bitbucket.org/contoso/shop.git', 'https://x-token-auth@Bitbucket.org/contoso/shop']) expect(parseRemoteUrl(url)).toEqual({ host: 'bitbucket.org', owner: 'contoso', repo: 'shop', kind: 'bitbucket' })
    expect(parseRemoteUrl('https://bitbucket.org/Contoso/shop.git')).toMatchObject({ owner: 'Contoso', kind: 'bitbucket' })
    expect(parseRemoteUrl('https://code.example.com:8443/bitbucket/scm/pay/shop.git')).toEqual({ host: 'code.example.com', owner: 'pay', repo: 'shop', kind: 'bitbucket' })
    expect(parseRemoteUrl('https://code.example.com/bitbucket/scm/~ada/notes.git')).toMatchObject({ owner: '~ada', repo: 'notes', kind: 'bitbucket' })
  })

  it('no other workspace, page, path or host; nor without the connection, as on the desktop', () => {
    setExtraRemoteHosts([cloud, server])
    for (const url of ['https://bitbucket.org/fabrikam/shop.git', 'https://bitbucket.org/contoso/shop/pull-requests/1', 'https://bitbucket.org/contoso', 'https://code.example.com/scm/pay/shop.git', 'https://code.example.com/other/scm/pay/shop.git', 'https://example.com/contoso/shop.git', 'https://bitbucket.org/contoso/%E0%A4%A']) expect({ url, kind: parseRemoteUrl(url)?.kind }).toEqual({ url, kind: undefined })
    setExtraRemoteHosts(null)
    expect(parseRemoteUrl('https://bitbucket.org/contoso/shop.git')?.kind).toBeUndefined()
  })
})

describe('otherHostName', () => {
  afterEach(() => setExtraRemoteHosts(null))

  it('names a host that is surely not GitHub, by its address or its connection', () => {
    for (const [url, name] of [
      ['https://gitlab.com/group/sub/app.git', 'GitLab'],
      ['git@gitlab.acme.test:group/app.git', 'GitLab'],
      ['git@bitbucket.org:acme/app.git', 'Bitbucket'],
      ['git@ssh.dev.azure.com:v3/acme/Shop/app', 'Azure DevOps'],
      ['https://acme.visualstudio.com/Shop/_git/app', 'Azure DevOps'],
    ] as const) expect(otherHostName(url), url).toBe(name)
    setExtraRemoteHosts([{ host: 'code.acme.test', pathPrefix: '', kind: 'gitlab' }])
    expect(otherHostName('https://code.acme.test/group/sub/app.git')).toBe('GitLab')
  })

  it('says nothing about GitHub, a server under a name of its own, or a folder', () => {
    for (const url of ['https://github.com/acme/app.git', 'git@github.acme.test:acme/app.git', 'https://git.acme.test/acme/app.git', 'https://notgitlab.test/a/b.git', '/srv/git/app.git', '']) expect(otherHostName(url), url).toBeNull()
  })
})
