/** The address of one difference: `/o/<organisation>/specs/<KEY>/differences/<number>`. The web app has the same (apps/web/src/specs/paths.ts). */
export const differenceUrl = (publicUrl: string, orgSlug: string, projectKey: string, number: number): string =>
  `${publicUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(orgSlug)}/specs/${encodeURIComponent(projectKey)}/differences/${number}`
