/** Where shared chats are in the web app (SHW-4, docs/cloud/share-a-chat.md). */
export const sharedChatsPath = (orgSlug: string): string => `/o/${encodeURIComponent(orgSlug)}/agents/shared`
/** The page of whom it is shared with. */
export const sharedChatPath = (orgSlug: string, sharedChatId: string): string => `${sharedChatsPath(orgSlug)}/${encodeURIComponent(sharedChatId)}`
