/** What a release does that another one does not: first what lets it do more, because that is what somebody has to answer for. */
import type { Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { changeWords, type ReleaseChange, unclearText } from '../changes.ts'

type Compared = Answer<'releases.changes'>
const NEVER_MS = 60 * 60_000
/** The Runtime reads two packages for it, and gives up after a minute. Somebody else can be before this one. */
const LONGEST_MS = 150_000
/** `reason` of the answer (docs/agents/releases.md). */
const REASONS: Readonly<Record<string, TextKey>> = { comparison_too_large: 'agents.changes.tooLarge', release_unusable: 'agents.changes.unreadable' }

/** `from`: the release to compare it with. Without it, the active one of its package, and for the active one the one before it. */
export function Comparison({ area, release, from }: { area: string; release: string; from?: string }) {
  const { t } = useTexts()
  // two releases never change
  const known = useAnswer('releases.changes', { params: { area, release }, query: from === undefined ? {} : { from } }, { every: NEVER_MS, timeoutMs: LONGEST_MS })
  const why = REASONS[known.error?.reason ?? '']
  if (why) return <p role="alert">{t(why)}</p>
  return <KnownPart known={known}>{known.data && (known.data.before ? <Changes compared={known.data} before={known.data.before.version} /> : <p>{t('agents.release.first')}</p>)}</KnownPart>
}

function Changes({ compared: { changes, total }, before }: { compared: Compared; before: string }) {
  const { t } = useTexts()
  const all = total.riskier + total.unclear + total.neutral + total.safer
  if (all === 0) return <p>{t('agents.changes.none', { version: before })}</p>
  const of = (...risks: Array<ReleaseChange['risk']>) => changes.filter(({ risk }) => risks.includes(risk))
  return (
    <div className="space-y-4">
      <p className="text-label text-secondary">{t('agents.changes.with', { version: before, count: all })}</p>
      {total.riskier + total.unclear === 0 ? <p className="font-medium">{t('agents.changes.noMore')}</p> : <Group title={t('agents.changes.riskier', { count: total.riskier + total.unclear })} changes={of('riskier', 'unclear')} />}
      {total.safer > 0 && <Group title={t('agents.changes.safer', { count: total.safer })} changes={of('safer')} />}
      {total.neutral > 0 && (
        <details>
          <summary className="cursor-pointer text-label font-semibold">{t('agents.changes.neutral', { count: total.neutral })}</summary>
          <List changes={of('neutral')} />
        </details>
      )}
      {changes.length < all && <p className="text-label font-medium">{t('agents.changes.more', { count: all - changes.length })}</p>}
    </div>
  )
}

function Group({ title, changes }: { title: string; changes: readonly ReleaseChange[] }) {
  return (
    <div>
      <p className="text-label font-semibold">{title}</p>
      <List changes={changes} />
    </div>
  )
}

const LOOKS: Partial<Record<ReleaseChange['risk'], string>> = { riskier: 'border-destructive', unclear: 'border-info', safer: 'border-success' }

function List({ changes }: { changes: readonly ReleaseChange[] }) {
  return (
    <ul className="mt-2 space-y-3">
      {changes.map((change, index) => (
        <li key={index} className={`border-s-4 ps-3 text-label break-words ${LOOKS[change.risk] ?? 'border-subtle'}`}>
          <One change={change} />
        </li>
      ))}
    </ul>
  )
}

function One({ change }: { change: ReleaseChange }) {
  const texts = useTexts()
  const { t } = texts
  const { where, what, before, after } = changeWords(texts, change)
  return (
    <>
      {where !== '' && (
        <p className="text-secondary">
          <bdi>{where}</bdi>
        </p>
      )}
      <p className="font-medium">
        <bdi>{what}</bdi>
      </p>
      {change.risk === 'unclear' && <p>{unclearText(texts, change)}</p>}
      {(
        [
          ['agents.changes.before', before],
          ['agents.changes.after', after],
        ] as const
      ).map(
        ([side, text]) =>
          text !== null && (
            <p key={side}>
              <span className="text-secondary">{t(side)}</span> <bdi>{text}</bdi>
            </p>
          ),
      )}
      {change.words && (
        <p dir="auto" className="whitespace-pre-wrap">
          {change.words.map(({ kind, text }, index) =>
            kind === 'gap' ? ' … ' : kind === 'same' ? visible(text) : kind === 'removed' ? <Marked key={index} as="del" says={t('agents.changes.went')} text={text} /> : <Marked key={index} as="ins" says={t('agents.changes.came')} text={text} />,
          )}
        </p>
      )}
      {change.isCut && <p className="text-secondary">{t('agents.changes.cut')}</p>}
    </>
  )
}

/** Marked with a line and for a screen reader, and not only with a colour. */
function Marked({ as: Tag, says, text }: { as: 'ins' | 'del'; says: string; text: string }) {
  return (
    <Tag className={Tag === 'del' ? 'bg-destructive-tint' : 'bg-success-tint font-semibold'}>
      <span className="sr-only">{says} </span>
      {visible(text)}
    </Tag>
  )
}
