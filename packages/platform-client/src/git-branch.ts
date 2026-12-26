/**
 * The names Git takes for a branch (`git check-ref-format --branch`), checked without a process. Letters of every
 * writing are among them: teams name their branches `发布/5.0` or `release/größe`.
 */
const NEVER_IN_A_BRANCH = /^[./-]|\/\.|\.\.|@\{|[\s~^:?*[\\\p{Cc}]|\/\/|\.lock(?:\/|$)|[/.]$/u

export const isGitBranchName = (name: string): boolean => name.length > 0 && name !== '@' && !NEVER_IN_A_BRANCH.test(name)
