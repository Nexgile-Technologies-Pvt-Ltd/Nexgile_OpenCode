/** DPH-8: what tells an attached or a knowledge file, a page of it or a picture inside it from every other: its bytes. */
export const sameBytes = (sha256: string, at: { page: number | null; picture: number | null }): string => `${sha256}${at.page === null ? '' : `/page-${at.page}`}${at.picture === null ? '' : `/picture-${at.picture}`}`
