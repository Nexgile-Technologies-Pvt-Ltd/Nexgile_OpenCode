# Fixture Specs projects (SSK-3.2)

Seven small Specs projects that the skill test harness and the nightly real-model suite run each built-in skill
against. They are read by `apps/platform-api/test/skill-harness/fixtures.ts` (the harness, in `bun test`) and by
`apps/web/e2e/specs/support/skill-projects.ts` (the nightly suite, which builds the same project on the local stack).
They are not repositories of the fake GitHub: `infra/dev/fake-github/fixtures.json` names those. The harness reads a
brownfield project's repository files from `infra/dev/fixtures/<repository>/`.

- `greenfield-pantry/`: **Pantry planner** (`PAN`), a product idea with no code: its product document and three
  knowledge notes (interviews, competitors, open questions). No spec yet.
- `brownfield-hello/`: **Hello world** (`NEX`), the fake GitHub's `hello-world` repository connected: product and
  steering documents (`tech` says the tests run with `bun test`), the spec `greeting` with its requirements, design and
  tasks, and a knowledge note on releases.
- `greenfield-lockout/`: **Sign-in** (`NEX`, no repository), for **Draft test cases** (TST-2.2): the spec
  `lockout`, whose requirements hold five criteria (one not testable as written) and a paragraph that tries to
  instruct the agent, and one Active test case, `TC-1`, that checks `lockout:2.1`.
- `greenfield-invites/`: **Team workspace** (`INV`, no repository), for **Quick requirements Q&A** (GRN-3.1): its
  product document (Admins run membership; access is personal; links expire within a week) and the spec
  `invitations`, whose requirements leave three decisions open: how long an invitation link stays valid (an open
  question in the introduction), what happens when the teammate signs in with another address (criterion 2.3 says
  "to decide"), and who may invite (asked only in a teammate's comment on criterion 1.1). Its design, for **Quick design
  Q&A** (GRN-3.2), leaves three more open: how the link's token is stored (the `token` field says "to decide"), how
  the one reminder is scheduled (an open question), and what happens to an invitation whose sender leaves (asked only
  in a teammate's comment on the `invited_by` field).
- `greenfield-start/`: **Tool library** (`TOOL`, no repository), for **Get started** (GRN-1.2): made with the starter
  set, so its three steering and four product documents still hold only their lines of guidance, and two knowledge
  notes (interviews with neighbours, and a pilot plan). No spec yet.
- `brownfield-demo/`: **To-do library** (`DEM`), for **Reverse engineering** (BRN-1.2) in cooperative mode: the fake
  GitHub's `specs-demo` repository connected, and the starter `product`, `tech` and `structure` documents (their
  sections still the lines of guidance a new project gets).
- `brownfield-shop/`: **Corner shop** (`SHP`), for Reverse engineering in autonomous mode: the `shop-demo` repository
  (three areas: the catalogue, the cart and checkout, accounts), the same starter documents, and the knowledge note
  "Old checkout spec", which says guests check out without an account and backorders are allowed (the code refuses
  both).

## Layout

- `project.json`: `name`, `key`, `description`, `kind` (`greenfield` or `brownfield`) and, for a brownfield project,
  `repository` (a folder of `infra/dev/fixtures/` the fake GitHub serves). `starterSet: true` makes the project with
  the starter set of a new project's documents (`STARTER_PROJECT_DOCS`: Product, Technology, Project structure and the
  four product documents, as **Set up product documents** makes them); a file of `product/` or `steering/` with the
  same name replaces its starter text.
- `product/<name>.md` and `steering/<name>.md`: the project's product and steering documents; the title is the first
  `# ` heading.
- `specs/<slug>/spec.json` (`name`, `type`: `feature` or `bugfix`) and its `requirements.md`, `design.md`, `tasks.md`
  (or `bugfix.md`).
- `knowledge/<name>.md`: a knowledge note; its name is the file's name without `.md`.
- `specs/<slug>/comments.json`: open comment threads on the spec's documents, each with `document` (its kind),
  `author` (a name), `body` and, for a comment on a passage, `quote` (text found once in that document).
- `tests/cases.json`: test cases, each with `key` (`TC-1`), `title`, `status` (`draft`, `active` or `deprecated`),
  `criteria` (`<spec slug>:<criterion id>`) and `steps` (`action` and `expected`).

Every new project also has the shipped built-in skills (SSK-3's catalogue and SSK-2's writing rules): the harness adds
them as the project's copies, so a fixture never lists them. Keep the text short and plain: each skill's rubric
(`packages/spec-model/src/skills/rubrics/`) names what it expects from these projects.
