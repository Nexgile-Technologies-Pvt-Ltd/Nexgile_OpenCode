/**
 * What the Repository templates card of the Git settings page (SCP-9) checks and says, apart from its components: the
 * repository's path as typed or pasted, the rule for names, and the words for what the host said about a saved
 * template and for a refusal.
 */
import { REPOSITORY_TEMPLATE_LIMITS, RepositoryFullName, repositoryNameRuleFault, type RepositoryNameRuleFault, type SavedRepositoryTemplate } from '@nexgile/platform-client'
import { reasonOf, codeOf } from '../../shell/errors'
import { saidMeanwhile } from '../../specs/meanwhile'
import { settingsProblem, type SettingsProblem } from '../settings-errors'

export interface FieldWords {
  key: string
  values?: Record<string, string | number>
}

/** `owner/name` of what a person typed or pasted: an address of the host, with or without `.git`, or the path itself. */
export function templatePathOf(text: string): string {
  let path = text.trim()
  if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname
    } catch {
      return path
    }
    // GitLab's pages of a project are under /-/, GitHub's after the second part
    path = path.split('/-/')[0]!
  }
  return path.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '')
}

/** The host of a pasted address when it is not the one of the chosen Git account: the same path there is another repository. */
function otherHostOf(text: string, host: string | null): string | null {
  const typed = text.trim()
  if (host === null || !/^https?:\/\//i.test(typed) || !URL.canParse(typed)) return null
  const bare = (name: string) => name.toLowerCase().replace(/^www\./, '')
  const pasted = new URL(typed).host
  return bare(pasted) === bare(host) ? null : pasted
}

export function templateFaults(form: { path: string; purpose: string; provider: 'github' | 'gitlab' | null; host: string | null }): { path: FieldWords | null; purpose: FieldWords | null } {
  const path = templatePathOf(form.path)
  const purpose = form.purpose.trim()
  const otherHost = otherHostOf(form.path, form.host)
  return {
    path:
      path === ''
        ? { key: 'web.settings.git.templates.errors.pathRequired' }
        : otherHost !== null
          ? { key: 'web.settings.git.templates.errors.pathOtherHost', values: { host: otherHost, connected: form.host! } }
          : !RepositoryFullName.safeParse(path).success || (form.provider === 'github' && path.split('/').length !== 2)
            ? { key: form.provider === 'gitlab' ? 'web.settings.git.templates.errors.pathInvalidGitLab' : 'web.settings.git.templates.errors.pathInvalid' }
            : null,
    purpose:
      purpose === ''
        ? { key: 'web.settings.git.templates.errors.purposeRequired' }
        : purpose.length > REPOSITORY_TEMPLATE_LIMITS.purposeChars
          ? { key: 'web.settings.git.templates.errors.purposeTooLong', values: { max: REPOSITORY_TEMPLATE_LIMITS.purposeChars } }
          : null,
  }
}

const RULE_KEYS: Readonly<Record<RepositoryNameRuleFault, string>> = {
  empty: 'web.settings.git.templates.errors.ruleEmpty',
  too_long: 'web.settings.git.templates.errors.ruleTooLong',
  characters: 'web.settings.git.templates.errors.ruleCharacters',
  braces: 'web.settings.git.templates.errors.ruleBraces',
  too_many: 'web.settings.git.templates.errors.ruleTooMany',
}

/** Why the typed rule cannot be used, or null; an empty field takes the rule away. */
export function ruleFault(rule: string): FieldWords | null {
  const typed = rule.trim()
  if (typed === '') return null
  const fault = repositoryNameRuleFault(typed)
  return fault === null ? null : { key: RULE_KEYS[fault] }
}

/** What to say after a template was saved: whether it can be used as one now. */
export const CHECK_KEYS: Readonly<Record<SavedRepositoryTemplate['check'], string>> = {
  template: 'web.settings.git.templates.saved',
  not_a_template: 'web.settings.git.templates.savedNotATemplate',
  not_seen: 'web.settings.git.templates.savedNotSeen',
  not_asked: 'web.settings.git.templates.savedNotAsked',
}

export interface TemplateProblem extends SettingsProblem {
  /** The form's field the sentence belongs under. */
  field?: 'path'
  /** Somebody else saved it meanwhile: the list is read again. */
  stale?: boolean
}

export function templateProblem(error: unknown): TemplateProblem {
  const said = saidMeanwhile(error)
  if (said) return said
  const code = codeOf(error)
  if (code === 'name_taken' && reasonOf(error) === 'template_taken') return { key: 'web.settings.git.templates.errors.taken', field: 'path' }
  if (code === 'stale_revision') return { key: 'web.settings.git.templates.errors.stale', stale: true }
  if (code === 'limit_reached') return { key: 'web.settings.git.templates.errors.limit', values: { max: REPOSITORY_TEMPLATE_LIMITS.perOrg } }
  return settingsProblem(error)
}
