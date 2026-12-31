/**
 * What the check of public code says to the thread that wrote the lines and in the pull request (SCN-7). Names of projects, their files and licences come from outside
 * (a registry, or the service that an admin entered): only letters that such a name has are taken over, so that they are no instruction, no link and
 * no command of a Git server, whatever stands in them.
 */
import type { RunnerPublicCodeCheck } from '@nexgile/platform-client/internal'

type Hit = RunnerPublicCodeCheck['hits'][number]

/** So often a thread is told to write lines of one branch anew. After that a person decides. */
export const REWRITES = 3
const SHOWN = 20

const outside = (text: string, most = 120, between = '-'): string =>
  text.replace(/[^\p{L}\p{N}@/.:+_()-]+/gu, ' ').replace(/\/{2,}/g, '/').trim().slice(0, most).replaceAll(' ', between) || 'without a name'
/** A path of the repository itself, for a line of text and for Markdown. */
const own = (path: string): string => path.replace(/[`\p{Cc}\u2028\u2029]/gu, "'").slice(0, 300)
const project = ({ name, version, licence }: Hit['project']): string => `${outside(name)}${version ? ` ${outside(version, 60)}` : ''} (${outside(licence, 120, ' ')})`

const inWords = (h: Hit): string =>
  `${h.path ? own(h.path) : 'a file'}, lines ${h.from} to ${h.to}: ${h.alike}% like ${h.theirPath ? `${outside(h.theirPath, 200)} of ` : ''}${project(h.project)}${h.also.length ? `; also in ${h.also.slice(0, 3).map(project).join(', ')}` : ''}`
const list = (hits: readonly Hit[], line: (h: Hit) => string): string => [...hits.slice(0, SHOWN).map((h) => `- ${line(h)}`), ...(hits.length > SHOWN ? [`- and ${hits.length - SHOWN} more`] : [])].join('\n')

/**
 * Why the lines have to be written anew. `times`: how often this branch was told so, this time counted. `isPushed`: the pull request is there already.
 * `isBehind`: they are written anew here, and the Git server does not have that commit yet.
 */
export function rewriteWords(hits: readonly Hit[], times: number, { isPushed = false, isBehind = false }: { isPushed?: boolean; isBehind?: boolean } = {}): string {
  const asked = hits.filter((h) => h.action === 'rewrite')
  if (isBehind) return `The pull request was not opened: the branch at the Git server still has lines that are like public code. They are not here any more, but that commit did not go there yet.\n\n${list(asked, inWords)}\n\nCommit, push the branch with a command of its own, and open the pull request after that.`
  const what = isPushed ? 'The pull request holds new lines that are like public code, and it is not merged by itself while they are there.' : 'The pull request was not opened: some of its new lines are like public code.'
  const next = times < REWRITES
    ? `Write these lines anew from what they have to do, or leave them out if they are not needed. Do not copy them again from there or from memory: another structure is wanted, other names or another formatting are found too. Run the tests, ${isPushed ? 'commit and push' : 'commit, push, and open the pull request again'}.`
    : `This branch was told so ${times} times. Stop here and do not try another way to open or merge it. Tell the person which lines these are and which project they are like. An owner or an admin can allow that project, or change what happens with its licence, under Searches, "Copied from public code?".`
  return `${what} The organisation's rule for their licence is that they are written anew.\n\n${list(asked, inWords)}\n\n${next}`
}

export const heldWords = (isPushed: boolean): string =>
  `${isPushed ? 'The pull request is not merged by itself' : 'The pull request was not opened'}: nobody could compare its new lines with public code just now, and the organisation wants that first. ${
    isPushed ? 'It is looked at again by itself.' : 'Try again in some minutes. If it stays so, an owner or an admin of the organisation sees why under Searches, "Copied from public code?".'}`

const inMarkdown = (h: Hit): string =>
  `\`${own(h.path)}\`, lines ${h.from} to ${h.to}: ${h.alike}% like \`${project(h.project)}\`${h.theirPath ? `, \`${outside(h.theirPath, 200)}\`` : ''}${h.also.length ? `, also in ${h.also.slice(0, 3).map((p) => `\`${project(p)}\``).join(', ')}` : ''}`

/** The section of the description; empty when everything was compared and there is nothing to name. */
export function sectionOf({ state, hits }: Pick<RunnerPublicCodeCheck, 'state' | 'hits'>): string {
  const named = hits.filter((h) => h.action !== 'nothing')
  const parts: string[] = []
  if (named.length) {
    parts.push(`### New lines that are like public code\n\n${list(named, inMarkdown)}`)
    const anew = named.filter((h) => h.action === 'rewrite').length
    parts.push(anew ? `${anew === named.length ? 'These lines are' : `${anew} of these are`} to be written anew before this is merged.` : 'Look at the licence before this is merged: most ask that the authors are named.')
  }
  if (state === 'not_checked') parts.push('**Not compared with public code:** nobody could compare the new lines. This does not say that none of them is copied.')
  else if (state === 'partly') parts.push('Some of the new lines were not compared with public code.')
  return parts.join('\n\n')
}
