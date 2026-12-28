# Policies of a company for its agents, in Rego. The Runtime asks the rule "decision" before anything is read or changed:
#
#     opa run --server --addr localhost:8181 --bundle packages/adk/examples/company-checks/policies
#
# "input" has the same names as in a Cedar policy of a package: principal, action, resource and context. docs/agents/company-checks.md has them all.
package nexgile.agents

# What no rule below allows is not allowed.
default decision := {"allow": false, "rule": "nothing-else", "reason": "No policy of the company allows this."}

decision := {"allow": true, "rule": "usual-reads"} if {
	input.action.id in data.nexgile.usual_reads
	not input.action.id in data.nexgile.price_reads
}

# Prices are for people of sales. The Runtime asks for the agent and for the person for whom it works.
decision := {"allow": true, "rule": "prices-for-sales"} if {
	input.action.id in data.nexgile.price_reads
	some role in input.context.person.roles
	role in data.nexgile.price_roles
}

decision := {"allow": false, "rule": "prices-for-sales", "reason": "Only people of sales may see prices."} if {
	input.action.id in data.nexgile.price_reads
	not sees_prices
}

sees_prices if {
	some role in input.context.person.roles
	role in data.nexgile.price_roles
}

# A change is allowed when it is about no more money than this. Limits and approvals of the Runtime hold as well.
decision := {"allow": true, "rule": "small-changes"} if {
	input.action.id in data.nexgile.changes
	to_number(object.get(input.context.input, "amount", "0")) <= data.nexgile.most_amount
}

decision := {"allow": false, "rule": "small-changes", "reason": sprintf("The company lets agents change at most %v.", [data.nexgile.most_amount])} if {
	input.action.id in data.nexgile.changes
	to_number(object.get(input.context.input, "amount", "0")) > data.nexgile.most_amount
}
