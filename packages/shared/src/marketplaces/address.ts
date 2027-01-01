/**
 * Which place an address of a marketplace or a plugin names, however it is written: `acme/plugins`, `https://github.com/acme/plugins.git` and
 * `git@github.com:acme/plugins.git` are one. The rules of an organisation (CTL-14, plugins/rules.ts) are compared by it, also by the platform. Browser-safe.
 */
export function marketplaceAddressKey(address: string): string {
  let url = address.trim().replace(/#.*$/, '').replace(/\/+$/, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  if (/^file:\/\//i.test(url)) url = url.replace(/^file:\/\//i, '');
  if (/^(?:[a-z]:)?[\\/]/i.test(url)) return `path:${url}`;
  if (/^[\w.-]+\/[\w.-]+$/.test(url) && !/^[\w-]+(?:\.[\w-]+)+\//.test(url)) return `github.com/${url}`.toLowerCase();
  const plain = url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^[^/@]*@/, '');
  // `host:owner/repo` of SSH; a port stays one
  return plain.replace(/^([^/:]+):(?!\d+(?:\/|$))/, '$1/').replace(/^www\./i, '').replace(/^ssh\.github\.com(?::443)?\//i, 'github.com/').replace(/^([^/:]+):(?:443|22)\//, '$1/').toLowerCase();
}
