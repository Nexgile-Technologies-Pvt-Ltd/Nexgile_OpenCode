/** The form for the web (CNX-10, docs/agents/web.md): what is never told outside, and when another administrator has to agree. */
import { type Draft, type Form, isShown, linesOf, YES } from '../http-services/form.ts'

/** What stays here when the settings say nothing about it, as the Runtime has it. */
export const USUALLY_HIDDEN: readonly string[] = ['card', 'iban', 'us_ssn', 'email', 'secret']
export const hiddenOf = ({ more }: Draft, usual: readonly string[] = USUALLY_HIDDEN): readonly string[] => (more?.hide as string[] | undefined) ?? usual

/** The same draft with one of them hidden or told. What is usual anyway is not written down. */
export function hiding(draft: Draft, kind: string, isHidden: boolean, usual: readonly string[] = USUALLY_HIDDEN): Draft {
  const others = hiddenOf(draft, usual).filter((one) => one !== kind)
  const hide = isHidden ? [...others, kind] : others
  const { hide: _, ...rest } = draft.more ?? {}
  const isUsual = hide.length === usual.length && usual.every((one) => hide.includes(one))
  return { ...draft, more: isUsual ? rest : { ...rest, hide } }
}

/** Sites have to be named, except where packages alone come from. So nobody is asked for a site then, and the settings say that there is none. */
export const webForm = (form: Form): Form => ({ ...form, fields: form.fields.map((field) => (field.name === 'sites' ? { ...field, isRequired: false } : field)), asWritten: (settings) => ({ sites: [], ...settings }) })
export const lacksSites = ({ values }: Draft): boolean => linesOf(values.sites).length === 0 && (!isShown({ values }, 'packages') || (values.search ?? '') !== '' || isShown({ values }, 'browser') || isShown({ values }, 'programs'))

const KINDS_OF_PACKAGES = ['npm', 'pypi', 'maven'] as const
/** From one place more packages can come, or they come from another one. */
function moreComes(before: Draft, now: Draft, kind: (typeof KINDS_OF_PACKAGES)[number]): boolean {
  const place = `packages.${kind}`
  const [had, has] = [before, now].map((draft) => isShown(draft, 'packages') && isShown(draft, place))
  if (!has) return false
  const text = ({ values }: Draft, field: string): string => (values[`${place}.${field}`] ?? '').trim()
  const lines = (draft: Draft, field: string): string[] => linesOf(text(draft, field))
  const added = (field: string): boolean => lines(now, field).some((one) => !lines(before, field).includes(one))
  const isOpened = lines(before, 'only').length > 0 && (lines(now, 'only').length === 0 || added('only'))
  const accountOf = (draft: Draft): string => (isShown(draft, `${place}.login`) ? text(draft, 'login.name') : '')
  return !had || text(before, 'address') !== text(now, 'address') || isOpened || added('hosts') || (accountOf(now) !== '' && accountOf(now) !== accountOf(before))
}

/** Whether `wide` covers this site: the same one, or `*.example.com` for everything below it. */
const isWithin = (site: string, wide: string): boolean => wide === '*' || site === wide || (wide.startsWith('*.') && site.replace(/^\*/, '').endsWith(wide.slice(1)))

/** More can be opened, or more goes out. The Runtime decides it by the same rules (`webAllowsMore`), and this only says so beforehand. */
export function webAllowsMore(before: Draft, now: Draft): boolean {
  const lines = ({ values }: Draft, field: string): string[] => linesOf(values[field])
  /** With which account an agent signs in on which site. */
  const accounts = ({ entries }: Draft): string[] => (entries?.sign_ins ?? []).map(({ name, values }) => `${name.trim()} ${(values.name ?? '').trim()}`).filter((one) => one !== ' ')
  const isMore = (field: string): boolean => lines(now, field).some((one) => !lines(before, field).some((wide) => isWithin(one, wide)))
  return (
    ['sites', 'inside', 'forms'].some(isMore) ||
    accounts(now).some((one) => !accounts(before).includes(one)) ||
    lines(before, 'never').some((one) => !lines(now, 'never').includes(one)) ||
    hiddenOf(before).some((one) => !hiddenOf(now).includes(one)) ||
    ['browser', 'programs'].some((field) => now.values[field] === YES && before.values[field] !== YES) ||
    KINDS_OF_PACKAGES.some((kind) => moreComes(before, now, kind))
  )
}
