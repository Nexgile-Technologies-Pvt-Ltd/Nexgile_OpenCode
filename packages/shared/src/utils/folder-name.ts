/**
 * A slug that comes from outside (a request, a bundle somebody sent) is joined to a folder that is then read, written or
 * removed. `isFolderName` says whether it is the name of one folder there, and not a way out of it: `..`, a path, or
 * nothing at all, which would mean the folder that holds them all.
 */
export function isFolderName(name: unknown): name is string {
  return typeof name === 'string' && name !== '' && name !== '.' && name !== '..' && !/[/\\\0]/.test(name)
}

/** The name, or an error that says which kind of thing it is no name of. */
export function requireFolderName(name: unknown, what: string): string {
  if (!isFolderName(name)) throw new Error(`Invalid ${what}: ${JSON.stringify(String(name).slice(0, 80))}`)
  return name
}
