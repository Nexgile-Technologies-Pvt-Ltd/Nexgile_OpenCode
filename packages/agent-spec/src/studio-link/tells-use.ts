/** `no`: nothing of it. `numbers`: how much was used, how fast and for how much money. `people`: that also for each person, by name and email. */
export const TELLS_USE = ['no', 'numbers', 'people'] as const
export type TellsUse = (typeof TELLS_USE)[number]
