/** The program of the check beside the page (STU-6). */
import { factsFor } from '@nexgile/agent-connectors/catalogue'
import { appsNamed } from '@nexgile/agent-spec/apps'
import { readPackage } from '@nexgile/agent-spec/files'
import { cedarFor } from './cedar'
import { answerFor, type CheckAnswer } from './checking'
import { answerQuestions } from './files-worker'

answerQuestions<undefined, CheckAnswer>(async (files) => {
  const read = readPackage(files)
  const [cedar, apps] = await Promise.all([cedarFor(files), factsFor(appsNamed(read.package.model)).catch(() => null)])
  return answerFor(read, cedar, apps)
})
