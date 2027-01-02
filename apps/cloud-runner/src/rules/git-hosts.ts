/** The hosts that a repository is fetched from and pushed to: a set of rules for addresses never cuts them off (CTL-6). */

/** GitHub serves its interface, archives and large files from addresses of their own. */
const OF_GITHUB = ['api.github.com', 'codeload.github.com', 'uploads.github.com', 'objects.githubusercontent.com', 'media.githubusercontent.com', 'github-cloud.githubusercontent.com']
const BESIDE: Readonly<Record<string, readonly string[]>> = { 'github.com': OF_GITHUB, 'bitbucket.org': ['api.bitbucket.org', 'bitbucket.org'] }

/** `besideOwn`: what an installation with a GitHub of its own says, by the host of its addresses: a tenant at `ghe.com` has its interface at `api.<name>.ghe.com`. */
export function gitHostsOf(cloneUrls: readonly string[], besideOwn: Readonly<Record<string, readonly string[]>> = {}): string[] {
  const hosts = new Set<string>()
  for (const cloneUrl of cloneUrls) {
    const url = URL.parse(cloneUrl)
    if (!url?.hostname) continue
    const name = url.hostname.toLowerCase()
    const address = url.port ? `${name}:${url.port}` : name
    hosts.add(address)
    for (const beside of [...(BESIDE[name] ?? []), ...(besideOwn[address] ?? [])]) hosts.add(beside)
  }
  return [...hosts]
}
