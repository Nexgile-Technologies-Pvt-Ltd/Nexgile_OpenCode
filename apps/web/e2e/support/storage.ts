/** A signed address of the file storage: that of the stack with Docker, or the folder of `local:dev`, which the API serves itself. */
export const isStorage = (at: URL): boolean => at.searchParams.has('X-Amz-Signature') || at.pathname.startsWith('/api/v1/dev/objects/')
