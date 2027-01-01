export interface LanguageConfig {
  nativeName: string;
}

/**
 * The languages of the registry (`registry.ts` adds their messages and the words of dates). Whoever only asks which ones there are imports this
 * file: with the registry come all messages, and each agent of a workspace is a program of its own (`apps/cloud-runner/src/__tests__/loaded-at-start.test.ts`).
 */
export const LANGUAGES = {
  en: { nativeName: "English" },
} as const satisfies Record<string, LanguageConfig>;

export type LanguageCode = keyof typeof LANGUAGES;

/** All supported language codes. */
export const SUPPORTED_LANGUAGE_CODES: readonly LanguageCode[] = Object.keys(
  LANGUAGES,
) as LanguageCode[];
