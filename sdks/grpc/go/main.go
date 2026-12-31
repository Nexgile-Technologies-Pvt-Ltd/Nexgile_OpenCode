// An ERP that has an order looked at by the Runtime, over gRPC. ../README.md says how to run it.
//
// It starts a run, follows it, loses the line and goes on, and answers what the run asks, in the name of a person.
package main

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/structpb"

	runtimev1 "acme.test/erp/runtimev1"
)

var (
	area     = cmp.Or(os.Getenv("NEXGILE_AREA"), "finance")
	workflow = cmp.Or(os.Getenv("NEXGILE_WORKFLOW"), "asks")
)

func main() {
	if err := run(os.Args[1]); err != nil {
		log.Fatal(err)
	}
}

func as(token string) context.Context {
	return metadata.AppendToOutgoingContext(context.Background(), "authorization", "Bearer "+token)
}

func run(order string) error {
	encrypted, err := credentials.NewClientTLSFromFile(os.Getenv("NEXGILE_CA"), "")
	if err != nil {
		return err
	}
	line, err := grpc.NewClient(os.Getenv("NEXGILE_GRPC"), grpc.WithTransportCredentials(encrypted))
	if err != nil {
		return err
	}
	defer line.Close()
	runs, decisions := runtimev1.NewRunsClient(line), runtimev1.NewDecisionsClient(line)
	erp, person := as(os.Getenv("NEXGILE_KEY")), as(os.Getenv("NEXGILE_PERSON"))

	// the answer can get lost on the way: with the same key, the same is started once
	input, err := structpb.NewStruct(map[string]any{"order": order})
	if err != nil {
		return err
	}
	key := "order-" + order
	start := &runtimev1.StartRequest{Area: area, Workflow: workflow, Input: input, Key: &key}
	started, err := runs.Start(erp, start)
	if err != nil {
		return err
	}
	again, err := runs.Start(erp, start)
	if err != nil {
		return err
	}
	fmt.Println("started", started.IsNew, again.IsNew, started.RunId == again.RunId)

	var last int64
	follow := func() error {
		// at the end of this function the call is canceled, whatever has happened
		ctx, cancel := context.WithTimeout(erp, 10*time.Minute)
		defer cancel()
		events, err := runs.Follow(ctx, &runtimev1.FollowRequest{Area: area, Run: started.RunId, After: &last})
		if err != nil {
			return err
		}
		for {
			event, err := events.Recv()
			if err != nil {
				return err
			}
			fmt.Println(event.Number, event.Type)
			if event.Type == "run.waits" && event.GetForWhat() == "question" {
				question, err := decisions.GetQuestion(person, &runtimev1.GetQuestionRequest{Area: area, Question: event.GetId()})
				if err != nil {
					return err
				}
				fmt.Println("asks", question.Text)
				note, err := structpb.NewStruct(map[string]any{"note": "It is broken."})
				if err != nil {
					return err
				}
				if _, err := decisions.Answer(person, &runtimev1.AnswerRequest{Area: area, Question: event.GetId(), Answer: note}); err != nil {
					return err
				}
			}
			// only now: what was not done yet comes again
			last = event.Number
			if last == 2 {
				// a line can break at any time, and here it does. Nothing of the run ends with it
				cancel()
				return status.FromContextError(ctx.Err()).Err()
			}
		}
	}
	for {
		err := follow()
		if errors.Is(err, io.EOF) {
			break
		}
		if code := status.Code(err); code != codes.Canceled && code != codes.Unavailable {
			return err
		} else if code == codes.Unavailable {
			time.Sleep(time.Second)
		}
		fmt.Println("goes on behind", last)
	}

	over, err := runs.Wait(erp, &runtimev1.WaitRequest{Area: area, Run: started.RunId})
	if err != nil {
		return err
	}
	fmt.Println("state", over.State)

	// our code stands beside the status of gRPC, and the sentence is for a person
	var beside metadata.MD
	_, err = runs.Start(erp, &runtimev1.StartRequest{Area: area, Workflow: "nothing", Input: &structpb.Struct{}}, grpc.Trailer(&beside))
	if refused := status.Convert(err); refused.Code() != codes.OK {
		fmt.Println("refused", refused.Code(), beside.Get("nexgile-code")[0], refused.Message())
	}
	return nil
}
