/**
 * RUN-19: which repository names reach a runner, and where each is checked out. GitHub's `owner/name` as before;
 * GitLab's project paths with subgroups and generic servers' paths; `/data/workspace/<full name>` unless that folder is,
 * contains or sits in another repository's, then under the clone URL's host.
 */
import { describe, expect, test } from 'bun:test'
import { REPOSITORY_MOUNT_ROOT, repositoryMountPaths, runnerRepositoryName } from '../control.ts'

describe('runnerRepositoryName', () => {
  test("GitHub's owner/name only; GitLab's group/sub/project; a generic server's path of one or more segments", () => {
    expect(runnerRepositoryName('github', 'acme/api')).toBe(true)
    expect(runnerRepositoryName('github', 'acme/platform/api')).toBe(false)
    expect(runnerRepositoryName('gitlab', 'acme/platform/api')).toBe(true)
    expect(runnerRepositoryName('gitlab', `${'g/'.repeat(21)}p`)).toBe(true)
    expect(runnerRepositoryName('gitlab', `${'g/'.repeat(22)}p`)).toBe(false)
    expect(runnerRepositoryName('gitlab', 'api')).toBe(false)
    expect(runnerRepositoryName('generic', 'api')).toBe(true)
    expect(runnerRepositoryName('generic', 'scm/tools')).toBe(true)
  })

  test("Azure DevOps' organisation/project/repository: three parts, the last two with spaces, umlauts and other signs (RPO-3.3)", () => {
    for (const name of ['contoso/Shop/web', 'contoso/Rückgaben & Zahlung/Web Shop', "contoso/日本語/it's (new) #2 100%", 'contoso/..a/b..']) expect([name, runnerRepositoryName('azure_devops', name)]).toEqual([name, true])
    for (const name of ['contoso/Shop', 'contoso/a/b/c', 'conto so/Shop/web', 'contoso/../web', 'contoso/Shop/.', 'contoso//web', 'contoso/Shop/', 'contoso/a\\b/web', 'contoso/Shop/we\nb', 'contoso/Shop/we\u0000b', `contoso/Shop/${'a'.repeat(101)}`]) {
      expect([name, runnerRepositoryName('azure_devops', name)]).toEqual([name, false])
    }
    // the other hosts stay as strict as they were
    for (const provider of ['github', 'gitlab', 'generic']) expect(runnerRepositoryName(provider, 'contoso/Rückgaben & Zahlung/Web Shop')).toBe(false)
  })

  test('refuses . and .. segments, empty segments, odd characters and names over 200 characters', () => {
    for (const provider of ['github', 'gitlab', 'generic']) {
      for (const name of ['acme/..', '../acme', 'acme/./api', 'acme//api', '/acme/api', 'acme/api/', 'acme/a b', 'acme/a%2Fb', 'acme\\api', `acme/${'a'.repeat(200)}`]) {
        expect(runnerRepositoryName(provider, name)).toBe(false)
      }
    }
  })
})

describe('repositoryMountPaths', () => {
  const gh = (fullName: string) => ({ provider: 'github', fullName, cloneUrl: `https://github.com/${fullName}.git` })
  const gl = (fullName: string, host = 'gitlab.example.com') => ({ provider: 'gitlab', fullName, cloneUrl: `https://${host}/${fullName}.git` })

  test('each repository under its full name when nothing clashes', () => {
    expect(repositoryMountPaths([gh('acme/web'), gl('acme/platform/api'), { provider: 'generic', fullName: 'scm/tools', cloneUrl: 'https://git.example.org/scm/tools.git' }])).toEqual([
      `${REPOSITORY_MOUNT_ROOT}/acme/web`,
      `${REPOSITORY_MOUNT_ROOT}/acme/platform/api`,
      `${REPOSITORY_MOUNT_ROOT}/scm/tools`,
    ])
  })

  test("GitHub's keeps its folder; a GitLab repository that is, holds or sits in another's goes under its host (any case)", () => {
    expect(repositoryMountPaths([gl('Acme/API'), gh('acme/api')])).toEqual([`${REPOSITORY_MOUNT_ROOT}/gitlab.example.com/Acme/API`, `${REPOSITORY_MOUNT_ROOT}/acme/api`])
    expect(repositoryMountPaths([gh('acme/platform'), gl('acme/platform/api')])[1]).toBe(`${REPOSITORY_MOUNT_ROOT}/gitlab.example.com/acme/platform/api`)
    expect(repositoryMountPaths([gl('acme/platform/api'), gl('acme/platform')])).toEqual([`${REPOSITORY_MOUNT_ROOT}/acme/platform/api`, `${REPOSITORY_MOUNT_ROOT}/gitlab.example.com/acme/platform`])
    // Two hosts with one path: the second goes under its host, with its port as _port
    expect(repositoryMountPaths([gl('acme/api'), gl('acme/api', 'git.example.com:8443')])).toEqual([`${REPOSITORY_MOUNT_ROOT}/acme/api`, `${REPOSITORY_MOUNT_ROOT}/git.example.com_8443/acme/api`])
  })

  test('a renamed repository keeps its folder, before one that has the earlier name now, whoever is listed first (#2305)', () => {
    const renamed = { ...gh('acme/webshop'), folderName: 'acme/shop' }
    expect(repositoryMountPaths([gh('acme/shop'), renamed])).toEqual([`${REPOSITORY_MOUNT_ROOT}/github.com/acme/shop`, `${REPOSITORY_MOUNT_ROOT}/acme/shop`])
    expect(repositoryMountPaths([renamed, gh('acme/webshop-docs')])).toEqual([`${REPOSITORY_MOUNT_ROOT}/acme/shop`, `${REPOSITORY_MOUNT_ROOT}/acme/webshop-docs`])
    // two that changed their names with each other
    expect(repositoryMountPaths([{ ...gh('acme/b'), folderName: 'acme/a' }, { ...gh('acme/a'), folderName: 'acme/b' }])).toEqual([`${REPOSITORY_MOUNT_ROOT}/acme/a`, `${REPOSITORY_MOUNT_ROOT}/acme/b`])
    expect(repositoryMountPaths([{ ...gl('other/place/api'), folderName: 'acme/platform/api' }, gl('acme/platform')])).toEqual([`${REPOSITORY_MOUNT_ROOT}/acme/platform/api`, `${REPOSITORY_MOUNT_ROOT}/gitlab.example.com/acme/platform`])
  })

  test('a host folder that clashes too gets a number; an unreadable clone URL a placeholder folder', () => {
    const paths = repositoryMountPaths([gh('localhost/acme'), gh('acme/api'), { provider: 'gitlab', fullName: 'acme/api', cloneUrl: 'https://localhost/acme/api.git' }])
    expect(paths[2]).toBe(`${REPOSITORY_MOUNT_ROOT}/localhost_2/acme/api`)
    expect(repositoryMountPaths([gh('acme/api'), { provider: 'gitlab', fullName: 'acme/api', cloneUrl: 'not a url' }])[1]).toBe(`${REPOSITORY_MOUNT_ROOT}/_/acme/api`)
    expect(new Set(paths.map((p) => p.toLowerCase())).size).toBe(paths.length)
  })
})
