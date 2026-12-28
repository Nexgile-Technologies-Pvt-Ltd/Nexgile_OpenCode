# Policies: who may do what

A policy is a rule outside the prompt: "this workflow may book refunds up to 5,000 euros". Whatever a model writes, the [gateway](gateway.md) asks the policies of the [release](releases.md) before every read and every action. **Without a policy that allows it, a call is refused.**

Policies stand in the files `policies/<id>.cedar` of the [package](package-format.md), in the open language [Cedar](https://www.cedarpolicy.com/). They are signed with the rest of the package, so nobody can change them on the server.

```cedar
// The workflow may book refunds, up to 5,000 euros each.
@id("refunds-up-to-5000")
permit (principal == Workflow::"refund", action == Action::"book-refund", resource)
when { context.input.amount.lessThanOrEqual(decimal("5000.00")) };

// Finance leads may do it for any amount.
@id("finance-leads")
permit (principal in Role::"finance-lead", action == Action::"book-refund", resource);

// Nothing is paid back in the name of a trainee, whoever allows it.
@id("no-trainees")
forbid (principal, action == Action::"book-refund", resource)
when { context has person && context.person in Role::"trainee" };
```

- `permit` allows, `forbid` forbids. A `forbid` that fits always wins, in whatever order they stand.
- `when { … }` names what has to be true, `unless { … }` what must not be. Without either, the policy holds for every call that its first line fits.
- Everything else is refused, also what nobody thought of.

## What a policy can look at

| Word | What it is | Write |
| --- | --- | --- |
| `principal` | Who does it | `principal == Agent::"letter-reader"`, `principal == Workflow::"refund"`, `principal in Role::"finance-lead"`, `principal is Person` |
| `action` | The action or the read, by its id | `action == Action::"book-refund"`, `action in [Action::"get-invoice", Action::"get-refund"]` |
| `resource` | The kind of business object that it is about. A hyphen becomes `_` | `resource is invoice`, `resource is customer_record`. `resource == Area::"finance"` for an action about no object |
| `context.input` | The input of this call, field by field | `context.input.country == "DE"` |
| `context.area` | The area in which it runs | `context.area == "finance"` |
| `context.mode` | `"for_person"` when the connection uses the access of the person, `"as_itself"` when it uses its own | `context.mode == "for_person"` |
| `context.time` | Now | `context.time < datetime("2027-07-01")` |
| `context.person` | The person for whom it is done. Not every call has one | `context has person && context.person in Role::"finance-lead"` |

A role is the same as `role:finance-lead` elsewhere in the package: the settings of the area say who has it. A policy knows nothing else about a person, an agent or the object. A question such as "is this invoice paid?" is one for a [rule](package-format.md#rules) of the workflow.

**An agent that works for a person is asked about twice:** once for the agent, once for the person. Both have to be allowed, so an agent never does more than the person could. An operator who [takes an action back](gateway.md#taking-an-action-back) is asked about as this person, so the action that takes it back needs a policy for `Role::"operator"`.

## Amounts, days and fields that may be missing

| In the package | In a policy |
| --- | --- |
| An amount: `{ type: string, format: decimal }` | `decimal("500.00")`, with `.lessThan(…)`, `.lessThanOrEqual(…)`, `.greaterThan(…)`, `.greaterThanOrEqual(…)` and `==`. Always with a point |
| A day or a moment | `datetime("2027-01-31")`, with `<`, `<=`, `>` and `>=`. In UTC |
| A whole number, a text, true or false, a list | As it is: `3`, `"DE"`, `true`, `context.input.tags.contains("urgent")` |
| A field that is not in `required`, or may be null | Ask first: `context.input has note && context.input.note == "…"`. Null counts as missing |

Cedar holds four digits after the point. When a policy looks at an amount with more of them that are not zero, or at one above 922 trillion, the call is refused and never rounded. An amount that no policy looks at is in nobody's way.

## When a policy cannot be decided

A policy can fail while it is asked: a number becomes too large, or a field is not there. **Then the call is refused**, also when another policy allows it. Cedar itself would leave the policy out, and with a `forbid` that would allow what somebody wanted to forbid.

Most such mistakes are found before the release. `nexgile-agents check` compares each policy with the package, and so does the Runtime before it installs one:

```
policies/refund.cedar:4:22 POLICY_DOES_NOT_FIT The input of "book-refund" has no field "amuont". Did you mean "amount"?
    Write "amount" into line 4 of policies/refund.cedar.
```

It also finds a field that may be missing, a policy that can never fit, and an agent or a workflow that uses a tool without a policy for it. [Findings](checks.md#rights-and-policies) has all of them.

## Policies of the whole company

Some companies have their policies in one place for all programs, in an [Open Policy Agent](https://www.openpolicyagent.org). When the settings name it, the Runtime asks it after the policies of the package, with the same four parts, and **both have to say yes**. [Checks of your own company](company-checks.md#an-open-policy-agent) says how, and what such a policy looks like in Rego.

## What the record says

The event `action.done` names in `allowedBy` the policies that allowed it, and `action.refused` names those that forbade it, for whom, and what could not be decided. The name is the one in `@id("…")`. Without one it is the file and the place in it: `refund/2` is the second policy in `policies/refund.cedar`. Give every policy an `@id` that says what it means, so that the record can still be read when somebody puts a new one in front.

## What does not belong into a policy

- **Totals.** A policy sees one call. "5,000 euros a day" is the [limit](package-format.md#actions) of the action, and the ledger counts it.
- **"Ask somebody first."** That is the [approval](approvals.md) of the action. A policy says yes or no.
- **What a model should do.** That is the instructions of the agent.

## For developers

- `cedarSchemaOf(package)` and `cedarValue(schema, value)` of `@nexgile/agent-spec/policy` say how a package and an input look for Cedar. They are plain data and need no engine.
- `checkPackage(files, { cedar })` takes the engine from its caller, because each place loads the 4 MB in another way: `import * as cedar from '@cedar-policy/cedar-wasm/nodejs'` in a program. In a page of a browser, take `@cedar-policy/cedar-wasm/web` and wait for its default export with the address of `cedar_wasm_bg.wasm` first. Without `cedar` the check reads only the first line of each policy.
- `createPolicyDecider({ packages })` of `@nexgile/agent-runtime/policy` is what the gateway asks. It reads the policies of a release once and keeps those of the 50 releases that were asked last. Templates (`?principal`) are refused.

| Measured on Linux, 2.1 GHz | 3 policies | 50 | 500 |
| --- | --- | --- | --- |
| Reading them, once for a release | 19 ms | 23 ms | 158 ms |
| One decision, half of 3,000 | 0.08 ms | 0.11 ms | 0.84 ms |
| One decision, 99 of 100 | 0.4 ms | 0.3 ms | 1.5 ms |
