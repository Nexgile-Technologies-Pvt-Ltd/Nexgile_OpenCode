/**
 * RUL-1: lines of code in the Sources tab: where they stand, the lines, and what is known of them. Lines that a push
 * changed are shown with what stands in their place now, side by side where there is room for it (the panel is narrow on
 * most screens: then one above the other); the lines that differ have a sign, a colour and nothing else to tell them
 * apart by sight alone. Below those of now stands the way to who changed them, on GitHub and GitLab. No line is cut: the depth at which all of them stand is left out, and what is still too long goes on below. Of lines of a test it says so (DBR-7), and when that test is switched off. A reader who may edit the document says there that the rule still holds (**Still right**), or
 * that it does not (**No longer right**): then they become a difference, where somebody says which side is right. Lines that are known to say something else
 * than the text (QAL-2) say so with the way there, and nobody can say that they are still right.
 */
import { useTranslation } from 'react-i18next'
import type { RequirementSource, RequirementSourceCode } from '@nexgile/platform-client'
import { isExportedPlace } from '@nexgile/shared/codebase-index/exported-place'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { MarkButton } from '../do-not-touch/MarkButton'
import { changedLines, CODE_STATE_KEYS, contraryOf, codeHost, codePlace, toRename, withoutSharedIndent } from './model'
import { StillRight } from './PassageChange'

type Place = Pick<RequirementSourceCode, 'path' | 'lineFrom' | 'lineTo' | 'commit' | 'text'> & { url: string | null; authorsUrl?: string | undefined }

interface CodeBlockProps {
  place: Place
  /** What stands before the place: the repository and the routine; for lines beside others, which they are. */
  about: readonly (string | null)[]
  /** It is an object of a platform's export (DBR-9): its lines are those of the words, which nobody sees numbered. */
  exported: boolean
  /** Of two blocks: which of its lines the other does not have, and the sign for them. */
  differs?: { lines: readonly boolean[]; sign: '−' | '+' }
  name: 'named' | 'now'
}

function CodeBlock({ place, about, exported, differs, name }: CodeBlockProps) {
  const { t } = useTranslation()
  const lines = exported ? null : place.lineTo > place.lineFrom ? t('specs.sources.code.lines', { from: place.lineFrom, to: place.lineTo }) : t('specs.sources.code.line', { line: place.lineFrom })
  const where = [...about, lines, place.commit ? t('specs.sources.code.commit', { commit: place.commit.slice(0, 7) }) : null].filter(Boolean).join(' · ')
  const host = place.url === null ? null : codeHost(place.url)
  const label = t(differs ? (name === 'now' ? 'specs.sources.code.labelNow' : 'specs.sources.code.labelNamed') : 'specs.sources.code.label', { place: codePlace(place, exported) })
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-source-code={name}>
      <p className="min-w-0 break-words text-foreground/70" data-source-code-place="">
        {where}
      </p>
      {place.text !== null && (
        <pre className="max-h-60 min-w-0 overflow-auto rounded-sm border border-border bg-foreground/5 px-2 py-1 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} role="group" aria-label={label} dir="ltr" data-source-code-text="">
          {differs
            ? place.text.split('\n').map((line, i) => (
                <span key={i} className={`block ps-[2ch] -indent-[2ch] ${differs.lines[i] ? (differs.sign === '+' ? 'bg-accent/10' : 'bg-destructive/10') : ''}`} data-source-code-differs={differs.lines[i] ? '' : undefined}>
                  {differs.lines[i] ? differs.sign : ' '} {line}
                </span>
              ))
            : place.text}
        </pre>
      )}
      {place.url && (
        <a href={place.url} target="_blank" rel="noopener noreferrer nofollow" className="w-fit rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-source-open={name}>
          {host === null ? t('specs.sources.code.openHere') : t('specs.sources.code.openOn', { host })}
          <span className="sr-only">
            {' '}
            {codePlace(place, exported)} {t('specs.sources.newTab')}
          </span>
        </a>
      )}
      {place.authorsUrl && host !== null && (
        <a href={place.authorsUrl} target="_blank" rel="noopener noreferrer nofollow" className="w-fit rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-source-authors="">
          {t('specs.sources.code.authorsOn', { host })}
          <span className="sr-only">
            {' '}
            {codePlace(place, exported)} {t('specs.sources.newTab')}
          </span>
        </a>
      )}
    </div>
  )
}

export interface CodeLinesProps {
  code: RequirementSourceCode
  /** The rule still holds with the lines as they are now; null when this person may not say so. */
  onStillRight: (() => void) | null
  busy: boolean
  /** The words of the place that names them: a number that the lines had with it, and have no more, is told. */
  words?: string | undefined
  /** QAL-2: what is known to be different between them and the text. */
  difference?: RequirementSource['difference']
  /** Its page; null where there is none, for whom the document is only shared. */
  differenceHref?: ((number: number) => string | null) | undefined
  /** The lines do not do what the text says; null when this person may not say so, or nothing would come of it. */
  onNoLonger?: (() => void) | null
  /** MAP-5: these lines can be marked as "do not touch" here. */
  isMarkable?: boolean
}

export function KnownDifference({ difference, href }: { difference: NonNullable<RequirementSource['difference']>; href: string | null }) {
  const { t } = useTranslation()
  const { number, state } = difference
  return (
    <p className="min-w-0 rounded-md border border-info/40 bg-info/10 px-2 py-1.5 wrap-anywhere" data-source-difference={`${number}/${state}`}>
      {t(state === 'code_wrong' ? 'specs.sources.code.difference.codeWrong' : 'specs.sources.code.difference.waits')}{' '}
      {href ? (
        <ShellLink href={href} className="font-medium underline underline-offset-2">{t('specs.sources.code.difference.open', { number })}</ShellLink>
      ) : (
        t('specs.differences.sheetTitle', { number })
      )}
    </p>
  )
}

/** The new lines have another number than the text, which the old ones had with it. */
export function ContraryNumber({ contrary }: { contrary: { text: string; code: string } }) {
  const { t } = useTranslation()
  return (
    <p className="min-w-0 rounded-md border border-info/40 bg-info/10 px-2 py-1.5 wrap-anywhere" data-source-contrary={`${contrary.text}/${contrary.code}`}>
      {t('specs.sources.code.contrary', contrary)}
    </p>
  )
}

export function CodeLines({ code, onStillRight, busy, isMarkable = true, words, difference, differenceHref, onNoLonger = null }: CodeLinesProps) {
  const { t } = useTranslation()
  const { now } = code
  const state = CODE_STATE_KEYS[code.state]
  const exported = isExportedPlace(code.path, code.routine)
  const differ = now && code.text !== null ? changedLines(code.text, now.text) : null
  const contrary = words === undefined ? null : contraryOf({ code, anchorText: words, difference })
  const [named, today] = withoutSharedIndent(code.text, now?.text ?? null)
  const isAsked = !difference && (now !== null || toRename(code))
  const stillRight = onStillRight && isAsked && <StillRight key="still" name={codePlace(code, exported)} busy={busy} onStillRight={onStillRight} hintKey={now ? 'specs.sources.code.stillRightHint' : 'specs.sources.code.earlierHint'} />
  const noLonger = onNoLonger && isAsked && (
    <div key="no-longer" className="flex flex-col gap-1">
      <SecondaryButton className="h-8 w-fit px-3 text-label-sm" disabled={busy} aria-disabled={busy} aria-label={t('specs.sources.code.noLongerOf', { place: codePlace(code, exported) })} onClick={onNoLonger} data-source-no-longer="">
        {t('specs.sources.code.noLonger')}
      </SecondaryButton>
      <p className="text-foreground/70">{t('specs.sources.code.noLongerHint')}</p>
    </div>
  )
  return (
    <>
      {code.part && (
        <p className="min-w-0 break-words" dir="auto" data-source-part="">
          {code.part}
        </p>
      )}
      {code.test && (
        <p className={code.test === 'off' ? 'font-medium' : undefined} data-source-test={code.test}>
          {t(code.test === 'off' ? 'specs.sources.code.testOff' : 'specs.sources.code.test')}
        </p>
      )}
      {state && (
        <p className="font-medium" data-source-code-state={code.state}>
          {t(state, { date: code.changedAt ? formatDate(code.changedAt) : '' })}
        </p>
      )}
      {code.earlier && (
        <p className="font-medium" data-source-code-earlier="">
          {t('specs.sources.code.earlier')}
        </p>
      )}
      {now ? (
        <div className="@container min-w-0">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 @lg:grid-cols-[repeat(2,minmax(0,1fr))]">
            <CodeBlock name="named" place={{ ...code, text: named ?? null }} exported={exported} about={[t('specs.sources.code.named'), code.repository, code.routine]} {...(differ ? { differs: { lines: differ.before, sign: '−' as const } } : {})} />
            <CodeBlock name="now" place={{ ...now, text: today ?? null }} exported={exported} about={[t('specs.sources.code.now'), now.path === code.path ? null : now.path]} {...(differ ? { differs: { lines: differ.after, sign: '+' as const } } : {})} />
          </div>
        </div>
      ) : (
        <CodeBlock name="named" place={{ ...code, text: named ?? null }} exported={exported} about={[code.repository, code.routine]} />
      )}
      {/* MAP-5: the lines of an exported object are nobody's to name, and code that is gone cannot stay */}
      {isMarkable && !exported && code.state !== 'gone' && <MarkButton place={{ repository: code.repository, path: (now ?? code).path, lineFrom: (now ?? code).lineFrom, lineTo: (now ?? code).lineTo }} named />}
      {code.commitGone && code.commit && (
        <p className="text-foreground/70" data-source-commit-gone="">
          {t('specs.sources.code.commitGone', { commit: code.commit.slice(0, 7) })}
        </p>
      )}
      {difference && <KnownDifference difference={difference} href={differenceHref?.(difference.number) ?? null} />}
      {contrary && <ContraryNumber contrary={contrary} />}
      {/* what the numbers say comes first: whoever presses the first button without reading does no harm */}
      {contrary ? [noLonger, stillRight] : [stillRight, noLonger]}
    </>
  )
}
