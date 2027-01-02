/** The words of the history for a state and for why there is a copy, as its page shows them, so that somebody can search for them. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { type AppLanguageCode, STUDIO_HOSTED_COPY_STATES, STUDIO_HOSTED_RESTORE_STATES, STUDIO_HOSTED_UPDATE_STATES } from '@nexgile/platform-client'
import { wordsIn } from '../../../../languages/texts.ts'

export interface CodesFound {
  copies: string[]
  why: string[]
  restores: string[]
  /** Of a restore that the program tried. `failed` is every other end than `done`. */
  tried: string[]
  updates: string[]
}
/** Those whose words have this text in them. */
export function codesWith(find: string, language: AppLanguageCode): CodesFound {
  const [t, words] = [wordsIn(language), lookedFor(find)]
  const having = (codes: readonly string[], keyOf: (code: string) => string) => codes.filter((code) => lookedFor(t(keyOf(code))).includes(words))
  return {
    copies: having(STUDIO_HOSTED_COPY_STATES, (state) => `studio.hosted.history.state.${state}`),
    why: having(['daily', 'update', 'restore'], (why) => `studio.hosted.history.why.${why}`),
    restores: having(STUDIO_HOSTED_RESTORE_STATES, (state) => `studio.hosted.copies.state.${state}`),
    tried: having(['done', 'failed'], (end) => `studio.hosted.copies.tried.${end === 'done' ? 'same' : end}`),
    updates: having(STUDIO_HOSTED_UPDATE_STATES, (state) => `studio.hosted.updates.state.${state}`),
  }
}
