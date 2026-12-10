/**
 * Publishing a skill to an organisation's Skills Library from the desktop (SAG-03 step 5): what the skill page sends on
 * `skills:publishToLibrary` and what it gets back. Pure types: safe to import from the renderer.
 */

/** Which skill folder the published skill comes from (`LIBRARY_PUBLISH_SOURCES` of `@nexgile/platform-client`). */
export type SkillPublishSource = 'global' | 'workspace' | 'project';

export interface SkillPublishRequest {
  /** The skill's folder name, which is its name in the library. */
  slug: string;
  source: SkillPublishSource;
  /** One of the signed-in cloud account's organisations. */
  orgId: string;
  /** The session's folder, for a project skill. */
  workingDirectory?: string;
}

/**
 * Why a publish did not happen, as the skill page words it:
 * - `not_signed_in`: no cloud account, or its sign-in must be renewed (the message says which);
 * - `not_found`: no such skill of that source here, or the organisation is not one of the account's;
 * - `bundle_invalid`: the folder breaks a bundle rule (`rule`, `file`), here or at the library;
 * - `bundle_too_large`: the tar is past 10 MB, so nothing was sent;
 * - `scan_blocked`: the library's scan found high findings this organisation blocks (`findings`);
 * - `forbidden`: the person may not publish there (role, or the sign-in's scopes);
 * - `feature_disabled`: the organisation turned the Skills Library off;
 * - `unreachable`: Nexgile Cloud did not answer;
 * - `failed`: anything else (the message says what).
 */
export type SkillPublishErrorCode =
  | 'not_signed_in'
  | 'not_found'
  | 'bundle_invalid'
  | 'bundle_too_large'
  | 'scan_blocked'
  | 'forbidden'
  | 'feature_disabled'
  | 'unreachable'
  | 'failed';

export type SkillPublishResult =
  | {
      ok: true;
      orgId: string;
      orgName: string;
      skillId: string;
      version: number;
      /** `pending` while the organisation reviews new versions; `approved` when it does not. */
      review: 'pending' | 'approved' | 'rejected';
      /** The library's scan of this version. */
      scan: { high: number; medium: number; low: number };
    }
  | {
      ok: false;
      code: SkillPublishErrorCode;
      message: string;
      /** `bundle_invalid`: the rule and the file it is about. */
      rule?: string;
      file?: string;
      /** `scan_blocked`: each high finding as `rule (file:line)`. */
      findings?: string[];
    };

/**
 * Publishing from a cloud workspace (SAG-03 step 4): what platform-api's `skills` service asks the runner on
 * `skills:exportBundle` (workspaceId, request), and what the runner answers. A refusal is a handler error whose reason
 * is `skill_not_found`, `bundle_too_large` or `bundle_invalid`.
 */
export interface SkillExportBundleRequest {
  slug: string;
  source: 'workspace' | 'project';
  /** For a project skill: the project folder, inside the workspace's folders. */
  workingDirectory?: string;
}

export interface SkillExportedBundle {
  name: string;
  /** The canonical tar (`packSkillFolder`), base64: at most 10 MB of tar, about 13.4 MiB of text. */
  tarBase64: string;
  /** SHA-256 of the tar, hex. */
  sha256: string;
}
