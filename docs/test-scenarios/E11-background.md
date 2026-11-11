# E11. Background running and schedules

Test scenarios for issues #77 to #78. See [README.md](README.md) for how to run them and what each result means.

## #77 [E11-1] Tray icon, launch at login, and scheduled tasks with the window closed

**Audit result:** ✅ Pass (Linux). Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates"

**Acceptance criteria**

- A tray (Windows, Linux) or menu-bar (macOS) icon (CW-67). No `Tray` is used today.
- A launch-at-login option. No `setLoginItemSettings` is used today.
- Scheduled tasks (automations) keep running while the window is closed, as long as the app is running and the computer is awake.
- The existing "keep awake while running" setting keeps working.
- Every checklist row listed above (CW-67) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 77.1 | Close the window: app keeps running, fires a scheduled automation, reopens from the tray | As described | e2e background › keeps running with the window closed… |
| 77.2 | Tray "New Session" | Window opens on a new session | e2e background › "New Session" in the tray… |
| 77.3 | Launch at login and background running settings | Linux autostart entry written/removed | e2e background › settings turn on launch at login… (Windows openAtLogin result owned by the "Fix the 13 UI gap candidates" thread) |
| 77.4 | Corner: background running off | Closing the window quits (Windows, Linux) | e2e background › with background running off… |
| 77.5 | macOS login items, Windows registry | Set and cleared | Manual on macOS/Windows (not testable from Linux CI here) |

**End-to-end tests (real app)**

- keeps running with the window closed, fires a scheduled automation, and reopens from the tray (`e2e/background.e2e.ts`)
- "New Session" in the tray opens the window on a new session while the app runs in the background (`e2e/background.e2e.ts`)
- settings turn on launch at login and background running; keep awake still works (`e2e/background.e2e.ts`)
- with background running off, closing the window quits the app (Windows, Linux) (`e2e/background.e2e.ts`)

**Unit and integration tests**

- `apps/electron/src/main/__tests__/background-tray.test.ts` (9 tests): offers open window, new session, status, pause schedules and quit; shows idle status when nothing runs or is scheduled; shows running sessions, scheduled automations and the next run; shows paused schedules as checked and toggles through the action; formats the next run as a time today and with the weekday otherwise; uses XDG_CONFIG_HOME, falling back to ~/.config; quotes Exec arguments per the Desktop Entry spec; builds a desktop entry that starts the app with the login flag; writes the entry when enabled and removes it when disabled

## #78 [E11-3] Project-scoped schedules

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A schedule can belong to a project, and each project shows its own scheduled tasks (CW-60). Today automations are per workspace and a prompt action can target a project with labels.
- Every checklist row listed above (CW-60) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 78.1 | Create a project schedule, it runs on its cron in that project; pause and delete | As described | e2e project-schedules (BG-02) |
| 78.2 | Corner: bad cron, empty prompt, missing project; project deleted later | Refused / run refused with a reason | unit project-schedules.test.ts › rejects a missing project… + unit execute-prompt-automation-project.test.ts › refuses to run when the project no longer exists |

**End-to-end tests (real app)**

- creates a schedule on a project page, runs it on its cron in that project, then pauses and deletes it (BG-02) (`e2e/project-schedules.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/automations/project-schedules.test.ts` (4 tests): builds a SchedulerTick entry bound to the project, which the config schema accepts; leaves out an empty name and timezone; rejects a missing project, an empty prompt, a bad cron and an unknown time zone; carry the project to the session the prompt starts
- `packages/server-core/src/sessions/execute-prompt-automation-project.test.ts` (3 tests): starts the session in the project; leaves workspace schedules without a project; refuses to run when the project no longer exists
