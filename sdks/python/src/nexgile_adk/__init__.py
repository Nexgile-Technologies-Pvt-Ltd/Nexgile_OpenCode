"""The Nexgile ADK for Python: describe an agent package in code.

It describes and runs nothing. `build` gives the files of the package, the same ones that a person writes by hand or in Studio::

    from nexgile_adk import agent_package, build, role

    package = agent_package("refund", version="1.0.0", description="...", owner=role("finance-head"), parts=[refund])
    build(package).write("dist/refund")
"""

from nexgile_adk import (
    approval,
    blocks,
    call,
    computing,
    content,
    data,
    decide,
    expr,
    form,
    judging,
    limit,
    mail,
    outside,
    planning,
    scoring,
    start,
    testing,
    things,
    visitors,
)
from nexgile_adk.agents import (
    Agent,
    agent,
    calculate,
    chat,
    data_file,
    every_question,
    every_sentence,
    fill_template,
    helper,
    history,
    memory,
    only_in,
    prompt,
    proposals,
    short_lists,
    team,
    what_was_done,
    write_files,
)
from nexgile_adk.asking import Questions, all_rows, questions, rows
from nexgile_adk.checking import Finding
from nexgile_adk.entries import (
    Action,
    BusinessObject,
    Example,
    KnownAnswer,
    Link,
    Number,
    Read,
    Rule,
    action,
    approved,
    ask_tables,
    business_object,
    check,
    example,
    found_by,
    known,
    link,
    number,
    rates,
    read,
    rule,
    sent_in_field,
    sent_in_header,
    source,
)  # fmt: skip
from nexgile_adk.errors import WrongExpression, WrongPackage
from nexgile_adk.facts import DocumentFacts, Fact, Thing, fact, facts, thing
from nexgile_adk.judging import Judge, judge
from nexgile_adk.keeping import Kept, kept
from nexgile_adk.others import OtherAgent, OtherWorkflow, other_agent, other_workflow
from nexgile_adk.package import AgentPackage, Built, agent_package, build
from nexgile_adk.part import Money, Place, Value, money, person, role
from nexgile_adk.resources import (
    Connection,
    Document,
    Model,
    Policy,
    Skill,
    TableFile,
    Template,
    connection,
    document,
    model,
    policy,
    skill,
    skill_folder,
    table_file,
    template,
)
from nexgile_adk.scripts import Script, script
from nexgile_adk.simulating import SimulatedUser, Wish, simulated_user, wish
from nexgile_adk.workflows import Column, Step, Steps, Workflow, column, decides_about, retry, workflow

__all__ = [
    "Action", "Agent", "AgentPackage", "Built", "BusinessObject", "Column", "Connection", "Document", "DocumentFacts", "Example", "Fact", "Finding", "Judge", "Kept", "KnownAnswer", "Link", "Model", "Money", "Number", "OtherAgent", "OtherWorkflow", "Place", "Policy", "Questions",
    "Read", "Rule", "Script", "SimulatedUser", "Skill", "Step", "Steps", "TableFile", "Template", "Thing", "Value", "Wish", "Workflow", "WrongExpression", "WrongPackage", "action", "agent", "agent_package", "all_rows", "approval", "approved", "ask_tables", "blocks", "build", "business_object", "calculate", "call",
    "chat", "check", "column", "computing", "connection", "content", "data", "data_file", "decide", "decides_about", "document", "every_question", "every_sentence", "example", "expr", "fact", "facts", "fill_template", "form", "found_by", "helper", "history", "judge", "judging", "kept", "known", "limit", "link", "mail", "memory", "model", "money",
    "number", "only_in", "other_agent", "other_workflow", "outside", "person", "planning", "policy", "prompt", "proposals", "questions", "rates", "read", "retry", "role", "rows", "rule", "scoring", "script", "sent_in_field", "sent_in_header", "short_lists", "simulated_user", "skill", "skill_folder", "source", "start", "table_file", "team", "template", "testing", "thing", "things", "visitors", "what_was_done", "wish", "workflow", "write_files",
]  # fmt: skip
