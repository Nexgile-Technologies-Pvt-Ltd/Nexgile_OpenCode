/**
 * What an agent wrote about an incident (AUT-6), as it may be kept, shown and told. It read logs, and logs hold keys and data about customers.
 *
 * - `shownReport`: the report as it is stored and as its page shows it: secrets and data about people are hidden.
 * - `toldWords`: one text for a channel, where more people read: the addresses of servers are hidden too, and every link that is not one of ours.
 * - `openLink`: a link from the report, only when it leads to a place that belongs to the incident: a repository of the organisation, the tool that sent
 *   the alarm, or this service. A log line can hold any address, and nobody is led there because of it.
 */
import type { IncidentReport } from '@nexgile/platform-client'
import { maskSecretLines } from '@nexgile/shared/artifacts/secret-check'
import { maskPersonalData } from '@nexgile/shared/personal-data'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { hideIn } from '../feedback/alarms/hide.ts'
import { pullRequestPage } from '../specs/repo-sync/host-pages.ts'

export const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1).toWellFormed()}…`)
export const shownWords = (text: string): string => maskPersonalData(maskSecretLines(redactSecretsInText(text), undefined, { named: true }).text).text

/** The texts of a report, each with what `say` makes of it; its links with what `link` does. */
function mapped(report: IncidentReport, say: (text: string, max: number) => string, link: (url: string) => string | null): IncidentReport {
  const source = <S extends { name: string; url?: string | undefined }>(one: S): S => {
    const { url, ...rest } = one
    const kept = url ? link(url) : null
    return { ...rest, name: say(one.name, 200), ...(kept ? { url: kept } : {}) } as S
  }
  const fact = (one: { text: string; source: { name: string; url?: string | undefined } }) => ({ text: say(one.text, 400), source: source(one.source) })
  return {
    ...report,
    title: say(report.title, 200),
    summary: say(report.summary, 1_000),
    ...(report.effect === undefined ? {} : { effect: say(report.effect, 500) }),
    causes: report.causes.map((cause) => ({
      ...cause, what: say(cause.what, 300), ...(cause.change ? { change: source(cause.change) } : {}), speaksFor: cause.speaksFor.map(fact), speaksAgainst: cause.speaksAgainst.map(fact),
    })),
    doNow: say(report.doNow, 1_000),
    ...(report.repair === undefined ? {} : { repair: say(report.repair, 1_000) }),
    notLooked: report.notLooked.map(({ what, why }) => ({ what: say(what, 400), why: say(why, 400) })),
    times: report.times.map((time) => ({ ...time, text: say(time.text, 300), source: source(time.source) })),
    later: report.later.map((one) => say(one, 300)),
  }
}

/** Kept with its links as they are: which of them are shown is said when somebody looks (`withOpenLinks`), because the hosts of an organisation change. */
export const shownReport = (report: IncidentReport): IncidentReport => mapped(report, (text, max) => cut(shownWords(text), max), (url) => (shownWords(url) === url ? url : null))

const host = (url: string): string | null => {
  try {
    const { protocol, hostname, username, password } = new URL(url)
    return (protocol === 'https:' || protocol === 'http:') && !username && !password ? hostname.toLowerCase() : null
  } catch {
    return null
  }
}
/** Where links may lead: all of a host, and what lies under an address, such as a repository of a Git host that others use too. */
export interface OpenPlaces {
  hosts: ReadonlySet<string>
  under: readonly string[]
}
export const openPlaces = (urls: ReadonlyArray<string | null | undefined>, under: ReadonlyArray<string | null> = []): OpenPlaces => ({
  hosts: new Set(urls.flatMap((url) => (url ? [host(url)] : [])).filter((one): one is string => one !== null)),
  under: under.filter((one): one is string => one !== null && host(one) !== null).map((one) => new URL(one).href.replace(/\/+$/, '').toLowerCase()),
})
export function openLink(places: OpenPlaces, url: string | null | undefined): string | null {
  const at = url ? host(url) : null
  if (!url || !at) return null
  if (places.hosts.has(at)) return url
  // as a browser reads it, so that "/app/../../evil" is seen for what it is
  const { href } = new URL(url)
  return places.under.some((one) => href.toLowerCase().startsWith(one) && /^(?:[/?#]|$)/.test(href.slice(one.length))) ? url : null
}
/**
 * A page of a repository at the address by which people open it. A workspace may reach the Git host under another name than they do, as inside a company's network: the
 * path below the repository counts. Null: no page of this repository.
 */
export function pageOfRepository({ fullName, htmlUrl }: { fullName: string; htmlUrl: string }, url: string): string | null {
  if (!host(url)) return null
  const { pathname } = new URL(url)
  const start = pathname.toLowerCase().indexOf(`/${fullName.toLowerCase()}/`)
  return start < 0 ? null : `${htmlUrl.replace(/\/+$/, '')}${pathname.slice(start + fullName.length + 1)}`
}
export interface ReadRepository { fullName: string; htmlUrl: string; provider: string }
/**
 * The pull requests that a report names, each with its page. An agent finds "#209" in the history, where no address stands; the repository that it read knows it. `source`
 * of a time or a fact counts too when it is nothing but the number.
 */
export function withPullRequestPages(report: IncidentReport, repository: ReadRepository): IncidentReport {
  const page = <S extends { name: string; url?: string | undefined }>(one: S, pattern: RegExp): S => {
    const number = pattern.exec(one.name)?.[1]
    const url = one.url ? (pageOfRepository(repository, one.url) ?? one.url) : number ? pullRequestPage(repository, Number(number)) : null
    return url ? { ...one, url } : one
  }
  const [named, only] = [/^(?:(?:pull|merge) request |PR |MR )?[#!](\d{1,9})\b/i, /^(?:(?:pull|merge) request |PR |MR )?[#!](\d{1,9})$/i]
  const fact = <F extends { source: { name: string; url?: string | undefined } }>(one: F): F => ({ ...one, source: page(one.source, only) })
  return {
    ...report,
    causes: report.causes.map((cause) => ({ ...cause, ...(cause.change ? { change: page(cause.change, named) } : {}), speaksFor: cause.speaksFor.map(fact), speaksAgainst: cause.speaksAgainst.map(fact) })),
    times: report.times.map(fact),
  }
}
export const withOpenLinks = (report: IncidentReport, places: OpenPlaces): IncidentReport => mapped(report, (text) => text, (url) => openLink(places, url))

const LINKS = /\b(?:https?:\/\/|www\.)[^\s<>()[\]"']+/gi
export const toldWords = (text: string): string => hideIn(shownWords(text)).replace(LINKS, '[link hidden]').replace(/\s+/g, ' ').trim()
