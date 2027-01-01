/** Why something was not done with a secret, or that nobody knows it yet. What the Runtime says of a value or of a system, it says in English. */
import type { TextKey } from '../../i18n/index.ts'
import { Refused as ChangeRefused } from '../../settings/pages/Refused.tsx'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import type { Failure } from '../../ui/ReasonDialog.tsx'
import { visible } from '../../ui/outside.ts'

/** `true`: the sentence of the Runtime says more, such as the name of a place or what is wrong with the value. */
const WORDS: Readonly<Record<string, readonly [words: TextKey, hasMore: boolean]>> = {
  no_name: ['secrets.refused.noName', false],
  exists: ['secrets.refused.exists', true],
  no_value: ['secrets.refused.noValue', true],
  no_place: ['secrets.refused.noPlace', false],
  own: ['secrets.refused.own', false],
  not_the_key: ['secrets.refused.notTheKey', true],
  too_many_kept: ['secrets.refused.tooManyKept', false],
  wrong_value: ['secrets.refused.wrongValue', true],
  second_first: ['secrets.refused.secondFirst', false],
  only_read: ['secrets.refused.onlyRead', false],
  same: ['secrets.refused.same', false],
  nothing_waits: ['secrets.refused.nothingWaits', false],
  places_missing: ['secrets.refused.placesMissing', false],
  place_says_no: ['secrets.refused.placeSaysNo', true],
}

/** `isValue`: a new value was sent, and no change of what stands about the secret. */
export function Refused({ failure, isValue = false }: { failure: Pick<Failure, 'error' | 'isHeard'>; isValue?: boolean }) {
  const { t } = useTexts()
  const { error } = failure
  const reason = error?.reason ?? ''
  if (error && isValue && (reason === 'not_usable' || reason === 'not_the_key' || error.code === 'too_large' || error.code === 'bad_request')) return <WithMore title={t('secrets.refused.wrongValue')} more={error.fields[0]?.message ?? error.message} />
  if (error && isValue && reason === 'waits_already') return <Notice kind="bad">{t('secrets.refused.waitsAlready')}</Notice>
  const known = WORDS[reason]
  if (!error || !known) return <ChangeRefused failure={failure} />
  const [words, hasMore] = known
  return hasMore ? <WithMore title={t(words)} more={error.message} /> : <Notice kind="bad">{t(words)}</Notice>
}

const WithMore = ({ title, more }: { title: string; more: string }) => (
  <Notice kind="bad" title={title}>
    <p lang="en" className="wrap-anywhere">
      {visible(more)}
    </p>
  </Notice>
)
