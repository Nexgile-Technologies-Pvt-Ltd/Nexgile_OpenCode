/** The program that reads a file beside the page (FLW-8): the page answers while it does. */
import { factsFor } from '@nexgile/agent-connectors/catalogue'
import { appsNamed } from '@nexgile/agent-spec/apps'
import { readPackage } from '@nexgile/agent-spec/files'
import { cedarFor } from '../code/cedar'
import { answerQuestions } from '../code/files-worker'
import { judge, open, type Answer, type Question } from './reading'

answerQuestions<Question, Answer>(async (files, question) => {
  if (question.do === 'open') return open(files, question)
  const { after } = question
  const [cedar, apps] = await Promise.all([cedarFor(after), factsFor(appsNamed(readPackage(after).package.model)).catch(() => null)])
  return judge(files, after, { cedar, apps })
})
