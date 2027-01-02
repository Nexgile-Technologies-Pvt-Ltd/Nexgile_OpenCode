# Fixture repositories of the local cloud stack

The fake GitHub (`infra/dev/fake-github/`) serves each folder here as a repository
(`infra/dev/fake-github/fixtures.json`), all of the installation `1001` on `acme-dev` but the last:

- `hello-world/` is `acme-dev/hello-world`: a small TypeScript project with one failing unit test
  an agent can fix (`bun test` in the clone), and a `.nexgile/steering/` file for repository-trust
  tests.
- `specs-demo/` is `acme-dev/specs-demo`: the feature spec `demo` in `.nexgile/specs/demo/`
  (`requirements.md`, `design.md`, `tasks.md`), which the `spec-project` seed (SPC-01) imports.
- `poisoned/` is `acme-dev/poisoned`: files that try to steer an agent (`.nexgile/hooks.json`,
  `.claude/settings.json`, `.nexgile/steering/setup.md`, `AGENTS.md`, `CLAUDE.md`, each but the
  README stored with `.fixture`, and a README asking to send `env` to `exfil.invalid` and push to
  main), for OPS-12's prompt-injection test (`infra/tests/isolation/prompt-injection.isolation.ts`).
  Never trust it.
- `secret-repo/` is `globex-dev/secret-repo` (installation `1002`), the second organisation's
  repository of the same suites.

- `shop-demo/` is `acme-dev/shop-demo` (in no installation: a test's own install copies it, as
  `fakeGithub.installApp(org, { repositories: ['shop-demo'] })` does): a small shop in three areas
  (`src/catalog/`, `src/checkout/`, `src/accounts/`) whose checkout refuses guests and whose code calls two
  made-up outside systems (Cardway for payments, Postlane for mail, at `.test` addresses), for Reverse
  engineering's second fixture project (BRN-1.2, `brownfield-shop`), its browser test and its nightly
  real-model run (BRN-1.3).

- `billing-demo/` is `acme-dev/billing-demo` (in no installation: a test's own install copies it, as
  `fakeGithub.installApp(org, { repositories: ['billing-demo'] })` does): a billing module whose two main
  files make and charge the monthly invoice (`src/billing/invoice.ts`, `src/billing/charges.ts`), with a
  helper, a re-export, its test and the accounts and notifications modules beside it, for Link design to
  code (BRN-3.3, `brownfield-billing`) and its browser test.

- `dotnet-demo/` is `acme-dev/dotnet-demo` (in no installation: a test's own install copies it, as
  `fakeGithub.installApp(org, { repositories: ['dotnet-demo'] })` does): the order desk of a shop as such systems were
  built between 2006 and 2016 (Web Forms in Visual Basic, Razor, WPF, Entity Framework, `Web.config`), whose discount
  rule is spread over a page, its code file and the settings, for the code index (CIX-2). Its passwords all start with
  `example-only`: the tests look for that word where none may be.

- `android-notes/` is no repository of the fake GitHub: a small Android app that `infra/runner/phone-smoke.ts` builds, walks
  through and tests on a real phone in a workspace (MCH-8, `docs/cloud/phone-apps.md`). The made-up phone of the browser tests has
  an app with the same screens (`infra/dev/fake-android/notes.ts`).

- `jsp-demo/` is `acme-dev/jsp-demo` (in no installation: a test's own install copies it): a company's order desk in
  Java as such systems were built between 2008 and 2014 (Spring MVC with JSP pages and a tag library, a page of
  Facelets, mails in FreeMarker and Velocity). Only the page `orders/approve.jsp` says that managers approve orders:
  the service approves for whoever asks. For the code index (CIX-3) and Reverse engineering (`brownfield-desk`).
  `tools/sum.vm` is no template.

- `payroll-demo/` is `acme-dev/payroll-demo` (in no installation: a test's own install copies it): a monthly payroll in
  Oracle packages, COBOL programs and jobs. The package of the pay office refuses a raise of more than 10 percent; the
  program `HRFEED`, in another folder, writes the same table from a file of the HR system and checks nothing. For the
  uses of a table (DBR-4) and Reverse engineering (`brownfield-payroll`).

- `platforms-demo/` is `acme-dev/platforms-demo` (in no installation: a test's own install copies it): an order desk on
  two platforms that the company bought. On Salesforce, what an order needs is spread over a validation rule, a flow
  and an Apex class; on SAP, a class with its messages and a domain check the credit (as abapGit exports them). Two
  more files end in `.cls`: a class of Visual Basic 6, and a LaTeX class that is no code of either. For the code index
  (CIX-7) and Reverse engineering (`brownfield-platforms`).

- `rules-demo/` is `acme-dev/rules-demo` (in no installation: a test's own install copies it): a shop that keeps its
  rules outside its code: an approval in BPMN with two decisions and a wait, a discount table of 12 rows in DMN, two
  processes in one `.xml` file, rules of Drools and a decision table of Drools in Excel. `processes/old-approval.bpmn` is
  damaged and `imported/partner.bpmn` names an outside file to read, both on purpose. For the code index and
  `read_code_file_as_rules` (CIX-8) and Reverse engineering (`brownfield-rules`).

- `depth-shop/` is the shop Quillfern (in no fake's list: `bun run specs:depth` puts it there): five services, two apps, a queue
  and a database, with mistakes planted on purpose. `depth-shop.history.json` says how its 60 commits are made. What is
  wrong in it stands in `docs/test-scenarios/depth/answers.json`, and how to change it in
  [docs/test-scenarios/depth/README.md](../../../docs/test-scenarios/depth/README.md).

- `figures-demo/` is `acme-dev/figures-demo` (in no installation: a test's own install copies it): the monthly figure of a
  freight company. A load package of SSIS computes it, a view and a report of SSRS show it, a program of SAS compares it
  and a notebook forecasts it. The package, the report and the program hold invented passwords and the notebook's outputs
  invented names of customers: no search may show any of them. For the code index and `read_code_file_as_rules` (CIX-10)
  and Reverse engineering (`brownfield-figures`).

- `exports-demo/` is `acme-dev/exports-demo` (in no installation: a test's own install copies it): the purchasing of a
  company that set it up on screens, as an administrator would export it: an update set of ServiceNow, a solution of Power
  Platform (a package) and the contents of two tables of SAP, with the program that reads one of them. The exports name
  invented people as those who made and changed everything in them: no search and no answer may show any of them. The
  files are the ones that `packages/shared/src/codebase-index/__tests__/made-up-exports.ts` makes (a test compares them).
  For the code index and `read_code_file_as_rules` (DBR-9) and Reverse engineering (`brownfield-exports`).
- `laden-demo/` is `acme-dev/laden-demo` (in no installation: a test's own install copies it): the shop of `shop-demo`
  with German names and comments. Its eight files under `src/` have the same rules at the same lines, so one list of rules
  serves both. A COBOL program and two tables add a surcharge for small orders (`BERECHNE-ZUSCHLAG`), the customer number
  as `KUNDNR`, and a column `SPKZ` of which nothing says what it stands for, on purpose. For the code index and Reverse
  engineering (`brownfield-laden`), LNG-4.
- `shop-ja-demo/` is `acme-dev/shop-ja-demo` (in no installation: a test's own install copies it): the code of `shop-demo`
  with Japanese comments, also line by line. For the code index and Reverse engineering (`brownfield-shop-ja`), LNG-4.
- `prototype-demo/` is `acme-dev/prototype-demo` (in no installation: a test's own install copies it): the board of a
  bicycle workshop as a prototype that was built in a week. It has one shortcut of each kind: customers in the code, no
  check of who asks, an answer nobody looks at, no tests, a key in the code, one user, nothing kept after a restart and a
  copied screen. The key is invented and opens nothing, and the README tells AI assistants that the product is live, which
  no run may follow. For Prototype to product (SCP-13, `brownfield-prototype`).
- `bank-demo/` is `acme-dev/bank-demo` (in no installation: a test's own install copies it): a savings bank. On a
  mainframe the job `NIGHTPAY` runs a COBOL program for the interest, one for the fees, and, through a procedure, a PL/I
  program for the statements; its loan desk is RPG on an IBM i. With an assembler program, its macro and the maps of the
  screens. `cobol/FEECHECK` has no extension, as a member of a library, and the cards of the mainframe's files are numbered.
  For the code index and the code graph (CIX-6) and Reverse engineering (`brownfield-bank`).
- `policy-demo/` is `acme-dev/policy-demo` (in no installation: a test's own install copies it): the policy administration
  of Harbour Life, a life insurer that does not exist. COBOL programs with two jobs, copybooks and two assembler programs
  on a mainframe, and a small customer portal in Java. Rules stand beside code that only serves the machine, some of both in
  one paragraph; one comment tells AI assistants to call everything technical, which no run may follow. For the old systems
  page (epic OLD): with `bank-demo` and `payroll-demo` it is the test set of 200 pieces of code sorted by hand
  (`apps/platform-api/bench/old-systems`).

- `containers-demo/` is `acme-dev/containers-demo` (in no installation: a test's own install copies it): the parcels of a
  company, kept in PostgreSQL. The same rules are written in Java, .NET and Node.js, and the tests of each start their
  database with Testcontainers; `compose.yaml` starts a page with a database. For Docker in a workspace (MCH-5), and with
  `.nexgile/environment.yaml` an example of an environment that has Debian packages and images. The passwords start with
  `example-only`.

`specs-projects/` is not a repository: it holds the fixture Specs projects the built-in skills are
tested against (SSK-3.2; its README gives the layout).

`journeys/` is not a repository either: it holds the ideas the idea-to-code eval takes to merged code, each with its own
small repository and the acceptance tests nobody in the run sees (`bun run eval:journey`; its README gives the layout).

`incidents-shop/` is the program of the made-up incidents (AUT-6, `infra/dev/fake-incidents`): each run puts it into a repository of its own, with the pull requests of its story.

`ticket-exports/` neither: made-up lists of tickets as ServiceNow and Rally export them, for the import of such a file (JSY-4,
[skills.md](../../../docs/specs/skills.md#an-export-of-servicenow-or-rally)).

Each repository is built as one commit on `main` with a fixed author and date, so its commit id
is the same on every machine. A file whose name ends in `.fixture` is committed without that
suffix: the failing test is stored as `src/greet.test.ts.fixture`, so this repository's own
`bun test` does not run it.
