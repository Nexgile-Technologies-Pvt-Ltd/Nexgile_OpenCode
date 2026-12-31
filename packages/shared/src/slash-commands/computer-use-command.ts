/**
 * `/computer-use <task>`: do a task in the desktop apps on this computer by screen, with the
 * `computer_use` tool, in this chat.
 *
 * Running it turns computer use on for the chat (`computerUseAllowed` on the session, see
 * `computer-use/settings.ts`), even while Settings > App > Computer use is off: typing the command
 * is the person's own choice for this chat. Every other safeguard stays: the per-app prompt (Allow /
 * Always allow / Deny), the blocked apps, the permission mode (Explore only looks) and the chat's
 * mode (only modes that may run commands get the tool). `/computer-use off` turns it off again.
 *
 * Only the person runs it: the name is reserved (no command file, skill or plugin replaces it) and
 * the agent's `run_slash_command` refuses it, so an agent never gives itself computer use.
 *
 * Pure: safe to import anywhere.
 */

/** What `/computer-use` was given: a task, `off`, or nothing (the agent asks what to do). */
export interface ComputerUseCommandArgs {
  off: boolean;
  task: string;
}

export function parseComputerUseCommandArgs(args: string): ComputerUseCommandArgs {
  const task = args.trim();
  return /^off$/i.test(task) ? { off: true, task: '' } : { off: false, task };
}

/** The command's instructions (the `<command>` block); the task follows it as the arguments. */
export const COMPUTER_USE_COMMAND_PROMPT = `The user ran /computer-use: do the task that follows this block in the apps on their computer, by screen, with the \`computer_use\` tool. Working on the screen is what they asked for, so do the task in the app itself. Do not switch to a connector, the built-in browser, or a script that drives the app for you (keystroke senders, UI Automation, AppleScript, xdotool).

1. Run \`computer_use\` with action "list_apps". It lists the open app windows, says for each whether it is allowed, needs the user's OK or is blocked, and says how to give coordinates in the current mode.
2. If the app the task needs is not open, start it with one shell command (see <computer_use_setup>), then run "list_apps" again. Use the shell only to start the app.
3. Take a "screenshot" of the app's window (pass \`app\`) before you act on it. Give \`x\`/\`y\` in that screenshot. After each step, take another screenshot to check what happened.
4. The first time you use an app, the user is asked to allow it, and the tool waits for their answer. A blocked or denied app fails: do not work around it, tell the user.
5. Stop and ask the user before anything hard to undo, such as sending, deleting, buying or submitting.
6. When the task is done, check the result in a screenshot, then say what you did and what the app shows.

If you have no \`computer_use\` tool, say that computer use is not available in this chat. Do not do the task another way.
If no task follows this block, ask the user what to do and in which app.`;

/** How to start an app from the shell on this platform (the computer_use tool has no "open app" action). */
export function computerUseLaunchHint(platform: string): string {
  switch (platform) {
    case 'win32':
      return 'This computer runs Windows. Start an app through PowerShell, for example `Start-Process calc` in PowerShell, or `powershell.exe -NoProfile -Command \'Start-Process calc\'` from a bash shell.';
    case 'darwin':
      return 'This computer runs macOS. Start an app with `open -a "<App name>"`, for example `open -a Calculator`.';
    default:
      return 'This computer runs Linux. Start an app in the background so the command returns, for example `nohup gnome-calculator >/dev/null 2>&1 &`.';
  }
}

export interface ComputerUseSetup {
  /** `process.platform` of the computer the app runs on */
  platform: string;
  /** Settings > App > Computer use > mode */
  mode: 'background' | 'full';
  /** Whether the Settings switch is on (else only this chat has computer use, from `/computer-use`) */
  onInSettings: boolean;
  /** The chat's permission mode is Explore, which only lets the agent look */
  readOnly?: boolean;
  /** The screen is a cloud workspace's own (MCH-7), not the person's computer */
  ownScreen?: boolean;
}

/** `<computer_use_setup>`: what the app knows about this computer and this chat's computer use. */
export function computerUseSetupBlock(setup: ComputerUseSetup): string {
  const lines = [
    '<computer_use_setup>',
    setup.onInSettings
      ? 'Computer use is on in Settings > App > Computer use.'
      : 'Computer use is on for this chat only: the user turned it on by running /computer-use (it is off in Settings > App > Computer use).',
    setup.mode === 'full'
      ? 'Mode: Full control. Screenshots without `app` show the entire screen, and coordinates without `app` are screen coordinates.'
      : "Mode: background windows. Name the app in every action, with coordinates in that app's window screenshot. The user's pointer and focused window are given back after each action. Seeing the entire screen needs the user's OK once per chat.",
    computerUseLaunchHint(setup.platform),
    ...(setup.ownScreen ? ["The apps are those of this cloud workspace, on its own screen: only what was started in it is there, and the user's own computer is not."] : []),
  ];
  if (setup.readOnly) {
    lines.push('The chat is in Plan, which lets you take screenshots and list apps but blocks clicking and typing. To do the task, the user has to switch the permission level to Manual, Edit automatically, Auto or Bypass permissions: tell them.');
  }
  lines.push('</computer_use_setup>');
  return lines.join('\n');
}

/** What the model gets for `/computer-use off` (the app already turned it off for this chat). */
export const COMPUTER_USE_OFF_MESSAGE = 'The user ran /computer-use off: the app turned computer use off for this chat, so you no longer have the `computer_use` tool here. Confirm it in one short sentence. (Settings > App > Computer use still applies to every chat.)';
