# Skills Configuration Guide

This guide explains how to create and configure skills in Nexgile Code.

## What Are Skills?

Skills are specialized instructions that extend Claude's capabilities for specific tasks. They use **the exact same SKILL.md format as the Claude Code SDK** - making skills fully compatible between systems.

**Key points:**
- Skills are invoked via slash commands (e.g., `/commit`, `/review-pr`)
- The agent is offered every skill by its description, and loads one when the task matches it
- A skill with `paths` is offered only once the agent works on a matching file
- A skill gives no permission: what runs without asking is decided by the chat's permission level and the user's rules
- The SKILL.md format is identical to what Claude Code uses internally

## Same Format as Claude Code SDK

Nexgile Code uses **the identical SKILL.md format** as the Claude Code SDK. This means:

1. **Format compatibility**: Any skill written for Claude Code works in Nexgile Code
2. **Same frontmatter fields**: `name`, `description`, `paths`, `hooks`, `disable-model-invocation`
3. **Same content structure**: Markdown body with instructions for Claude

**What Nexgile Code adds:**
- **Visual icons**: Display custom icons in the UI for each skill
- **Levels**: a skill belongs to a project's folder, to a workspace, or to the user (see [Skill Storage](#skill-storage))
- **Sources**: `requiredSources` turns on the sources a skill needs
- **UI management**: Browse, edit, and validate skills through the interface

## Skill Precedence

When two skills have the same folder name, the higher one in this list is used:

1. **Organisation** skills
2. **Project** skills, in the folder the chat works in
3. **Workspace** skills
4. **Global** skills, the user's own
5. Skills of an installed **plugin**
6. Skills that **ship with** Nexgile Code or the Claude Code SDK

This allows you to:
- **Override built-in skills** - Create a skill with the same slug to replace built-in behavior
- **Extend built-in skills** - Reference the built-in behavior in your custom skill and add instructions of your own
- **Create new skills** - Add entirely new skills not in the SDK

## Skill Storage

A skill is a folder in one of three places. Choose by what the user asked for:

| The user says | Level | Folder |
|---|---|---|
| "for this project", "for this repository", "for the team" | Project | `{project folder}/.nexgile/skills/{slug}/` (committed with the code, so everyone who works on it gets it) |
| "for this workspace", or the chat has no folder | Workspace | `{workspace folder}/skills/{slug}/` |
| "for me", "in every project" | Global | `~/.nexgile-opencode/skills/{slug}/` |

`{workspace folder}` is the part of `plansFolderPath` in `<session_state>` before `/sessions/`.
`{project folder}/.agents/skills/` and `~/.agents/skills/` are read too. A project's skills load only when its folder is
trusted.

```
{slug}/
├── SKILL.md          # Required: Skill definition (same format as Claude Code SDK)
├── icon.svg          # Recommended: Skill icon for UI display
├── icon.png          # Alternative: PNG icon
└── (other files)     # Optional: scripts and references; name them as ${NEXGILE_SKILL_DIR}/<file>
```

## Your Organisation's Skills Library

With Nexgile Cloud, a skill can be shared with your whole organisation through its **Skills Library**:

- **Publish:** on a skill's page, press **Publish to organisation** (signed in to Nexgile Cloud in **Settings → Account**;
  with several organisations, pick one). Each publish is a new version, named by the skill's folder. The library checks
  the folder (at most 200 files and 10 MB, no symbolic links, a `SKILL.md` with a `name`, a folder name of lower-case
  letters, digits and dashes, no secrets), scans it, and usually waits for an Admin to approve it.
- **Load:** **Settings → Skills → Organisation skills** lists one Skills Library entry per organisation of your cloud
  account. Its approved skills that are *for everyone*, or that you installed with **Install for me** under the entry,
  load as organisation skills (above workspace and personal skills), at start, every six hours and on **Sync now**.
  Signing out of the cloud account stops them.
- **Review and install for workspaces:** in the web app, **Specs → Skills library** lists every skill with its versions
  and scan reports; Admins approve, reject and deprecate there, and mark a skill for everyone.

The full guide is the Specs documentation's **Skills Library** page (`docs/specs/skills-library.md`).

## SKILL.md Format

The format is identical to Claude Code SDK skills:

```yaml
---
name: "Skill Display Name"
description: "Brief description shown in skill list"
paths: ["src/**/*.ts"]       # Optional: offer the skill only for these files
requiredSources:             # Optional: sources to auto-enable on invocation
  - linear
---

# Skill Instructions

Your skill content goes here. This is injected into Claude's context
when the skill is active.

## Guidelines

- Specific instructions for Claude
- Best practices to follow
- Things to avoid

## Examples

Show Claude how to perform the task correctly.
```

## Metadata Fields

### name (required)
Display name for the skill. Shown in the UI and skill list.

### description (required)
Brief description (1-2 sentences) explaining what the skill does.

### paths (optional)
One glob or a list, relative to the project folder. The skill is then left out of the agent's list of skills until the
agent works on a matching file. Mentioning the skill, or `/name`, loads it at any time.

```yaml
paths:
  - "**/*.test.ts"        # Test files
  - "**/__tests__/**"     # Test directories
```

Leave it out for a skill that is asked for by name or by task. `globs`, a name some older skills use, has no effect.

### alwaysAllow (no effect)
Some skills name tools here that should run without asking. Nexgile Code shows the list on the skill's page and does not
act on it, because a skill's file could then give itself permission. Do not write it. To run a command without being asked,
the user adds a rule in **Settings → Permissions**.

### requiredSources (optional)
Array of source slugs to auto-enable when this skill is invoked.
When a user mentions the skill, the listed sources are enabled for the session
before the agent starts — so tools from those sources are available from the first turn.

Sources must exist in the workspace and be authenticated. Unauthenticated or
missing sources are silently skipped (the existing runtime auto-enable handles them
as a fallback).

```yaml
requiredSources:
  - linear               # Auto-enable Linear source
  - github               # Auto-enable GitHub source
```

## Creating a Skill

### 1. Create the skill directory

In the level's folder from [Skill Storage](#skill-storage). For a project:

```bash
mkdir -p .nexgile/skills/my-skill
```

### 2. Write SKILL.md

```markdown
---
name: "Code Review"
description: "Review code changes for quality, security, and best practices"
---

# Code Review Skill

When reviewing code, focus on:

## Quality Checks
- Consistent code style
- Clear naming conventions
- Appropriate abstractions

## Security Checks
- Input validation
- Authentication/authorization
- Sensitive data handling

## Best Practices
- Error handling
- Performance considerations
- Test coverage
```

### 3. Add an icon (IMPORTANT)

Every skill should have a visually relevant icon. This helps users quickly identify skills in the UI.

**Icon requirements:**
- **Filename**: Must be `icon.svg`, `icon.png`, `icon.jpg`, or `icon.jpeg`
- **Format**: SVG preferred (scalable, crisp at all sizes)
- **Size**: For PNG/JPG, use at least 64x64 pixels

**How to get an icon:**

1. **Search online icon libraries:**
   - [Heroicons](https://heroicons.com/) - MIT licensed
   - [Feather Icons](https://feathericons.com/) - MIT licensed
   - [Simple Icons](https://simpleicons.org/) - Brand icons (git, npm, etc.)

2. **Use WebFetch to download:**
   ```
   # Find an appropriate icon URL and download it
   WebFetch to get SVG content, then save to icon.svg
   ```

3. **Match the skill's purpose:**
   - Git/commit skill → git icon or commit icon
   - Test skill → checkmark or test tube icon
   - Deploy skill → rocket or cloud icon
   - Review skill → magnifying glass or eye icon

### 4. Validate the skill

**IMPORTANT**: Always validate after creating or editing a skill:

```
skill_validate({ skillSlug: "my-skill" })
```

This validates:
- Slug format (lowercase, alphanumeric, hyphens only)
- SKILL.md exists and is readable
- YAML frontmatter is valid
- Required fields present (name, description)
- Content is non-empty
- Icon format (if present)

## Example Skills

### Commit Message Skill

```yaml
---
name: "Commit"
description: "Create well-formatted git commit messages"
---

# Commit Message Guidelines

When creating commits:

1. **Format**: Use conventional commits
   - `feat:` New feature
   - `fix:` Bug fix
   - `docs:` Documentation
   - `refactor:` Code refactoring
   - `test:` Adding tests

2. **Style**:
   - Keep subject line under 72 characters
   - Use imperative mood ("Add feature" not "Added feature")
   - Explain why, not what (the diff shows what)

3. **Co-authorship**:
   Always include: `Co-Authored-By: Claude <noreply@anthropic.com>`
```

**Recommended icon**: Git commit icon from Heroicons or Simple Icons

### Team Standards Skill

```yaml
---
name: "Team Standards"
description: "Enforce team coding conventions and patterns"
paths: ["src/**/*.ts", "src/**/*.tsx"]
---

# Team Coding Standards

## File Organization
- One component per file
- Co-locate tests with source files
- Use barrel exports (index.ts)

## Naming Conventions
- Components: PascalCase
- Hooks: camelCase with `use` prefix
- Constants: SCREAMING_SNAKE_CASE

## Import Order
1. External packages
2. Internal packages (@company/*)
3. Relative imports
```

**Recommended icon**: Clipboard list or checklist icon

### Skill with Required Sources

```yaml
---
name: "Linear Triage"
description: "Triage and prioritize Linear issues"
requiredSources:
  - linear
---

# Linear Triage

When triaging issues:
1. List unassigned issues from the current sprint
2. Categorize by severity
3. Suggest assignees based on expertise
```

**Recommended icon**: Kanban board or list icon

When this skill is invoked, the `linear` source is automatically enabled for the
session — no manual toggle needed.

## Overriding SDK Skills

To customize a built-in SDK skill like `/commit`:

1. Create `commit/SKILL.md` in the level's folder from [Skill Storage](#skill-storage)
2. Write your custom instructions
3. Add an icon
4. Run `skill_validate({ skillSlug: "commit" })`

Your skill will be used instead of the SDK's built-in version.

This is useful for:
- Adding team-specific commit message formats
- Enforcing project-specific coding standards
- Customizing review criteria for your codebase

## Best Practices

1. **Be specific**: Give Claude clear, actionable instructions
2. **Include examples**: Show the expected output format
3. **Set boundaries**: Explain what NOT to do
4. **Keep focused**: One skill = one specific task or domain
5. **Add a relevant icon**: Makes skills easily identifiable in the UI
6. **Always validate**: Run `skill_validate` after creating or editing

## Troubleshooting

**Skill not loading:**
- Check slug format (lowercase, alphanumeric, hyphens only)
- Verify SKILL.md exists and is readable
- Run `skill_validate` for detailed errors

**Skill not triggering:**
- Say in the description when to use it, with the words a user would say
- Check that its `paths` match your files
- Check that it is in the folder of the right project or workspace, and that the project's folder is trusted

**Icon not showing:**
- Use supported formats: svg, png, jpg, jpeg
- File must be named `icon.{ext}` (not `my-icon.svg`)
- Check icon file is not corrupted
- For SVG, ensure valid XML structure
