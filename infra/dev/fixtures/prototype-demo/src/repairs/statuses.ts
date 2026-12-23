/** The columns of the board, from left to right. A repair moves one column at a time. */
export const STATUSES = ['Waiting', 'In repair', 'Waiting for parts', 'Ready'] as const
export type Status = (typeof STATUSES)[number]
