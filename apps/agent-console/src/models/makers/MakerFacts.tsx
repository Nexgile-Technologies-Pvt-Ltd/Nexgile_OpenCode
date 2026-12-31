/** What a maker of models can do, which limits it has, and what it says about the texts that it gets (BLD-1). Each comes from a page of the maker, with the day on which somebody read it. */
import { type AddressId, type Can, type DataPlace, type MakerId, makerOf, MAKERS_READ } from '@nexgile/agent-spec/model-makers'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Pill, type PillTone } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dayIn } from '../../ui/time.ts'
import { placesIn } from '../goes-to.ts'
import { groupsOf } from './makers.ts'

export const OUTSIDE = 'font-semibold underline underline-offset-2'
export const Outside = ({ to, children }: { to: string; children: string }) => (
  <a href={to} target="_blank" rel="noreferrer" className={OUTSIDE}>
    {children}
  </a>
)

const CAN: Readonly<Record<Can | 'json', { tone: PillTone; words: TextKey }>> = {
  yes: { tone: 'good', words: 'models.makers.can.yes' }, some: { tone: 'info', words: 'models.makers.can.some' }, no: { tone: 'none', words: 'models.makers.can.no' }, json: { tone: 'info', words: 'models.makers.can.json' },
}
const Says = ({ can }: { can: Can | 'json' }) => {
  const { t } = useTexts()
  return <Pill tone={CAN[can].tone}>{t(CAN[can].words)}</Pill>
}

/** `Tools, pictures, text in pieces`: a list with a large letter at the beginning. */
const asHeading = (words: readonly string[], language: string): string => {
  const text = new Intl.ListFormat(language === 'en' ? 'en-GB' : 'de-DE', { type: 'unit' }).format(words)
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** `place`: where it runs now. Null: at an address that the maker does not name. `places`: into which parts of the world a text goes from there. */
export function MakerFacts({ maker, place, places }: { maker: MakerId; place: AddressId | null; places: readonly DataPlace[] }) {
  const texts = useTexts()
  const { t, language } = texts
  const { name, can, limits, data } = makerOf(maker)
  const isHosted = place !== null && place !== 'own'
  const says = (page: string) => (
    <>
      <Outside to={page}>{t('models.makers.says')}</Outside>, {t('models.makers.read', { day: dayIn(language, MAKERS_READ) })}
    </>
  )
  return (
    <Table label={t('models.makers.can')} look="short" isInCard columns={[{ id: 'what', name: t('models.makers.can'), className: 'w-[45%]' }, { id: 'is', name: t('models.makers.can.is', { name }), isUnseen: true }]}>
      {groupsOf(can).map(({ what, can: how }) => (
        <Row key={how}>
          <RowName>{asHeading(what.map((one) => t(`models.makers.can.${one}`)), language)}</RowName>
          <Cell>
            <Says can={how} />
          </Cell>
        </Row>
      ))}
      <Row>
        <RowName>{t('models.makers.can.shape')}</RowName>
        <Cell>
          <Says can={can.shape} />
        </Cell>
      </Row>
      <Row>
        <RowName>{t('models.makers.can.thinking')}</RowName>
        <Cell>{t(`models.makers.thinking.${can.thinking}`)}</Cell>
      </Row>
      <Row>
        <RowName>{t('models.makers.can.cache')}</RowName>
        <Cell>
          <Says can={can.cache} />
        </Cell>
      </Row>
      <Row>
        <RowName>{t('models.makers.limits')}</RowName>
        <Cell>
          {isHosted ? (
            <>
              {asHeading(limits.by.map((one) => t(`models.makers.limit.${one}`)), language)}: {says(limits.page)}
            </>
          ) : (
            t('models.makers.limits.own')
          )}
        </Cell>
      </Row>
      <Row>
        <RowName>{t('models.makers.goes')}</RowName>
        <Cell>
          {places.length === 1 && places[0] === 'unknown' ? (
            t('models.makers.goes.unknown')
          ) : (
            <>
              {t('models.makers.goes.to', { places: placesIn(texts, places) })} {isHosted && (data.keepsDays === null ? t('models.makers.keeps.unsaid') : data.keepsDays === 0 ? t('models.makers.keeps.none') : t('models.makers.keeps', { count: data.keepsDays }))}{' '}
              {isHosted && says(data.where)}
            </>
          )}
        </Cell>
      </Row>
      <Row>
        <RowName>{t('models.makers.learns')}</RowName>
        <Cell>
          {isHosted ? (
            <>
              {t(`models.makers.learns.${data.learns}`)}: {says(data.learnsPage)}
            </>
          ) : (
            t('models.makers.learns.own')
          )}
        </Cell>
      </Row>
    </Table>
  )
}
