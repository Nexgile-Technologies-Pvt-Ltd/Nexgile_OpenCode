"""packages/agent-spec/fixtures/v1/region in Python: which models may answer for an agent, and how different the answers may be."""

from decimal import Decimal

from nexgile_adk import agent, agent_package, data, helper, model, money, role, team

main = model("main", description="Writes the letters.")
small = model("small", description="Translates them.")

translator = agent(
    "translator",
    title="Translates letters",
    description="Translates a letter into the language of the customer.",
    role="You translate letters.",
    instructions="Translate the letter into the language that is asked for. Change nothing else.\n",
    model=small,
    model_labels=["eu", "no-training"],
    top_p=Decimal("0.9"),
    mode="read",
    tools=[],
    input={"letter": data.text(max=5000), "language": data.text(max=40)},
    output={"letter": data.text(max=5000)},
    budget=money("0.05", "EUR"),
    max_model_calls=2,
    timeout="2m",
)
writer = agent(
    "writer",
    title="Writes letters",
    role="You write letters to customers of a shop in Europe.",
    instructions="Write a friendly letter that answers the question. Let your helper translate it.\n",
    model=main,
    model_labels="eu",
    temperature="0.2",
    mode="read",
    tools=[],
    input={"question": data.text(max=20_000)},
    output={"letter": data.text(max=5000)},
    team=team(helper(translator)),
    budget=money("0.10", "EUR"),
    max_model_calls=5,
    timeout="5m",
)

package = agent_package(
    "region",
    version="1.0.0",
    title="Letters of a region",
    description="Two agents that say which models may answer for them, and how different the answers may be.",
    owner=role("service-lead"),
    parts=[writer],
)
