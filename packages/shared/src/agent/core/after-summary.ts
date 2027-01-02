/** What a chat is told again right behind the summary that took the place of its older part: how much of it there may be. */

const CHARACTERS_PER_TOKEN = 4
export const AFTER_SUMMARY_MAX_CHARS = 60_000

/** At most a sixteenth of what the model can hold, so that these words never bring the next shortening on. */
export const afterSummaryCharacters = (contextWindow: number): number =>
  Math.max(2_000, Math.min(AFTER_SUMMARY_MAX_CHARS, Math.floor((contextWindow * CHARACTERS_PER_TOKEN) / 16)))

export const AFTER_SUMMARY_INTRO =
  'The app wrote this, not the person. The older part of this chat is a summary now. What was told at its beginning still holds, and here it stands again as it is now. Go on with your work; this asks for no answer.'
