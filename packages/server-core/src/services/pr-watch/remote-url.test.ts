import { afterEach, describe, expect, it } from 'bun:test'
import { graphqlEndpoint, parseRemoteUrl, setExtraRemoteHosts } from './remote-url'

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
