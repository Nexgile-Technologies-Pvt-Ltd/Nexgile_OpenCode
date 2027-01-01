/** Where the goal of a workstream is in this app, behind `/o/<slug>`. */
export const goalPath = ({ workspaceId, slug }: { workspaceId: string; slug: string }): string => `/agents/w/${workspaceId}?route=${encodeURIComponent(`projects/project/${slug}`)}&show=goal`
