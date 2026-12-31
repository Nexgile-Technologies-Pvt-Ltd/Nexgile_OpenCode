"""An ERP that has an order looked at by the Runtime, over gRPC. ../README.md says how to run it.

It starts a run, follows it, loses the line and goes on, and answers what the run asks, in the name of a person.
"""

import os
import sys
import time

import grpc
from google.protobuf.struct_pb2 import Struct
from nexgile.runtime.v1 import runtime_pb2 as api
from nexgile.runtime.v1.runtime_pb2_grpc import DecisionsStub, RunsStub

AREA = os.environ.get("NEXGILE_AREA", "finance")
WORKFLOW = os.environ.get("NEXGILE_WORKFLOW", "asks")


def struct(**fields: object) -> Struct:
    made = Struct()
    made.update(fields)
    return made


def main(order: str) -> None:
    with open(os.environ["NEXGILE_CA"], "rb") as file:
        encrypted = grpc.ssl_channel_credentials(file.read())
    with grpc.secure_channel(os.environ["NEXGILE_GRPC"], encrypted) as line:
        runs, decisions = RunsStub(line), DecisionsStub(line)
        erp = [("authorization", f"Bearer {os.environ['NEXGILE_KEY']}")]
        person = [("authorization", f"Bearer {os.environ['NEXGILE_PERSON']}")]

        # the answer can get lost on the way: with the same key, the same is started once
        input = struct(order=order)
        start = api.StartRequest(area=AREA, workflow=WORKFLOW, key=f"order-{order}", input=input)
        started = runs.Start(start, metadata=erp, timeout=30)
        again = runs.Start(start, metadata=erp, timeout=30)
        print("started", started.is_new, again.is_new, started.run_id == again.run_id)

        last, is_over = 0, False
        while not is_over:
            events = runs.Follow(api.FollowRequest(area=AREA, run=started.run_id, after=last), metadata=erp, timeout=600)
            try:
                for event in events:
                    print(event.number, event.type)
                    if event.type == "run.waits" and event.for_what == "question":
                        question = decisions.GetQuestion(api.GetQuestionRequest(area=AREA, question=event.id), metadata=person, timeout=30)
                        print("asks", question.text)
                        decisions.Answer(api.AnswerRequest(area=AREA, question=event.id, answer=struct(note="It is broken.")), metadata=person, timeout=30)
                    # only now: what was not done yet comes again
                    last = event.number
                    if last == 2:
                        # a line can break at any time, and here it does. Nothing of the run ends with it
                        events.cancel()
                        break
                else:
                    is_over = True
            except grpc.RpcError as error:
                if error.code() not in (grpc.StatusCode.CANCELLED, grpc.StatusCode.UNAVAILABLE):
                    raise
                time.sleep(1)
            if not is_over:
                print("goes on behind", last)

        run = runs.Wait(api.WaitRequest(area=AREA, run=started.run_id), metadata=erp, timeout=60)
        print("state", run.state)

        try:
            runs.Start(api.StartRequest(area=AREA, workflow="nothing", input=struct()), metadata=erp, timeout=30)
        except grpc.RpcError as error:
            # our code stands beside the status of gRPC, and the sentence is for a person
            print("refused", error.code().name, dict(error.trailing_metadata())["nexgile-code"], error.details())


if __name__ == "__main__":
    main(sys.argv[1])
