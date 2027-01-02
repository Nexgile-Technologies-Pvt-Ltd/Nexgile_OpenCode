/** Files that open only with a password. docs/agents/locked-files.md */
export { ASKS_NOBODY, type FilePasswords, filePasswordsSchema, fileOfPasswordKey, type PasswordAnswer, passwordKey, PasswordQuestions, type PasswordQuestionsDeps, type PasswordRules } from './questions.ts'
export { LockedFiles, type LockedFilesDeps, MOST_OWN_PASSWORDS, type Opening, type OwnPassword, REST_AFTER_WRONG_MS } from './service.ts'
