/**
 * **Let the agent propose** (SCP-6): the agent drawer on a new chat with the request filled in and the project's copy of
 * the built-in skill **Questions for each role** chosen. The person reads the request and sends it; the agent's sets then
 * wait on the page, and ask nobody by themselves.
 */
import { askAboutTopics } from '../topics/ask-agent'
import { QUESTIONS_SKILL_SOURCE } from './model'

export function askForQuestions(at: { orgId: string; projectId: string }, request: string, from: Element | null): void {
  askAboutTopics(at, request, QUESTIONS_SKILL_SOURCE, from)
}
