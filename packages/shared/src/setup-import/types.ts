/**
 * **Bring your setup** (CLI-9): what a look at the files of other tools finds, and what taking them over does. Browser-safe: the page, the terminal
 * program and the server speak in these shapes.
 */
import type { ImportTool } from '../slash-commands/editor-commands.ts';

/** The tools whose files are read. `nexgile` is this app on another computer: its own setup, sent to a cloud workspace. */
export type SetupTool = ImportTool | 'nexgile';

/** Where a file was found, and so for whom the copy is: the home folder (the person) or the repository. */
export type SetupScope = 'person' | 'repository';

/** The rows of the page, in this order */
export const SETUP_KINDS = ['instructions', 'command', 'agent', 'skill', 'source', 'hook', 'permission', 'key', 'memory', 'other'] as const;
export type SetupKind = typeof SETUP_KINDS[number];

/**
 * - `new`: not here yet.
 * - `changed`: taken over before, and changed there since. The copy here is as it was written.
 * - `same`: nothing to do.
 * - `exists`: something of that name is here and says something else. Ticked, it is written beside it under another name.
 * - `here`: this app reads that file where it is.
 * - `cannot`: not taken over. A note says why.
 */
export type SetupState = 'new' | 'changed' | 'same' | 'exists' | 'here' | 'cannot';

/** Why something is as it is: `settings.bringSetup.notes.<key>` */
export const SETUP_NOTES = [
  // About the file
  'worksHere', 'broken', 'tooBig', 'tooMany', 'notText', 'leadsOut', 'linkLeft', 'empty', 'notRead', 'unknownFile', 'sameAs', 'otherFolder', 'oldFormat',
  // About what is here
  'keepOurs', 'editedHere', 'changedThere', 'removedHere', 'wasPrivate',
  // About the content
  'perMode', 'modelLeft', 'fieldsLeft', 'toolsLeft', 'allTools', 'askInstead', 'planInstead', 'commandsOff', 'namedPlaces', 'keyInside',
  // Hooks
  'hookOff', 'otherInput', 'eventUnknown', 'hookUnknown', 'matcherLeft', 'tooManyHooks', 'tooManyCommands',
  // Sources
  'sourceOff', 'keysToEnter', 'cwdLeft', 'sourceUnknown', 'targetBroken',
  // Permissions
  'becomesAsk', 'ruleUnknown', 'readRule', 'modeUnknown', 'forEveryFolder',
  // Keys of the keyboard
  'keyTaken', 'keyChanged', 'keyUnknown', 'keyNoAction', 'nameTaken', 'keysInDesktop',
  // Memory
  'memoryNotes',
  // What there is nothing like here
  'nothingLike', 'chooseModel', 'pluginsPage', 'signIn', 'environment', 'unknownSetting',
] as const;
export type SetupNoteKey = typeof SETUP_NOTES[number];
export interface SetupNote { key: SetupNoteKey; params?: Record<string, string> }

/** A key, token or password that was in a source's settings, and is not taken over: the page asks for it. */
export interface SetupSecret {
  /** Where it goes: a variable of the program, a header of the request, or a place in its address or arguments */
  place: 'env' | 'headers' | 'fill';
  name: string;
}

/** The moments of a hook that a person knows; `other` is named by its event (`part`) */
export const SETUP_MOMENTS = ['beforeTool', 'afterTool', 'beforeEdit', 'afterEdit', 'beforeCommand', 'afterCommand', 'start', 'message', 'end', 'other'] as const;
export type SetupWhen = typeof SETUP_MOMENTS[number];

export interface SetupItem {
  /** `<scope>:<tool>:<kind>:<name>`, the same at every look */
  id: string;
  scope: SetupScope;
  tool: SetupTool;
  kind: SetupKind;
  name: string;
  /** The other tool's file, as a person writes it: `~/.claude/rules/api.md`, `.claude/rules/api.md` */
  from: string;
  /** The part of the file, where one file has several: `mcp_servers.github` */
  part?: string;
  /** Our file, written the same way */
  becomes?: string;
  /** The files a rule is for */
  paths?: string[];
  /** When a hook runs */
  when?: SetupWhen;
  state: SetupState;
  /** Ticked when the page opens */
  isTicked: boolean;
  notes: SetupNote[];
  /** Compared with the other tool: it may do more here, or less */
  rights?: 'more' | 'fewer';
  /** Word for word, keys left out: what would run, or what a rule says */
  text?: string;
  /** Written switched off, because it runs something */
  isOff?: boolean;
  secrets?: SetupSecret[];
  /** The source as it is now and what is at its place here: a take that names another one is refused */
  print: string;
}

/** What a look found */
export interface SetupLook {
  items: SetupItem[];
  /** The folder's name, when a repository was looked at */
  repository?: string;
  /** Whose home folder: of the computer the app runs on, one that was sent, or none (a cloud workspace has none of yours) */
  home: 'here' | 'sent' | 'none';
  /** Sources that were taken over and wait for their keys */
  waiting: SetupWaitingSource[];
  /** Commands and skills that were taken over and whose own commands wait until somebody has read them */
  switchedOff: SetupSwitchedOff[];
}

/** A source that was taken over, and the keys it had there */
export interface SetupWaitingSource {
  id: string;
  name: string;
  scope: SetupScope;
  secrets: Array<SetupSecret & { isSet: boolean }>;
}

/** A command or a skill that runs something while it is read: it was taken over with that switched off */
export interface SetupSwitchedOff {
  id: string;
  kind: 'command' | 'skill';
  scope: SetupScope;
  name: string;
  path: string;
  /** Word for word what would run */
  text: string;
  /** The file as it was read: what somebody lets run is what they saw */
  print: string;
}

/** `source`: under which number its keys are entered. `wasHere`: nothing was written, it was there already, from another window or a second press. */
export interface SetupTaken { id: string; becomes: string; source?: string; wasHere?: true }
/** `detail`: with `locked` the folder, with `failed` what the system said */
export interface SetupProblem { id: string; reason: 'changed' | 'gone' | 'locked' | 'full' | 'failed' | 'noRight'; detail?: string }
export interface SetupTakeResult {
  taken: SetupTaken[];
  problems: SetupProblem[];
  /** What a look says now */
  look: SetupLook;
}

/** What to take: the item, and the print the person saw */
export interface SetupChoice { id: string; print: string }

/** One file of a home folder on another computer. `text` is missing for a file that is only named (too big, a sign-in, not known). */
export interface SetupHomeFile {
  /** From the home folder, with forward slashes: `.claude/commands/fix.md` */
  path: string;
  text?: string;
  /** Not text: base64 (a picture in a skill) */
  data?: string;
  size?: number;
  /** Why the text is not here */
  left?: 'tooBig' | 'leadsOut' | 'signIn' | 'keyInside' | 'otherFolder' | 'unknown' | 'broken';
}

/** A home folder that was sent: whose computer it was says how its paths are read */
export interface SetupHome {
  files: SetupHomeFile[];
  /** The folder of the same repository on that computer, for what a tool keeps by folder (memory, sources of one folder) */
  repositoryFolder?: string;
  platform?: 'win32' | 'darwin' | 'linux';
  /** The home folder there: a hook may name its script by the whole path */
  folder?: string;
}

/** The keys of the desktop app: its actions, and the key each has now */
export interface SetupKeys {
  platform: 'win32' | 'darwin' | 'linux';
  actions: Record<string, string | null>;
}

/** Limits of a home folder that is sent, and of one file */
export const SETUP_FILE_BYTES = 1024 * 1024;
export const SETUP_HOME_BYTES = 8 * 1024 * 1024;
export const SETUP_HOME_FILES = 4000;
