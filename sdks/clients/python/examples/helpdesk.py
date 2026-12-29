"""A program talks with the help desk in the name of a person. NEXGILE_ACCESS_KEY is a token of the sign-in service for that person here."""

from nexgile_runtime import Runtime

desk = Runtime().area("finance").agent("refunds").talk()
print(desk.say("Is inv-1011 paid?").text)

said = desk.say("Then please refund it.")
if said.approval:
    print("It asks for a yes:", said.approval["action"], said.approval["amount"])
    said = said.refuse("Please send the parcel once more.")
print(said.text)
