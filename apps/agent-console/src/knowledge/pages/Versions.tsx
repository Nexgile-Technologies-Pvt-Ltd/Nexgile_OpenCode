/** Every version of a knowledge base: what it changed, who made it, and the way back to it. With `?from=…&to=…`: what is different between two of them. */
import { useId, useRef } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import type { Answer } from '../../api/client.ts'
import { type Shown, useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dayIn, momentIn } from '../../ui/time.ts'
import { basePath, documentPath, numberIn } from '../address.ts'
import { differentIn } from '../searching.ts'
import { ON_A_PAGE, oneVersion, versionsOf } from '../versions.ts'
import { makerName, type Version, VERSION_TONES, whatChanged } from '../words.ts'
import type { OfBase } from './BasePage.tsx'
import { Approve } from './Decision.tsx'
import { NAMES, settingText } from './HowSearched.tsx'
import { Refused } from './Refused.tsx'

export function Versions(of: OfBase) {
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const to = numberIn(asked, 'to')
  if (to !== null && of.base.may.change) return <Compared key={`${asked.get('from')} ${to}`} {...of} from={numberIn(asked, 'from') ?? 0} to={to} />
  return <VersionList {...of} />
}

function VersionList(of: OfBase) {
  const { area, base, known: ofBase } = of
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  const after = numberIn(address.query(), 'after')
  const known = useAnswer('knowledge_bases.versions', versionsOf(area.id, base.id, after))
  // one more than the page has: whether there are older ones
  const versions = known.data?.versions.slice(0, ON_A_PAGE) ?? []
  const hasOlder = (known.data?.versions.length ?? 0) > ON_A_PAGE
  // on the first page of the list it is the same answer
  const newest = useAnswer('knowledge_bases.versions', versionsOf(area.id, base.id))
  const { may, timeZone, latest } = base
  const id = useId()
  const refresh = (): void => void Promise.all([known.refresh(), newest.refresh(), ofBase.refresh()])
  // it was withdrawn already, or nobody had to approve it when it came. When this page of the list does not have the version, the Runtime says it
  const answering = versions.find(({ number }) => number === base.inUse)
  const isApproved = answering ? answering.decision !== null && answering.decision.until !== null : known.data !== undefined
  return (
    <section aria-labelledby={id} data-tour-at="versions">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id={id} className="text-label-lg font-semibold">
          {t('bases.tab.versions')}
        </h2>
        {base.needsApproval && base.inUse > 0 && (
          <div className="flex flex-wrap gap-2">
            {/* the last day comes nearer, or the approval was withdrawn. What waits has its own question above the tabs */}
            {may.approve && base.state !== 'waits' && known.data && (
              <Approve area={area.id} base={base} version={base.inUse} label={t('bases.approve.again')} more={t('bases.approve.again.more')} at={known.at} hasArrived={(until) => answering?.decision?.until === until} refresh={refresh} />
            )}
            {may.set && isApproved && <Withdraw {...of} refresh={refresh} />}
          </div>
        )}
      </div>
      <KnownPart known={known} isSecond>
        {versions.length === 0 && <p className="text-label">{t(after === null ? 'bases.versions.none' : 'bases.versions.noMore')}</p>}
        {versions.length > 0 && (
          <Table label={t('bases.tab.versions')} columns={[{ id: 'number', name: t('bases.version.column'), className: 'sm:w-24' }, { id: 'what', name: t('bases.version.what') }, { id: 'state', name: t('bases.column.state') }, ...(may.change ? [{ id: 'do', name: t('bases.version.do'), isUnseen: true }] : [])]}>
            {versions.map((version) => {
              const { number, state, by, at, decision, isGone, documents } = version
              return (
                <Row key={number} data-version={String(number)}>
                  <RowName className="tabular-nums @max-xl:font-medium">
                    <span className="sm:hidden">{t('bases.version.column')} </span>
                    {number}
                  </RowName>
                  <Cell>
                    <p className="font-medium">{whatChanged(texts, version)}</p>
                    <p className="text-secondary">
                      {t('bases.byAt', { who: makerName(texts, by), at: momentIn(language, Date.parse(at), timeZone) })}
                      {documents !== null && ` · ${t('bases.documents.count', { count: documents })}`}
                    </p>
                    {decision && (
                      <p className="text-secondary">
                        {t(state === 'refused' ? 'bases.decision.refused' : decision.until === null ? 'bases.decision.withdrawn' : 'bases.decision.approved', { who: makerName(texts, decision.by), at: momentIn(language, Date.parse(decision.at), timeZone) })}
                        {decision.until && ` ${t('bases.decision.until', { day: dayIn(language, decision.until) })}`}
                        {decision.note && ` ${t('bases.decision.note', { note: visible(decision.note) })}`}
                      </p>
                    )}
                    {may.change && number > 1 && (
                      <Link to={basePath(area.id, base.id, 'versions', { from: number - 1, to: number })} className="underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
                        {t('bases.version.compare', { version: number })}
                      </Link>
                    )}
                  </Cell>
                  <Cell className="@max-xl:pt-1.5">
                    <Pill tone={VERSION_TONES[state]}>{t(`bases.version.state.${state}`)}</Pill>
                  </Cell>
                  {may.change && <Cell className="@max-xl:pt-2 [&>button]:whitespace-nowrap">{isGone ? <span className="text-secondary">{t('bases.version.isGone')}</span> : state !== 'answers' && number !== latest && <GoBack {...of} version={version} newest={newest} refresh={refresh} />}</Cell>}
                </Row>
              )
            })}
          </Table>
        )}
        <ListPages
          label={t('bases.versions.pages')}
          back={after === null ? null : { text: t('bases.versions.first'), go: () => address.go(basePath(area.id, base.id, 'versions')) }}
          on={!hasOlder ? null : { text: t('bases.versions.next'), go: () => address.go(basePath(area.id, base.id, 'versions', { after: versions.at(-1)!.number })) }}
        />
      </KnownPart>
      <p className="mt-2 max-w-prose text-label text-secondary">{t('bases.versions.runs', { count: base.keepDays })}</p>
    </section>
  )
}

function GoBack({ area, base, version: { number, documents }, newest, refresh }: OfBase & { version: Version; newest: Shown<Answer<'knowledge_bases.versions'>>; refresh(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const before = useRef(base.latest)
  const waits = base.needsApproval && !base.may.approve
  return (
    <ReasonDialog
      label={t('bases.back')}
      title={t('bases.back.title', { version: number })}
      confirm={t('bases.back.go')}
      leave={t('bases.back.leave', { version: base.latest })}
      confirmLook="main"
      reasonLabel={null}
      onOpen={() => (before.current = base.latest)}
      send={() => client('knowledge_bases.back', { params: { area: area.id, base: base.id }, body: { version: number } }, { timeoutMs: 60_000 })}
      failed={(failure) => <Refused failure={failure} />}
      refresh={refresh}
      at={newest.at}
      hasArrived={() => newest.data?.versions.some((one) => one.number > before.current && one.what === 'back' && one.backTo === number) ?? false}
      said={() => t(waits ? 'bases.back.saidWaits' : 'bases.back.said', { version: number })}
      onDone={refresh}
      goesAway
    >
      <p className="text-label">{t('bases.back.more', { version: number, count: documents ?? 0, next: base.latest + 1 })}</p>
      {waits && <p className="text-label">{t('bases.back.waits')}</p>}
    </ReasonDialog>
  )
}

/** Agents go on to explain with the base, and decide nothing by it any more. */
function Withdraw({ area, base, known, refresh }: OfBase & { refresh(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  return (
    <ReasonDialog
      label={t('bases.withdraw')}
      title={t('bases.withdraw.title', { version: base.inUse })}
      confirm={t('bases.withdraw.go')}
      confirmLook="danger"
      reasonLabel={t('bases.withdraw.reason')}
      send={(note) => client('knowledge_bases.withdraw', { params: { area: area.id, base: base.id }, body: { note } })}
      failed={(failure) => <Refused failure={failure} />}
      refresh={refresh}
      at={known.at}
      said={() => t('bases.withdraw.said')}
      onDone={refresh}
      goesAway
    >
      <p className="text-label">{t('bases.withdraw.more')}</p>
    </ReasonDialog>
  )
}

const WHAT: Record<'added' | 'changed' | 'removed', TextKey> = { added: 'bases.compare.added', changed: 'bases.compare.changed', removed: 'bases.compare.removed' }
const MARK = { added: '+', changed: '±', removed: '−' } as const

/** `from` 0: nothing was in it yet. */
function Compared({ area, base, from, to }: OfBase & { from: number; to: number }) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  const id = useId()
  const after = address.query().get('after') ?? ''
  const known = useAnswer('knowledge_bases.compare', { params: { area: area.id, base: base.id }, query: { from, to, limit: ON_A_PAGE, ...(after !== '' && { after }) } })
  const { data } = known
  const go = (asked: { from?: number; to?: number; after?: string }): void => address.go(basePath(area.id, base.id, 'versions', { from: asked.from ?? from, to: asked.to ?? to, after: asked.after }))
  const isGone = known.error?.reason === 'is_gone'
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {from === 0 ? t('bases.compare.all', { version: to }) : t('bases.compare', { from, to })}
      </h2>
      <p className="mb-3 text-label">
        <Link to={basePath(area.id, base.id, 'versions')} className="underline underline-offset-2">
          {t('bases.compare.toAll')}
        </Link>
      </p>
      <div className="mb-4 flex flex-wrap gap-3">
        <Choose label={t('bases.compare.from')} least={0} latest={base.latest} value={from} onChoose={(number) => go({ from: number })} />
        <Choose label={t('bases.compare.to')} least={1} latest={base.latest} value={to} onChoose={(number) => go({ to: number })} />
      </div>
      {isGone ? (
        <p className="text-label">{t('bases.refused.isGone')}</p>
      ) : (
        <KnownPart known={known} isSecond>
          {data && (
            <>
              <p className="mb-2 text-label font-medium">
                {data.added + data.changed + data.removed === 0
                  ? t('bases.compare.nothing')
                  : new Intl.ListFormat(language, { type: 'unit' }).format((['added', 'changed', 'removed'] as const).filter((what) => data[what] > 0).map((what) => t(`bases.version.${what}`, { count: data[what] })))}
              </p>
              {data.documents.length > 0 && (
                <ul className="divide-y divide-subtle rounded-lg border bg-paper text-label">
                  {data.documents.map(({ name, title, what, isOtherText }) => (
                    <li key={name} data-what={what} className="flex gap-3 px-4 py-3">
                      <span aria-hidden className={`w-3 shrink-0 text-center font-semibold ${what === 'removed' ? 'text-destructive' : ''}`}>
                        {MARK[what]}
                      </span>
                      <div className="min-w-0 wrap-anywhere">
                        <Link to={documentPath(area.id, base.id, what === 'removed' ? { name, version: from } : { name, version: to, ...(what === 'changed' && isOtherText && { from }) })} className="font-medium underline-offset-2 hover:underline">
                          <bdi>{visible(title)}</bdi>
                        </Link>
                        <span className="block text-secondary">
                          {t(what === 'changed' && !isOtherText ? 'bases.compare.aboutOnly' : WHAT[what])}
                          {name !== title && (
                            <>
                              {' · '}
                              <bdi>{visible(name)}</bdi>
                            </>
                          )}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {from > 0 && <OtherSettings area={area.id} base={base.id} from={from} to={to} />}
              <ListPages label={t('bases.documents.pages')} back={after === '' ? null : { text: t('bases.documents.first'), go: () => go({}) }} on={data.next === null ? null : { text: t('bases.documents.next'), go: () => go({ after: data.next! }) }} />
            </>
          )}
        </KnownPart>
      )}
    </section>
  )
}

/** A version can change how the base is searched, and no document. */
function OtherSettings({ area, base, from, to }: { area: string; base: string; from: number; to: number }) {
  const texts = useTexts()
  const { t } = texts
  const [before, after] = [useAnswer('knowledge_bases.versions', oneVersion(area, base, from)), useAnswer('knowledge_bases.versions', oneVersion(area, base, to))].map(({ data }) => data?.versions[0]?.settings)
  const different = before && after ? differentIn(before, after) : []
  if (!before || !after || different.length === 0) return null
  return (
    <section data-settings="" className="mt-4 text-label">
      <h3 className="mb-1 font-medium">{t('bases.tab.how')}</h3>
      <ul className="list-disc space-y-1 ps-5">
        {different.map((name) => (
          <li key={name} className="wrap-anywhere">
            {t('bases.compare.setting', { setting: t(NAMES[name]), before: settingText(texts, name, before), after: settingText(texts, name, after) })}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** So many are in the list. Whoever wants an older one comes from its line among the versions. */
const MOST_NUMBERS = 200
function Choose({ label, least, latest, value, onChoose }: { label: string; least: 0 | 1; latest: number; value: number; onChoose(number: number): void }) {
  const { t } = useTexts()
  const first = Math.max(1, latest - MOST_NUMBERS + 1)
  const numbers = Array.from({ length: latest - first + 1 }, (_, index) => latest - index)
  const all = [...numbers, ...(value > 0 && !numbers.includes(value) ? [value] : [])]
  return (
    <label className="text-label">
      <span className="mb-1 block text-secondary">{label}</span>
      <select value={value} onChange={(event) => onChoose(Number(event.target.value))} className={FIELD}>
        {all.map((number) => (
          <option key={number} value={number}>
            {t('bases.version.short', { version: number })}
          </option>
        ))}
        {least === 0 && <option value={0}>{t('bases.compare.empty')}</option>}
      </select>
    </label>
  )
}
