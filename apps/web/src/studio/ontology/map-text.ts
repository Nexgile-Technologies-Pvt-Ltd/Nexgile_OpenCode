/**
 * The words of a map (CMP-4). Most of them are the same for the map of a project and for the company map. Where they speak about the project,
 * its files or its versions, the company map has others: its page names them here, and every part of it says them instead.
 */
import { createContext, useContext, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'

/** The key of a text of this folder, and the key that stands in its place. */
export type OtherWords = Readonly<Record<string, string>>

export const MapWords = createContext<OtherWords | null>(null)

/** What people call a database, by the name that an entry has for it. Null: this map has no list of them. */
export const SourceNames = createContext<((key: string) => string) | null>(null)

/** `t`, with the words of the map that is shown. */
export function useMapText(): TFunction {
  const { t } = useTranslation()
  const words = useContext(MapWords)
  return useMemo(() => (words === null ? t : ((key: string, ...rest: [never]) => t(words[key] ?? key, ...rest)) as unknown as TFunction), [t, words])
}
