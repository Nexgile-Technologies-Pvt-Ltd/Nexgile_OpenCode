/**
 * Organisation skills (SKL-06) as Settings → Skills shows them. Pure types: safe to import
 * from the renderer. The service is org-skills.ts.
 */

/** Why an entry cannot be used or a sync failed: a code the app words, with its values. */
export interface OrgSkillsError {
  code:
    | 'notAUrl'
    | 'badRef'
    | 'badPath'
    | 'badSigners'
    | 'timedOut'
    | 'initFailed'
    | 'notACommit'
    | 'notSigned'
    | 'folderMissing'
    | 'checkoutFailed'
    | 'git'
    | 'policyFailedClosed'
    | 'notAllowed'
    | 'incomplete'
    | 'policySetsList'
    | 'alreadyListed'
    | 'noSuchRepository'
    | 'setByPolicy'
    | 'duplicateName'
    | 'library'
    | 'checksum'
    | 'libraryOff';
  values?: Record<string, string>;
}

/** What one sync changed in an entry's skills. */
export interface OrgSkillsChange {
  from?: string;
  to: string;
  added: string[];
  removed: string[];
  changed: string[];
}

export interface OrgSkillsRepositoryState {
  id: string;
  /** `library`: an organisation's Skills Library (SAG-03), from the signed-in cloud account; absent: a git repository. */
  kind?: 'library';
  /** A library entry's organisation. */
  orgName?: string;
  /** Without credentials. A library entry: the organisation's library address. */
  url: string;
  ref: string;
  path: string;
  requireSignedCommits: boolean;
  allowedSigners?: string;
  /** `account`: a library entry, there while the cloud account is signed in (it cannot be removed here). */
  setBy: 'policy' | 'you' | 'account';
  /** `ok`: a commit is in use. `never`: not synced yet. `error`: the last sync failed (a commit may still be in use). */
  status: 'ok' | 'never' | 'error' | 'notAllowed' | 'invalid';
  /** The commit in use. */
  sha?: string;
  syncedAt?: number;
  lastAttemptAt?: number;
  error?: OrgSkillsError;
  /** The skills of the commit in use, by folder name. */
  skills: string[];
  change?: OrgSkillsChange;
}

export interface OrgSkillsState {
  repositories: OrgSkillsRepositoryState[];
  /** The organisation's skills policy sets the list (the person's own are not used). */
  policySetsList: boolean;
  /** The person's own entries not used while the policy sets the list (URLs without credentials). */
  ignoredOwn: Array<{ url: string; ref?: string; path?: string }>;
  /** The policy cannot be read: nothing is synced (copies already synced keep loading). */
  policyFailedClosed?: string;
  syncing: boolean;
  /** Problems that are not one entry's (two repositories with a skill of the same name). */
  problems: OrgSkillsError[];
}

export interface OrgSkillsSyncResult {
  id: string;
  url: string;
  ref: string;
  outcome: 'synced' | 'upToDate' | 'error' | 'invalid' | 'skipped' | 'notAllowed';
  sha?: string;
  error?: OrgSkillsError;
  skills: string[];
  change?: OrgSkillsChange;
}

/** What Settings' Add form sends. */
export interface OrgSkillsRepositoryInput {
  url: string;
  ref?: string;
  path?: string;
  requireSignedCommits?: boolean;
  allowedSigners?: string;
}
