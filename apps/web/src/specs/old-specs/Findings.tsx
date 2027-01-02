/**
 * RUL-9: what the old files say otherwise than today's documents, and what only they say, as pages of a list. What
 * near-copies say alike is one entry that names all of them. Nothing is decided here: a difference is an open point.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OldSpecFinding } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { useKeptLength } from '../../shell/kept-place'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { POINT_STATE_KEYS } from '../open-points/model'
import { knowledgeFilePath, openPointPath } from '../paths'
import { CODE_KEYS, oldSpecsProblem, pointWords, type OldSpecsProblem, type OldSpecsQuery } from './model'
import { DocumentName, LINK, type Place } from './parts'

const WORDS = 'min-w-0 wrap-anywhere'
/** Files of one statement that are named at once; the others open on request. */
const FILES_AT_ONCE = 3

function Files({ finding, at }: { finding: OldSpecFinding; at: Place }) {
  const { t } = useTranslation()
  const line = (f: OldSpecFinding['files'][number], i: number) => (
    // two parts of one file can say the same
    <li key={`${f.id} ${i}`} className={WORDS} data-old-specs-finding-file={f.id}>
      <ShellLink href={knowledgeFilePath(at.orgSlug, at.projectKey, f.id)} className={LINK}><bdi>{f.name}</bdi></ShellLink>
      {f.headingPath.length > 0 && <span className="text-foreground/70"> <span aria-hidden="true">·</span> <span dir="auto">{f.headingPath.join(' › ')}</span></span>}
    </li>
  )
  const { files } = finding
  const rest = files.slice(FILES_AT_ONCE)
  return (
    <>
      <ul role="list" className="flex min-w-0 flex-col gap-0.5" aria-label={t('specs.oldSpecs.finding.files')}>{files.slice(0, FILES_AT_ONCE).map(line)}</ul>
      {rest.length > 0 && (
        <details className="min-w-0">
          <summary className="w-fit cursor-pointer rounded-sm text-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.oldSpecs.finding.moreFiles', { count: rest.length })}</summary>
          <ul role="list" className="mt-1 flex min-w-0 flex-col gap-0.5">{rest.map((f, i) => line(f, i + FILES_AT_ONCE))}</ul>
        </details>
      )}
    </>
  )
}

const Quote = ({ children }: { children: string }) => <blockquote className="min-w-0 border-l-2 border-border ps-3 whitespace-pre-wrap wrap-anywhere" dir="auto">{children}</blockquote>

function Code({ code }: { code: NonNullable<OldSpecFinding['code']> }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-old-specs-code={code.state}>
      <p className="font-medium">{t(CODE_KEYS[code.state])}</p>
      {code.places.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-1.5 text-foreground/70">
          {code.places.map((c) => {
            const lines = c.from === c.to ? t('specs.sources.code.line', { line: c.from }) : t('specs.sources.code.lines', { from: c.from, to: c.to })
            const place = <><bdi>{c.repository}</bdi>: <bdi>{c.path}</bdi>, {lines}</>
            return (
              <li key={`${c.path}:${c.from}`} className={WORDS}>
                {c.url && /^https?:\/\//.test(c.url) ? <a href={c.url} target="_blank" rel="noopener noreferrer nofollow" className={LINK}>{place}<span className="sr-only"> {t('specs.sources.newTab')}</span></a> : place}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

export function FindingRow({ finding, at }: { finding: OldSpecFinding; at: Place }) {
  const { t } = useTranslation()
  const { today, point, code } = finding
  return (
    <li className="flex min-w-0 flex-col gap-2 px-4 py-3 text-label-sm" data-old-specs-finding={finding.kind}>
      {finding.title && <h3 className={`${WORDS} text-label font-semibold`} dir="auto">{finding.title}</h3>}
      <div className={`grid min-w-0 gap-3 ${today ? 'md:grid-cols-2' : ''}`}>
        <div className="flex min-w-0 flex-col gap-1">
          {today && <p className="font-medium">{t('specs.oldSpecs.finding.old')}</p>}
          <Quote>{finding.quote}</Quote>
          <Files finding={finding} at={at} />
        </div>
        {today && (
          <div className="flex min-w-0 flex-col gap-1" data-old-specs-today="">
            <p className="font-medium">{t('specs.oldSpecs.finding.today')}</p>
            {today.quote && <Quote>{today.quote}</Quote>}
            <p className={WORDS}>
              {today.document ? <DocumentName document={today.document} at={at} /> : t('specs.oldSpecs.finding.documentGone')}
              {today.heading && <span className="text-foreground/70"> <span aria-hidden="true">·</span> <span dir="auto">{today.heading}</span></span>}
            </p>
          </div>
        )}
      </div>
      {point && (
        <p className={WORDS} data-old-specs-point={point.number ?? point.state}>
          {point.number !== null && point.status !== null ? (
            <><ShellLink href={openPointPath(at.orgSlug, at.projectKey, point.number)} className={`${LINK} font-medium`}>{`OP-${point.number}`}</ShellLink> <span className="text-foreground/70">{t(POINT_STATE_KEYS[point.status])}</span></>
          ) : t(pointWords(point))}
        </p>
      )}
      {code && <Code code={code} />}
    </li>
  )
}

interface Pages {
  findings: OldSpecFinding[]
  nextCursor: string | null
  /** Pages that were asked for, so that reading again shows as much as before. */
  count: number
}

/** `version`: another one says that the plan found something since, so the pages are read again as they are. */
export function Findings({ client, params, query, at, version }: { client: SpecsClient; params: { orgId: string; projectId: string; planId: string }; query: Pick<OldSpecsQuery, 'show' | 'file' | 'code'>; at: Place; version: string }) {
  const { t } = useTranslation()
  const [pages, setPages] = useState<Pages | null>(null)
  const [problem, setProblem] = useState<OldSpecsProblem | null>(null)
  const [more, setMore] = useState(false)
  const round = useRef(0)
  const loaded = useRef(1)
  /** So many of them are read at first: as many as there were, for whoever comes back. */
  const wanted = useRef(0)
  wanted.current = useKeptLength('old-specs-findings', pages && pages.findings.length)
  const { orgId, projectId, planId } = params
  const { show, file, code } = query

  const read = useCallback(
    async (count: number) => {
      const mine = ++round.current
      try {
        const found: OldSpecFinding[] = []
        let cursor: string | null = null
        let n = 0
        do {
          const page: { findings: OldSpecFinding[]; nextCursor: string | null } = await client.call('specs.oldSpecs.findings', {
            params: { orgId, projectId, planId },
            query: { kind: show === 'only_old' ? 'only_old' : 'differs', ...(file ? { file } : {}), ...(code ? { code } : {}), ...(cursor ? { cursor } : {}) },
          })
          if (mine !== round.current) return
          found.push(...page.findings)
          cursor = page.nextCursor
          n += 1
        } while (cursor !== null && (n < count || found.length < wanted.current))
        loaded.current = n
        setPages({ findings: found, nextCursor: cursor, count: n })
        setProblem(null)
      } catch (error) {
        if (mine === round.current) setProblem(oldSpecsProblem(error))
      } finally {
        if (mine === round.current) setMore(false)
      }
    },
    [client, orgId, projectId, planId, show, file, code],
  )
  useEffect(() => {
    void read(loaded.current)
    return () => {
      // an answer after the list is left is nobody's
      round.current += 1
    }
  }, [read, version])

  if (!pages) return problem ? <SpecsProblemNotice problem={problem} onRetry={() => void read(1)} /> : <SkeletonRows rows={4} label={t('specs.oldSpecs.loading')} />
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {pages.findings.length === 0 ? (
        <p className="text-label-sm text-foreground/70" data-old-specs-no-findings="">{t(show === 'only_old' ? 'specs.oldSpecs.onlyOld.none' : 'specs.oldSpecs.differs.none')}</p>
      ) : (
        <ul role="list" className={`${SPECS_PANEL} min-w-0 divide-y divide-border`}>{pages.findings.map((f) => <FindingRow key={f.id} finding={f} at={at} />)}</ul>
      )}
      {problem && <SpecsProblemNotice problem={problem} onRetry={() => void read(loaded.current)} />}
      {pages.nextCursor && (
        <SecondaryButton
          className="self-start"
          disabled={more}
          onClick={() => {
            setMore(true)
            void read(pages.count + 1)
          }}
          data-old-specs-more=""
        >
          {t('specs.oldSpecs.more')}
        </SecondaryButton>
      )}
    </div>
  )
}
