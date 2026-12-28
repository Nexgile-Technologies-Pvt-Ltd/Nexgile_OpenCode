/** What says where the steps stand (`Arranged.tsx`), loaded beside a page and not with it. */
export const ARRANGED = { path: 'runs/picture/arranged', load: async () => (await import('./Arranged.tsx')).Arranged }
