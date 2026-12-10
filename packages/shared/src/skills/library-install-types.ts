/**
 * Install for me on the desktop (SAG-03 step 7): what Settings, Skills, Organisation skills lists under a Skills
 * Library entry (`skills:libraryCatalog`), and what installing or uninstalling a skill for the person answers
 * (`skills:libraryInstallForMe`). Pure types: safe to import from the renderer.
 */

/** One active skill of an organisation's library, as the person sees it. */
export interface LibraryCatalogSkill {
  id: string;
  name: string;
  description: string | null;
  /** The approved version desktop apps load; null: none approved yet (an install waits for one). */
  approvedVersion: number | null;
  /** Loaded for everyone in the organisation without installing it. */
  forEveryone: boolean;
  installedForMe: boolean;
}

/**
 * Why the list or a change did not happen, as Settings words it:
 * - `not_signed_in`: no cloud account, or its sign-in must be renewed;
 * - `not_found`: the organisation is not one of the account's, or the skill is gone;
 * - `forbidden`: the sign-in may not do this (its scopes);
 * - `feature_disabled`: the organisation turned the Skills Library off (installs are refused);
 * - `deprecated`: the skill was deprecated (it cannot be installed);
 * - `unreachable`: Nexgile Cloud did not answer;
 * - `failed`: anything else.
 */
export type LibraryInstallErrorCode = 'not_signed_in' | 'not_found' | 'forbidden' | 'feature_disabled' | 'deprecated' | 'unreachable' | 'failed';

export type LibraryCatalogResult =
  | { ok: true; orgId: string; skills: LibraryCatalogSkill[] }
  | { ok: false; code: LibraryInstallErrorCode };

export type LibraryInstallForMeResult =
  | { ok: true; installed: boolean }
  | { ok: false; code: LibraryInstallErrorCode };
