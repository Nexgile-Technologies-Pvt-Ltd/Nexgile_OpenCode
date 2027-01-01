/** The causes of a break as the page of the state says them, so that somebody can search for these words. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { type AppLanguageCode, STUDIO_HOSTED_CAUSES, type StudioHostedCause } from '@nexgile/platform-client'
import { wordsIn } from '../../../languages/texts.ts'

export const causesWith = (find: string, language: AppLanguageCode): StudioHostedCause[] => {
  const [t, words] = [wordsIn(language), lookedFor(find)]
  return STUDIO_HOSTED_CAUSES.filter((cause) => lookedFor(t(`studio.hosted.cause.${cause}`)).includes(words))
}
