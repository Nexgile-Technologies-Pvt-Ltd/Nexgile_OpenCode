/** SOU-5: the tickets and change requests that fit no rule: often a feature that nobody wrote down. Each with the rule that comes nearest, if one does. */
import { useTranslation } from 'react-i18next'
import type { RuleWishRow } from '@nexgile/platform-client'
import { formatDay } from '../../format'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { SPECS_LINK_WRAP } from '../components/specs-styles'
import { featurePath, placeHref } from '../paths'
import { KIND_KEYS } from './model'
import { FitBar, WishName } from './parts'

export function WishesTable({ rows, caption, orgSlug, projectKey }: { rows: readonly RuleWishRow[]; caption: string; orgSlug: string; projectKey: string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  return (
    <table className="reasons-table" data-wishes-table={rows.length}>
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          <th scope="col">{t('specs.ruleReasons.column.wish')}</th>
          <th scope="col">{t('specs.ruleReasons.column.nearest')}</th>
          <th scope="col">{t('specs.ruleReasons.column.fits')}</th>
          <th scope="col">{t('specs.ruleReasons.column.askedOn')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ wish, nearest }) => {
          const day = wish.on ?? wish.done
          return (
            <tr key={wish.id} data-wish-row={wish.id}>
              <td className="reasons-wide wrap-anywhere">
                <WishName wish={wish} orgSlug={orgSlug} projectKey={projectKey} linked />
                <span className="block text-muted-foreground">{t(KIND_KEYS[wish.kind])}{wish.file && <>, <bdi>{wish.file.name}</bdi></>}</span>
              </td>
              <td className="reasons-wide wrap-anywhere">
                {nearest ? (
                  <ShellLink href={nearest.anchor ? placeHref(featurePath(orgSlug, projectKey, nearest.slug), nearest.anchor) : featurePath(orgSlug, projectKey, nearest.slug)} className={SPECS_LINK_WRAP} data-wish-nearest="">
                    {nearest.ref && <span className="font-medium">{nearest.ref} </span>}<span {...nameProps(nearest.text, 200)} />
                  </ShellLink>
                ) : <span className="text-muted-foreground">{t('specs.ruleReasons.noNearest')}</span>}
              </td>
              <td className="reasons-fits"><FitBar fit={nearest?.fit ?? null} /></td>
              <td className="reasons-since">{day && formatDay(day, { locale })}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
