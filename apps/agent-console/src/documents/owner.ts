import type { ApprovedDocument } from './form.ts'

/** What needs its owner: a page with a new version, and one whose last day is near or over. In a file of its own: the inbox counts them, and needs nothing else of the documents. */
export const needsOwner = ({ state, mayApprove }: Pick<ApprovedDocument, 'state' | 'mayApprove'>): boolean => mayApprove && (state === 'newer' || state === 'ends' || state === 'over')
