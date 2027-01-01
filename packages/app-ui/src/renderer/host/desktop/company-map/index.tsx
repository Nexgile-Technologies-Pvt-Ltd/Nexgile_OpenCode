/**
 * The company map in the desktop app (USE-2, docs/desktop/company-map.md): the answers to what its chats asked, and the way to the map itself, which opens in the browser. There is nothing of it
 * while nobody is signed in to Nexgile Cloud here, or where no organisation of the person has a map that they may ask.
 */
import { lazy, Suspense, useSyncExternalStore, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { Map as MapIcon } from 'lucide-react'
import type { OwnMapPlace, OwnMapWhere } from '@nexgile/shared/cloud/company-map'
import type { ElectronAPI } from '../../../../shared/types'
import type { HostCompanyMap, HostOverviews } from '../../types'
import { CompanyMapRow } from './CompanyMapRow'

const AskedHere = lazy(() => import('./AskedHere'))

type Api = Pick<ElectronAPI, 'ownCompanyMap' | 'onCloudSpecsChanged' | 'openUrl'>

export const mapInTheWeb = (address: string, slug: string): string => `${address.replace(/\/+$/, '')}/o/${encodeURIComponent(slug)}/map`

/** Where this computer can ask, read when somebody looks and after each change of its sign-in. */
export function createMapWhere(api: Api): { subscribe(listener: () => void): () => void; snapshot(): OwnMapWhere | null } {
  const listeners = new Set<() => void>()
  let known: OwnMapWhere | null = null
  let end: (() => void) | null = null
  let turn = 0
  const read = () => {
    const mine = ++turn
    void api.ownCompanyMap({ do: 'where' }).then((where) => {
      if (mine !== turn || JSON.stringify(where) === JSON.stringify(known)) return
      known = where
      listeners.forEach((listener) => listener())
    }, () => undefined)
  }
  return {
    subscribe(listener) {
      listeners.add(listener)
      if (!end) {
        end = api.onCloudSpecsChanged(read)
        read()
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size > 0) return
        end?.()
        end = null
      }
    },
    snapshot: () => known,
  }
}

const none: readonly OwnMapPlace[] = []

export function createDesktopCompanyMap(api: Api): { companyMap: HostCompanyMap; overviews: HostOverviews } {
  const where = createMapWhere(api)
  return {
    companyMap: {
      SettingsRow: function Row() { return <CompanyMapRow where={useSyncExternalStore(where.subscribe, where.snapshot)} open={(address, slug) => void api.openUrl(mapInTheWeb(address, slug))} /> },
      Asked: function Asked(props: ComponentProps<HostCompanyMap['Asked']>) { return <Suspense fallback={null}><AskedHere {...props} /></Suspense> },
    },
    overviews: {
      useItems() {
        const { t } = useTranslation()
        const now = useSyncExternalStore(where.subscribe, where.snapshot)
        // a sign-in of before the map leads there too: the browser has its own
        const places = now?.address ? now.places : none
        return places.map(({ id, slug, name }) => ({ id: `company-map-${id}`, title: places.length === 1 ? t('companyMap.own.title') : t('companyMap.own.titleOf', { organisation: name }), Icon: MapIcon, open: () => void api.openUrl(mapInTheWeb(now!.address!, slug)) }))
      },
    },
  }
}
