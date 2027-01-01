/** `checks-of-everything`: everything of the area that can be checked, and when that was done the last time with the settings of today. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { useId } from 'react'
import { useLinesShown } from '@nexgile/ui/page-search'
import type { AreaOfMe } from '../pages/index.ts'
import { useAnswer, useTexts } from '../state/console.tsx'
import { useOpened } from '../state/use-opened.ts'
import { AreaClock } from '../ui/AreaClock.tsx'
import { Button } from '../ui/Button.tsx'
import { FIELD } from '../ui/field.ts'
import { Link } from '../ui/Link.tsx'
import { visible } from '../ui/outside.ts'
import { Page } from '../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../ui/Table.tsx'
import { longDateIn } from '../ui/time.ts'
import { Said } from '../ui/Voice.tsx'
import { PROOF_KINDS, proofPath } from './address.ts'
import { type AllProofs, KindsTried } from './Tried.tsx'

/** An area can have a thousand connections. */
const AT_ONCE = 50

export function AllProofsPage({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const known = useAnswer('proofs.list', { params: { area: area.id } })
  return (
    <Page title={t('proofs.title')} known={known}>
      {known.data && (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,8fr)_minmax(0,5fr)]">
          <Here area={area.id} known={known.data} />
          <KindsTried area={area.id} known={known.data} />
        </div>
      )}
      <AreaClock timeZone={known.data?.timeZone} />
    </Page>
  )
}

function Here({ area, known: { here, timeZone } }: { area: string; known: AllProofs }) {
  const { t, language } = useTexts()
  const [words, setWords] = useOpened('find a proof', '')
  const [asked, setShown] = useOpened('proofs', AT_ONCE)
  const shown = useLinesShown(asked)
  const id = useId()
  const order = (kind: AllProofs['here'][number]['kind']): number => PROOF_KINDS.indexOf(kind)
  const wanted = lookedFor(words.trim())
  const found = here.filter(({ kind, name, title }) => wanted === '' || [name, title, t(`proofs.kind.${kind}`)].some((one) => lookedFor(one).includes(wanted))).toSorted((a, b) => order(a.kind) - order(b.kind))
  if (here.length === 0) return <p className="rounded-lg border bg-paper px-4 py-4">{t('proofs.tried.none')}</p>
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3">
      <h2 id={id} className="text-label-lg font-semibold">
        {t('proofs.choose')}
      </h2>
      {here.length > 10 && (
        <label className="block w-full text-label sm:w-72">
          <span className="mb-1 block text-secondary">{t('proofs.find')}</span>
          <input
            type="search"
            value={words}
            onChange={(event) => {
              setWords(event.target.value)
              setShown(AT_ONCE)
            }}
            className={FIELD}
          />
        </label>
      )}
      <Said when={wanted} className="text-label empty:hidden">
        {wanted === '' ? null : t('proofs.found', { count: found.length })}
      </Said>
      {found.length > 0 && (
        <Table label={t('proofs.choose')} look="short" columns={[{ id: 'name', name: t('proofs.column.name'), className: '@md:w-1/2' }, { id: 'kind', name: t('proofs.tried.column.kind') }, { id: 'on', name: t('proofs.tried.column.on') }]}>
          {found.slice(0, shown).map(({ kind, name, title, checkedAt }) => (
            <Row key={`${kind} ${name}`} data-proof={`${kind} ${name}`}>
              <RowName>
                <Link to={proofPath(area, kind, name)} className="underline underline-offset-2 wrap-anywhere">
                  {visible(name)}
                </Link>
                <span className="block text-secondary">{visible(title)}</span>
              </RowName>
              <Cell>{t(`proofs.kind.${kind}`)}</Cell>
              <Cell of="on">{checkedAt === null ? <span className="text-secondary">{t('proofs.never')}</span> : longDateIn(language, Date.parse(checkedAt), timeZone)}</Cell>
            </Row>
          ))}
        </Table>
      )}
      {found.length > shown && <Button onClick={() => setShown(shown + AT_ONCE)}>{t('proofs.more', { count: found.length - shown })}</Button>}
    </section>
  )
}
