/**
 * A Runtime that is older than Studio. Studio changes every day, and a company updates its Runtime once a month, so a version of a project often says something
 * that came later than the Runtime in which somebody tries it. That Runtime names it as a mistake of the package ("There is no field …"), because it knows nothing
 * else, and whoever reads that looks for a mistake that is not there. So when its check finds something and today's check finds nothing, Studio says what is so.
 */
import type { StudioLinkAnswer } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { readFiles } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import type { Texts } from '../reading/tasks.ts'

/** How the words of every Runtime begin whose own check refuses a version. Before tests and rounds it names the file at once. */
const FOUND = 'The check of the package finds an error: '
/** What a Runtime says that writes changes: it names no file. */
const UNNAMED = 'This version of the package has mistakes, so nothing can be tried with it.'
/** After the field that it does not know, it names all those that it knows. */
const KNOWN = / Possible here: [\s\S]*$/

/** What the Runtime found in which file, or null when its answer is about something else. */
function foundIn(message: string, files: Texts): string | null {
  if (message.startsWith(UNNAMED)) return ''
  const found = message.startsWith(FOUND) ? message.slice(FOUND.length) : message
  return files.some(([path]) => found.startsWith(`${path}:`)) ? found.replace(KNOWN, '') : null
}

/** The answer of the Runtime with the words that a person has to hear. */
export async function fromOlder(tx: OrgTx, { projectId, version }: { projectId: string; version: number }, answer: StudioLinkAnswer): Promise<StudioLinkAnswer> {
  if (!('failed' in answer) || (answer.failed !== 'package_refused' && answer.failed !== 'could_not_run')) return answer
  const files = (await readFiles(tx, projectId, version)).map(({ path, content }): Texts[number] => [path, content])
  const found = foundIn(answer.message, files)
  if (found === null || !(await packageReading().isSound(files))) return answer
  const what = found === '' ? '' : ` It does not know this yet: ${found}`
  return { ...answer, message: `This Runtime is older than Studio, and version ${version} says something that came later. Install a newer version of the Runtime.${what}` }
}
