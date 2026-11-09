# Pending Release Notes

This file accumulates release notes for the next unreleased version. PRs that add user-visible behavior should append a bullet to the relevant section here. Versioned files (`X.Y.Z.md`) are owned by the release skill — never create them in feature commits. The in-app loader only reads `X.Y.Z.md` files, so this file is never shown to users.

## Features

- **Hooks** — A new **Hooks** panel under Customize lists hook files: `.nexgile/hooks/<id>.json` in your project and `hooks/<id>.json` in the app's config folder for every workspace. A hook has a trigger (Prompt Submit, Agent Stop, Session Start, Pre/Post Compaction, Pre/Post Tool Use, File Create/Save/Delete, Pre/Post Task Execution or Manual), an optional matcher (file globs, or tool categories such as `write`, `shell` and `@mcp`), and an action that runs a shell command or asks the agent. Create and edit hooks from the **+** form, turn them on and off, and run manual hooks with **Run** to see the command's output and exit code. Hooks on agent events run in every chat: Prompt Submit and Pre Tool Use hooks can block the message or the tool call (a non-zero exit), a shell command's output is added to the agent's context, Post Tool Use output reaches the agent with the tool's result, and a failing Agent Stop check makes the agent continue to fix it. File Create, File Save and File Delete hooks run when a file matching their globs changes in the project, whoever changed it: a shell command gets the file in `NEXGILE_FILE_PATH`, and an agent action starts a chat about the file (task triggers are saved and listed now and run in a later update). Invalid hook files are listed with the reason. Agent-event entries of `automations.json` are listed too and can be converted to hook files; `automations.json` keeps working as before.

- **Steering file references** — A steering file can point at live project files instead of copying them: `#[[file:api/openapi.yaml]]` adds that file's current text, and `#[[folder:src/components]]` adds the folder's file list followed by its files' text (within size limits). Paths are relative to the project root. The content is read each time the steering file is sent, so an edit to a referenced file reaches the agent on the next message. Files your agent ignore files exclude are never included, and a steering file's page lists its references and marks any that are missing.

## Improvements

## Bug Fixes

- **Automation docs match what runs** — The automations guide the agent follows, and the automations page on the website, still described the removed `command` action and listed agent events such as `PreToolUse` and `Stop`, which never run actions. The agent could set up automations that silently did nothing. Both now list only the events that trigger automations and document webhook and script actions; scripts are the way to run your own code when an event fires. Fixes [#1117](https://github.com/craft-ai-agents/craft-agents-oss/issues/1117).

- **One broken automation no longer stops the rest** — When a single automation in `automations.json` was invalid (for example one using the removed `command` action, or a typo in a cron expression or regex), the whole file was ignored and none of your automations ran, while the Automations list still showed them all. Now only that automation is skipped: the list marks it **Not running** and its page says why. If the file isn't valid JSON, the list now says so instead of showing nothing, and automations that were already running keep running until it's fixed. The list now also shows script automations, which were missing from it.

- **Automation prompts can't read the app's secrets** — A prompt action expanded any environment variable, so `$CLAUDE_CODE_OAUTH_TOKEN` or `$ANTHROPIC_API_KEY` in a prompt, label or Telegram topic put the real value into the chat. Prompts now expand only the event's `CRAFT_*` variables; anything else, `$HOME` included, expands to nothing. Session names and labels also arrive as they are, without the backslashes that were added before quotes and `$`.

- **Webhook bodies stay valid with quotes in values** — A JSON body broke when a variable's value contained a quote or a line break (for example a session named `Fix "login"`). Values are now inserted as proper JSON strings. A value is also no longer expanded a second time, so a session named `$CRAFT_WH_SLACK_URL` can't pull your webhook secret into a request.

## Breaking Changes
