/**
 * The parts of the world into which a text can go when a model answers it. The rules of an organisation name them (`models.not_in`), and so does the page
 * on which somebody connects a maker of models.
 */
export const DATA_PLACES = ['eu', 'us', 'canada', 'china', 'others', 'unknown'] as const
/** `others`: any other country, because the maker names none or names many. `unknown`: an address of which nobody has said where it is, such as a server of one's own. */
export type DataPlace = (typeof DATA_PLACES)[number]
export const PLACE_NAMES: Readonly<Record<DataPlace, string>> = { eu: 'the European Union', us: 'the United States', canada: 'Canada', china: 'China', others: 'other countries', unknown: 'a place that nobody has named' }

/** Wherever a service sends it on to. */
export const ANYWHERE = ['eu', 'us', 'canada', 'china', 'others'] as const satisfies readonly DataPlace[]
