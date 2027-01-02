// With the program that `openapi-generator -g go` makes of the description.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"

	"example.com/programs/made"
)

func must[T any](value T, err error) T {
	if err != nil {
		panic(err)
	}
	return value
}

func main() {
	settings := made.NewConfiguration()
	settings.Servers = made.ServerConfigurations{{URL: os.Getenv("NEXGILE_ADDRESS")}}
	settings.AddDefaultHeader("Authorization", "Bearer "+os.Getenv("NEXGILE_ACCESS_KEY"))
	api, ctx := made.NewAPIClient(settings), context.Background()

	what := made.NewRunsStartRequest(map[string]interface{}{"order": os.Getenv("ORDER")})
	what.SetPackage("client-tests")
	begun, _, err := api.RunsAPI.RunsStart(ctx, "finance", "asks").RunsStartRequest(*what).Execute()
	must(begun, err)
	fmt.Println("begun", begun.GetRunId())

	look := func(run string) (*made.RunsGet200Response, error) {
		found, _, err := api.RunsAPI.RunsGet(ctx, "finance", run).Execute()
		return found, err
	}
	run := must(look(begun.GetRunId()))
	for run.GetState() != "done" {
		time.Sleep(200 * time.Millisecond)
		run = must(look(begun.GetRunId()))
	}

	listed := []string{}
	for asked := api.RunsAPI.RunsList(ctx, "finance").Limit(2); ; {
		page, _, err := asked.Execute()
		must(page, err)
		for _, one := range page.GetRuns() {
			listed = append(listed, one.GetId())
		}
		next, isThere := page.GetNextOk()
		if !isThere || next == nil {
			break
		}
		asked = asked.Before(*next)
	}

	sent := make([]byte, 102400)
	for at := range sent {
		sent[at] = byte(at % 256)
	}
	path := filepath.Join(must(os.MkdirTemp("", "made")), "1.bin")
	if err := os.WriteFile(path, sent, 0o600); err != nil {
		panic(err)
	}
	file, _, err := api.FilesAPI.FilesBegin(ctx, "finance").Name("Größe 1.bin").Body(must(os.Open(path))).Execute()
	must(file, err)
	taken, _, err := api.FilesAPI.FilesContent(ctx, "finance", file.GetId()).Execute()
	same := bytes.Equal(must(io.ReadAll(must(taken, err))), sent)

	_, err = look("00000000-0000-4000-8000-000000000000")
	var problem *made.GenericOpenAPIError
	if !errors.As(err, &problem) {
		panic(err)
	}
	refused := problem.Model().(made.Error)

	said := must(json.Marshal(map[string]any{"state": run.GetState(), "listed": listed, "file": file.GetName(), "same": same, "refused": refused.Error.GetCode()}))
	fmt.Println(string(said))
}
