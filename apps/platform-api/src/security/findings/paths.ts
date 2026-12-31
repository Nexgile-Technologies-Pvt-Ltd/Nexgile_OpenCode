/**
 * The files that a scanner names, from the root of the repository (SCN-1). Many tools write where a file was on the machine that ran them:
 * `/home/runner/work/shop/shop/src/a.ts`, `D:\\a\\1\\s\\src\\a.ts`, `/builds/acme/shop/src/a.ts`. Pure.
 */

/** Folders into which the machines of the usual build systems put a repository. `*` is one folder. */
const BUILD_FOLDERS = ['github/workspace', 'home/runner/work/*/*', 'home/vsts/work/*/s', '*/a/*/s', 'a/*/*', 'opt/atlassian/pipelines/agent/build', 'workspaces/*', 'workspace', 'usr/src/app'].map((folder) => folder.split('/'))

/** Whether it is where a file was on some machine, and not in the repository. */
export const isOnMachine = (path: string): boolean => /^(?:[\\/]|[a-z]:[\\/])/i.test(path)

const segments = (path: string): string[] => path.replace(/^[a-z]:/i, '').split(/[\\/]+/).filter((part) => part !== '')

/** The path in the repository, when the name of the repository or the folder of a build system says where that begins; or null. */
export function inRepository(path: string, repositoryName: string): string | null {
  const parts = segments(path)
  const name = repositoryName.split('/').at(-1)!.toLowerCase()
  const at = parts.slice(0, -1).findIndex((part) => part.toLowerCase() === name)
  if (at >= 0) {
    let from = at + 1
    // a build system puts a repository into a folder of its name in a folder of its name
    while (from < parts.length - 1 && parts[from]!.toLowerCase() === name) from++
    return parts.slice(from).join('/')
  }
  for (const folder of BUILD_FOLDERS) {
    if (parts.length > folder.length && folder.every((part, i) => part === '*' || part === parts[i])) return parts.slice(folder.length).join('/')
  }
  return null
}

/** What it may be in the repository, without one folder more each time: the first that is there is it. */
export function candidates(path: string, max = 8): string[] {
  const parts = segments(path)
  return Array.from({ length: Math.min(max, parts.length) }, (_, i) => parts.slice(i).join('/'))
}
