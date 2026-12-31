/** What a commit and a pull request of a project say (STU-11). The words are in English, as those of an export of Specs: Git has one language for all. */
import { wholeText } from '@nexgile/db'
import type { VersionRow } from '../projects/store.ts'

/** The line by which the job finds its own commit again when it was stopped right after it. */
const TRAILER = 'Nexgile-Studio-Version'
/** Versions that one text names. */
const NAMED = 50
const TITLE_CHARS = 200

const numbers = (versions: readonly number[]): string => (versions.length === 1 ? `Version ${versions[0]}` : `Versions ${versions[0]} to ${versions.at(-1)}`)
const byWhom = (v: VersionRow): string => (v.createdByName ? `by ${v.createdByName}` : v.madeBy === 'git' ? 'from Git' : 'by a person who left')
const line = (v: VersionRow): string => `- Version ${v.version}, ${byWhom(v)}${v.message ? `: ${v.message}` : ''}`

/** `earlier`: versions without a commit of their own, whose changes are in this one. `joined`: the commit of somebody else that it was joined with. */
export function commitText(v: VersionRow, title: string, earlier: readonly VersionRow[], joined: string | null): string {
  const more = [
    ...(joined ? [`It holds what was changed in Studio and, up to ${joined.slice(0, 12)}, in Git.`] : []),
    ...(earlier.length > 0 ? [[`${numbers(earlier.map(({ version }) => version))} ${earlier.length === 1 ? 'is' : 'are'} in this commit too:`, ...earlier.slice(-NAMED).map(line)].join('\n')] : []),
  ]
  return [v.message || `Version ${v.version}`, `Version ${v.version} of "${title}", ${byWhom(v)}, in Nexgile Studio.`, ...more, `${TRAILER}: ${v.version}`].join('\n\n')
}

export function versionOfCommit(text: string): number | null {
  const found = new RegExp(`^${TRAILER}: (\\d{1,4})$`, 'm').exec(text)
  return found ? Number(found[1]) : null
}

export function requestText(title: string, versions: readonly VersionRow[], address: string): { title: string; body: string } {
  const newest = versions.at(-1)!
  const name = `${title}: ${newest.message || `version ${newest.version}`}`
  return {
    title: name.length <= TITLE_CHARS ? name : `${wholeText(name.slice(0, TITLE_CHARS - 1))}…`,
    body: [`${numbers(versions.map(({ version }) => version))} of "${title}" in Nexgile Studio.`, versions.slice(-NAMED).map(line).join('\n'), `Each version is one commit. The next versions come to this request until it is merged or closed.\n\n${address}`].join('\n\n'),
  }
}

export const README = 'README.md'

/** The first commit of a repository that was empty: what is in it, and where people change it. A title is shown as it was typed. */
export function readmeOf(repository: string, title: string, folder: string, address: string): { text: string; message: string } {
  const typed = title.replace(/\s+/g, ' ').replace(/[\\`*_{}[\]<>()#+!|~&-]/g, '\\$&')
  const where = folder === '' ? 'This repository' : `The folder \`${folder}\``
  return {
    text: `# ${repository}\n\n${where} holds the files of the project "${typed}" of Nexgile Studio: ${address}\n\nEach version that somebody saves there is a commit here, and a push to the folder is a new version there.\n`,
    message: `Begin ${repository}`,
  }
}

export function branchName(title: string, projectId: string, version: number): string {
  const name = title.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '')
  return `nexgile/studio/${name || 'project'}-${projectId.replaceAll('-', '').slice(-8)}-v${version}`
}
