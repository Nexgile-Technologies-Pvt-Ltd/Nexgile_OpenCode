/** The form for a no: it opens with a press on "No", so a start does not load it. */
export const SAY_NO = { path: 'inbox/no', load: async () => (await import('./pages/SayNo.tsx')).SayNo }
