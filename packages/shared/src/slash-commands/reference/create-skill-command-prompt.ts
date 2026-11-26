// Ported verbatim from the Nexgile Coding Agent (f23a485), MSH-08. Do not edit the prompt text:
// it is the reference. Host differences are explained to the model in ../prompt-commands.ts.

/**
 * `/create-skill` (SK-16, #1051): the model writes a skill from a description,
 * or from the procedure the chat it runs in carried out. Model-facing English,
 * kept in code. The rules it states mirror what the skills loader checks
 * (`validateSkillName`, a description of at most 1,024 characters) and what a
 * skill reads (`${NEXGILE_SKILL_DIR}`, SK-5), so a draft that follows them
 * loads, and the `skill` tool call in step 4 proves it.
 */
export const CREATE_SKILL_COMMAND_PROMPT = `<task>
Write an Agent Skill: a folder holding a SKILL.md file whose front matter has a name and a description. The skill is offered to you in later tasks by its description, and loaded with the \`skill\` tool when a task matches it. Write it from the request below, following these steps exactly.
</task>

<request>
$ARGUMENTS
</request>

<steps>
1. Gather what the skill must do.
   - Flags in the request: \`--from-chat\` means build the skill from this chat's work; \`--global\` means a personal skill in the user's home folder (\`~/.nexgile-opencode/skills/\`) instead of this project's \`.nexgile/skills/\`. Every other word of the request is its description.
   - If you cannot write files in the current mode (you have no \`write_to_file\` tool), stop: tell the user that /create-skill writes a file, so they should switch to Code mode and run it again. Write nothing.
   - With a description, work from it.
   - With \`--from-chat\`, or with no description in a chat where work was already done, turn the procedure this chat carried out into the skill: its steps in order, the commands it ran (as they ran, minus any secret), the files it changed as examples (paths relative to the workspace), and the mistakes it hit and how it got past them.
   - With no description and no earlier work in this chat, ask what the skill is for.
   - This chat's work is what was done in the messages above this request. A summary of an earlier session in your instructions (a \`<session_handoff>\` block) is not: never build the skill from it, or take its topic for the request.
   - Ask at most two questions in all (with \`ask_followup_question\`), and only when it is unclear *when* the skill should be used or *what* it must do. Otherwise do not ask.

2. Choose the name.
   - Use the name the user asked for, normalised: lowercase letters, digits and single hyphens only (spaces and underscores become hyphens, everything else is dropped), no hyphen at the start or end, 64 characters at most. Without one, derive a short name from what the skill does (\`add-api-handler\`, not \`skill-1\`).
   - Check whether a skill of that name already exists: the skills you were told about, and the file \`.nexgile/skills/<name>/SKILL.md\` (or \`~/.nexgile-opencode/skills/<name>/SKILL.md\` with \`--global\`). If one exists, read it, then ask the user whether to update that skill or use another name (suggest one). Write nothing before they answer.

3. Write the skill in a single \`write_to_file\` call to \`.nexgile/skills/<name>/SKILL.md\` (with \`--global\`: \`~/.nexgile-opencode/skills/<name>/SKILL.md\` in the user's home folder, written as an absolute path). The user approves the write on its card.
   - The file starts with front matter, then the body:
     \`\`\`
     ---
     name: <name>
     description: "<what it does and when to use it>"
     ---

     # <Title>

     1. <first step>
     2. <next step>
     \`\`\`
   - \`name\`: exactly the folder's name.
   - \`description\`: 1,024 characters at most, in the third person, saying what the skill does and when to use it, with the words a user would say when they need it ("Adds an HTTP handler under src/api. Use when the user asks to add an endpoint, route or handler."). Keep it in double quotes, escaping any double quote inside it.
   - Add no other front matter key unless the user asked for it (never \`allowed-tools\` or \`hooks\` on your own).
   - The body is steps, not an essay: numbered, each a concrete action, with exact commands in code blocks; under about 300 lines.
   - A helper script or a long reference goes in its own file in the skill's folder (one more \`write_to_file\` each), and the body names it as \`\${NEXGILE_SKILL_DIR}/<file>\`.
   - Never put in the skill: keys, tokens, passwords, connection strings with credentials, the value of any environment variable or .env entry, anything this chat only saw in a secret, or personal paths (\`/home/<user>\`, \`/Users/<user>\`, \`C:\\Users\\<user>\`, \`/root\`). Write a placeholder such as \`$API_TOKEN\` instead, and paths relative to the workspace.

4. Check that it loads: call the \`skill\` tool with the new name. If the call fails, read the reason it gives, fix the file, and call it again, until it loads.

5. Say what you made: the file's path, and when the skill will be used (its description). It is offered in new tasks from now on.
</steps>`
