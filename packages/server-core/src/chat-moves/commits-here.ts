/** Which commits of a chat's folders this side has already: only the others have to come along (CLI-5, CLI-6). */
import { existsSync } from 'node:fs'
import { gitSays } from './git-call'
import { inFolder } from './git-look'
import type { AskedFolder } from './send'

/** `checkouts`: of each folder, in the same order, the checkout of its repository here; a folder inside of another one lies in that one's. */
export async function commitsHere(folders: ReadonlyArray<Pick<AskedFolder, 'at' | 'inside' | 'commits'>>, checkouts: ReadonlyArray<string | null>): Promise<string[][]> {
  return Promise.all(folders.map(async (folder, i) => {
    let place = checkouts[i] ?? null
    const inner: string[] = []
    for (let at = folder; at.inside !== undefined && at.inside < i; at = folders[at.inside]!) {
      inner.unshift(at.at ?? '')
      place = checkouts[at.inside] ?? place
    }
    if (!place || inner.some(name => name.split('/').includes('..'))) return []
    const root = inner.length ? inFolder(place, inner.join('/')) : place
    if (!existsSync(root) || (inner.length && !existsSync(inFolder(root, '.git')))) return []
    const found: string[] = []
    for (const sha of folder.commits) if (await gitSays(root, ['cat-file', '-e', `${sha}^{commit}`])) found.push(sha)
    return found
  }))
}
