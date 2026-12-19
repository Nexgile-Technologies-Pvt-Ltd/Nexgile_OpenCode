# Reverse engineering

Reverse engineering (BRN-1) writes a project's documents from the code of its connected repositories: the product and
steering documents, then a feature tree with a feature document and a design document for each feature. It runs in
**Ask the agent** when you choose the **Reverse engineering** skill in the question box
([ask-the-agent.md](ask-the-agent.md#choosing-a-skill-in-the-question-box)).

This page has the check before it starts and where its progress is kept (BRN-1.1), how it works with you and what it
writes (BRN-1.2), and its cost. The skill's text is
[`reverse-engineering.md`](../../packages/spec-model/src/skills/builtin/reverse-engineering.md): each project has its
own copy, which Editors and above can change ([skills.md](skills.md#reverse-engineering)).

## Before you start

The agent reads the code through the code index of the project's agent workspace
([code-index.md](../cloud/code-index.md)). Before anything else it calls the Specs tool `get_code_index_status`
([mcp.md](mcp.md#get_code_index_status)) and stops at once when:

- **No repository is connected to the project.** It says so and that a project admin connects one in the project's
  settings (**Settings**, **Repositories**), with a link to that page.
- **A connected repository is not indexed yet.** It names each repository that is still indexing, not indexed, failed
  or was removed from the organisation's GitHub App installation, and stops. A repository connected after the project's
  agent workspace was made is checked out at the project's next chat answer or agent job, then indexed.
- **The code index is switched off** for the organisation (`specs.code_index`): no repository counts as ready.

The tool needs a role on the project (Viewers and above). Repository names are shown as code and treated as data.

## Where its progress is kept

Like Get started (GRN-1.1), the run's progress is the project's, not a chat's: the agent saves it with
`set_workflow_state` (workflow `reverse_engineering`) after each step you confirm, and a later chat reads it with
`get_workflow_state` and carries on. Everyone in the project who may suggest (Commenters and above) can pick it up.
It holds:

| Part | What it is |
|---|---|
| Step | `preconditions`, `mode`, `scope`, `feature_tree`, `steering`, `features` or `done` |
| Mode | `cooperative` (you confirm the scope and the feature tree) or `autonomous` (no cards; questions become comments) |
| Scope | the areas analysed (a name, paths and file count each), what the project's documents already cover, what is left out, the estimated cost, and whether it is confirmed |
| Feature tree | each feature's name, its parent, its paths, how far it got (`feature_document`, `design`, `done`) and its documents' names; whether the tree is confirmed |
| Steering documents | which of product, tech, structure, problem and users were proposed |
| Note | what the next chat should know |

Nothing is written before the scope and the feature tree are confirmed: the steps `steering`, `features` and `done`
are refused without the mode, a confirmed scope and a confirmed tree. A feature's parent must be a feature of the
tree, and none may lead back to itself. The state holds at most 30 areas, 50 features and 20 paths each, and 16 KB in
all. Names and paths were written by people or the agent: the agent reads them as data, not instructions.

## Cooperative and autonomous

After the check, the agent asks how to work, in a Questions card with two options
([ask-the-agent.md](ask-the-agent.md#when-the-agent-asks)). When your question already says it ("autonomously",
"without asking me", "step by step with me"), it takes that mode and asks nothing. A skipped card means cooperative.

- **Cooperative** (recommended). The agent shows the **scope**: the areas it will analyse (a name, paths and file count
  each), what the project's documents already cover, what it leaves out and why (tests, build scripts, generated code,
  sample data, the project's own `.nexgile/` folder), and the estimated cost (about 0.02 USD a file, at least 2 USD).
  A Mermaid flowchart of the areas comes with it, which the chat draws under the text once the answer is complete
  (**Diagram source** shows the text it was drawn from). The card asks "Is this the scope to analyse?": **Yes, go on**
  or **Change it** with your words. Then the **feature tree**: the product's features in its users' words, at most
  three levels deep, each with the files and folders that implement it, and a second card, "Is this the feature tree to
  write?". The agent writes nothing until you have confirmed both, and a skipped card is not a confirmation: it waits
  for your word. Its questions are listed at the end of an answer, by document.
- **Autonomous.** No card is shown. The agent settles the scope and the tree itself, saves them as confirmed and goes
  on in the same answer. Each question it would have asked becomes a comment on the document it concerns, quoting the
  passage it is about.

Either way, the platform refuses the writing steps until the mode, a confirmed scope and a confirmed tree are saved
([Where its progress is kept](#where-its-progress-is-kept)).

## What it writes

Everything is a suggestion or a proposal that a person reviews (SD-2): the agent never accepts a suggestion, creates a
document or approves anything.

- **The product and steering documents.** One suggestion per section on `product`, `tech` and `structure`, replacing
  the starter text's line of guidance, or a proposal of the document when the project has none. `problem` and `users`
  are proposed only when the code and its README say enough. It writes only what the code, the README and its comments
  show; what they do not say is a question, not a guess.
- **One feature document per feature** of the confirmed tree, as a proposal (`propose_document` of type `feature`,
  [mcp.md](mcp.md#propose_document)), with the parent the tree gives it. Its sections: Overview, Terminology,
  Requirements (one behaviour of the code a line), Behaviour and rules, Out of scope. Press **Create** on the parents
  first: a feature whose parent is not in the project yet is created at the top of the tree, and you move it under its
  parent on the **Features** page.
- **One design document per feature**: a system design document of scope Module, titled "<feature> design", that names
  the feature document it designs and links the code that implements it with `#[[file:<path>]]` and
  `#[[folder:<path>]]`, paths from the repository's root on its default branch (BRN-3's link format,
  [design-documents.md](design-documents.md)).
- **Comments on old specs.** For each feature the agent searches the knowledge files for an earlier spec. Where one
  says the opposite of the code (an "Old checkout spec" that lets guests check out, when the code asks them to sign
  in), it comments on the feature document, naming the knowledge file and its section and the code's file and lines,
  and says the feature document follows the code. A comment needs the document to exist: until you press **Create**,
  the agent keeps the difference in the run's note and comments in a later answer.

An answer holds at most 30 proposals, so after about five features the agent saves its progress and asks you to say
"continue". Each answer ends with what it saved and wrote, and what you do next.

The skill is tested with a scripted model in `bun test` on two fixture projects (`brownfield-demo` with the
`specs-demo` repository, and `brownfield-shop` with `shop-demo`, three areas and an "Old checkout spec"), scored by its
rubric ([skills.md](skills.md#testing-built-in-skills)).

## Cost and limits

A chat answer normally stops at 0.50 USD and 3 minutes. An answer that runs a workflow skill (Reverse engineering, and
Get started) has its own caps instead: **5 USD and 15 minutes** by default (settings
`SPECS_AGENT_CHAT_WORKFLOW_MAX_COST_USD` and `SPECS_AGENT_CHAT_WORKFLOW_TIMEOUT_MS`, [limits](../cloud/limits.md)).

- They apply to the question that chooses the skill and to the questions after it in the same chat, until you choose
  another skill.
- Only the built-in skills count, not a copy with the same name: the skill is known by its source
  (`builtin/reverse-engineering`, `builtin/get-started`).
- Only for people who may suggest in the project (Commenters and above), and only while both kill switches
  `specs.agent_chat_skills` and `specs.agent_workflows` are on.
- Only while the organisation's agent cost for the day has room for the higher cap. When it has room for the usual cap
  only, the answer has the usual limits; when it has none, asking waits until tomorrow, as for any answer.

An answer that reaches its cap ends with the usual message ("The answer stopped at its cost limit." or "The answer
took too long and was stopped."), and the saved progress keeps the last step that finished, so you can carry on in a
new question. Operators see the caps an answer had in the log line `specs.agent_chat.turn_started` (`max_cost_usd`,
`workflow_caps`) and in the runbook [specs-agent-chat.md](../runbooks/specs-agent-chat.md).
