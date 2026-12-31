/** What a model is shown of a repository (choose.ts), read from the Git host at one commit, with every value that looks like a secret taken out. */
import { ENVIRONMENT_FILE, type EnvironmentFiles, isEnvironmentFile } from '@nexgile/shared/environments'
import { RepositoryRules, RULE_FILE_MAX_BYTES, ruleFilesOf } from '@nexgile/shared/codebase-index/repository-rules'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { textOfSource } from '../../specs/repo-sync/files-once.ts'
import { blobUpTo } from '../../specs/repo-sync/git-host.ts'
import { type Connected, entriesAt, headOf, type SourceEnv, sourceErrorOf } from '../../wiki/source.ts'
import { filesToShow, pathsOnAPage } from './choose.ts'
import type { ShownFile } from './question.ts'

const FILE_BYTES = 400_000
const AT_ONCE = 6

/** npm's and Yarn's name and password in one, which a general look for secrets does not know: `//registry/:_auth=bmFtZTpwYXNz`. */
const withoutSecrets = (text: string): string => redactSecretsInText(text).replace(/^([^=\n]{0,300}\b_auth[ \t]*=|[ \t]*npmAuthIdent:)[^\n]*$/gm, '$1 [REDACTED]')

export interface RepositoryText {
  commit: string
  files: ShownFile[]
  /** The other paths, on a page. */
  paths: string
  /** The files of the described folder that a build reads besides ours, by their names from that folder. */
  others: EnvironmentFiles
  /** Where the description goes: `.yaml`, or the `.yml` that is there. */
  target: string
  /** What stands there now. */
  before: string | null
  isEmpty: boolean
}

export async function readRepository(env: Pick<SourceEnv, 'db'>, at: Connected, folder: string): Promise<RepositoryText> {
  const head = await headOf(at)
  try {
    const blobs = new Map((await entriesAt(env, at, head)).filter((entry) => entry.type === 'blob' && entry.mode !== '120000').map((entry) => [entry.path, entry]))
    const bytesOf = (path: string, most: number) => blobUpTo(at.host, at.ref, blobs.get(path)!.sha, most)
    // what the team keeps from agents (.nexgileignore), and copied or generated folders, are not there for the model either
    const ruleFiles = []
    for (const path of ruleFilesOf(blobs.keys())) {
      const bytes = await bytesOf(path, RULE_FILE_MAX_BYTES)
      if (bytes) ruleFiles.push({ path, text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) })
    }
    const rules = new RepositoryRules({ files: [...blobs.keys()], ruleFiles, blobs: true })
    // `type`: the index does not search files of this kind (`.python-version`, `.nvmrc`, `.npmrc`), but they say what the machine needs
    const isHidden = (path: string): boolean => {
      const { verdict, cause } = rules.verdict(path, null)
      return cause !== 'type' && ['ignored', 'setting', 'dependency'].includes(verdict)
    }
    const paths = [...blobs.keys()].filter((path) => !isHidden(path))
    const wanted = filesToShow(paths, folder)
    const texts: Array<string | null> = Array.from({ length: wanted.length }, () => null)
    let next = 0
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      while (next < wanted.length) {
        const i = next++
        const bytes = await bytesOf(wanted[i]!, FILE_BYTES)
        const text = bytes && textOfSource(bytes)
        if (text && !text.includes('\0')) texts[i] = text
      }
    }))
    const files = wanted.flatMap((path, i) => (texts[i] ? [{ path, text: withoutSecrets(texts[i]) }] : []))
    const inFolder = folder === '' ? '' : `${folder}/`
    const own = [ENVIRONMENT_FILE, ENVIRONMENT_FILE.replace(/\.yaml$/, '.yml')].map((name) => `${inFolder}${name}`)
    const target = own.find((path) => blobs.has(path)) ?? own[0]!
    const others: Record<string, string> = {}
    wanted.forEach((path, i) => {
      const name = path.slice(inFolder.length)
      if (path.startsWith(inFolder) && isEnvironmentFile(name) && !own.includes(path) && texts[i]) others[name] = texts[i]
    })
    return {
      commit: head.commitSha, files, paths: pathsOnAPage(paths, folder), others, target,
      before: blobs.has(target) ? (texts[wanted.indexOf(target)] ?? '') : null, isEmpty: paths.length === 0,
    }
  } catch (err) {
    throw sourceErrorOf(err)
  }
}
