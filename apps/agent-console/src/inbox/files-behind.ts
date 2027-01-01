/** The files behind what somebody decides about, for a card in a conversation: they stand under "more", so a start does not load them. */
export const FILES_BEHIND = { path: 'inbox/files', load: async () => (await import('./pages/FilesBehind.tsx')).FilesBehind }
