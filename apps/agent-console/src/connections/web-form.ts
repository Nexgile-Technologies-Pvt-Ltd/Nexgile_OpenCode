/** The form for the web (CNX-10, docs/agents/web.md): what is never told outside, and when another administrator has to agree. */
import { type Draft, linesOf, YES } from '../http-services/form.ts'

/** What stays here when the settings say nothing about it, as the Runtime has it. */
export const USUALLY_HIDDEN: readonly string[] = ['card', 'iban', 'us_ssn', 'email', 'secret']
export const hiddenOf = ({ more }: Draft): readonly string[] => (more?.hide as string[] | undefined) ?? USUALLY_HIDDEN

/** The same draft with one of them hidden or told. What is usual anyway is not written down. */
export function hiding(draft: Draft, kind: string, isHidden: boolean): Draft {
  const others = hiddenOf(draft).filter((one) => one !== kind)
  const hide = isHidden ? [...others, kind] : others
  const { hide: _, ...rest } = draft.more ?? {}
  const isUsual = hide.length === USUALLY_HIDDEN.length && USUALLY_HIDDEN.every((one) => hide.includes(one))
  return { ...draft, more: isUsual ? rest : { ...rest, hide } }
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
    (now.values.browser === YES && before.values.browser !== YES)
  )
}
