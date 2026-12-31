/** The hosts that a repository is fetched from and pushed to: a set of rules for addresses never cuts them off (CTL-6). */

/** GitHub serves its interface, archives and large files from addresses of their own. */
const OF_GITHUB = ['api.github.com', 'codeload.github.com', 'uploads.github.com', 'objects.githubusercontent.com', 'media.githubusercontent.com', 'github-cloud.githubusercontent.com']
const BESIDE: Readonly<Record<string, readonly string[]>> = { 'github.com': OF_GITHUB, 'bitbucket.org': ['api.bitbucket.org', 'bitbucket.org'] }

export function gitHostsOf(cloneUrls: readonly string[]): string[] {
  const hosts = new Set<string>()
  for (const address of cloneUrls) {
    const url = URL.parse(address)
    if (!url?.hostname) continue
    const name = url.hostname.toLowerCase()
    hosts.add(url.port ? `${name}:${url.port}` : name)
    for (const beside of BESIDE[name] ?? []) hosts.add(beside)
  }
  return [...hosts]
}
