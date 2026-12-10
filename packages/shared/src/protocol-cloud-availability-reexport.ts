/**
 * `@nexgile/shared/protocol/cloud-availability`: the cloud channel table (RUN-10), which lives in
 * `@nexgile/protocol/cloud-availability` (FND-04). Kept so its imports keep working. Like the table, it
 * is not part of `@nexgile/shared/protocol`, so only what imports it carries it: the desktop's routed client and host
 * capabilities do (HND-05: a cloud workspace opened from the desktop routes and hides features by it).
 */
export * from '@nexgile/protocol/cloud-availability'
