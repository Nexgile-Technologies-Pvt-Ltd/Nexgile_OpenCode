package provider

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"
	"testing"

	"github.com/hashicorp/terraform-plugin-framework/providerserver"
	"github.com/hashicorp/terraform-plugin-go/tfprotov6"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/api"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/files"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
)

// The acceptance tests talk to a platform that apps/platform-api/src/modules/settings-api/__tests__/provider.acceptance.ts starts. It says in a file what is there.

type sample struct {
	Kind string `json:"kind"`
	// ID of the one that is there from the start.
	ID string `json:"id"`
	// Create is what is made; empty where the setting is there from the start, and then Is says what it is.
	Create map[string]any `json:"create"`
	Is     map[string]any `json:"is"`
	Change map[string]any `json:"change"`
}

type world struct {
	Kinds  []sample `json:"kinds"`
	Slug   string   `json:"slug"`
	OrgID  string   `json:"orgId"`
	Owner  string   `json:"owner"`
	Editor struct {
		UserID string `json:"userId"`
		Email  string `json:"email"`
	} `json:"editor"`
	Project string `json:"project"`
	// Variables of the examples.
	Variables map[string]string `json:"variables"`
}

var readWorld = sync.OnceValues(func() (*world, error) {
	text, err := os.ReadFile(os.Getenv("NEXGILE_TEST_WORLD"))
	if err != nil {
		return nil, err
	}
	w := &world{}
	read := json.NewDecoder(bytes.NewReader(text))
	read.UseNumber()
	return w, read.Decode(w)
})

func theWorld(t *testing.T) *world {
	t.Helper()
	if os.Getenv("TF_ACC") == "" {
		t.Skip("needs the platform of provider.acceptance.ts")
	}
	w, err := readWorld()
	if err != nil {
		t.Fatal(err)
	}
	return w
}

func (w *world) sample(t *testing.T, kind string) sample {
	for _, s := range w.Kinds {
		if s.Kind == kind {
			return s
		}
	}
	t.Fatalf("no sample of %s", kind)
	return sample{}
}

var factories = map[string]func() (tfprotov6.ProviderServer, error){"nexgile": providerserver.NewProtocol6WithError(New("test")())}

// asked is a client of its own for what somebody does outside of the files.
func asked(t *testing.T) *api.Client {
	t.Helper()
	c, err := api.New(os.Getenv(EnvURL), os.Getenv(EnvOrg), os.Getenv(EnvToken), "test")
	if err != nil {
		t.Fatal(err)
	}
	return c
}

// byHand asks the platform of the test for something that only people do.
func byHand(t *testing.T, what string, body any) map[string]any {
	t.Helper()
	text, _ := json.Marshal(body)
	answer, err := http.Post(os.Getenv(EnvURL)+"/_test/"+what, "application/json", bytes.NewReader(text))
	if err != nil {
		t.Fatal(err)
	}
	defer answer.Body.Close()
	is, _ := io.ReadAll(answer.Body)
	if answer.StatusCode != http.StatusOK {
		t.Fatalf("%s: %d %s", what, answer.StatusCode, is)
	}
	out := map[string]any{}
	_ = json.Unmarshal(is, &out)
	return out
}

func with(values ...map[string]any) map[string]any {
	out := map[string]any{}
	for _, v := range values {
		for name, is := range v {
			out[name] = is
		}
	}
	return out
}

// how a file is written in a test.
type style struct {
	// every field, also with what the platform takes anyway, and `null`
	explicit bool
	// lines on top
	more []string
}

func theDefault(t *testing.T, f *kinds.Field) any {
	t.Helper()
	var is any
	read := json.NewDecoder(bytes.NewReader(f.Default))
	read.UseNumber()
	if err := read.Decode(&is); err != nil {
		t.Fatal(err)
	}
	return is
}

// block writes the resource of a kind with these values.
func block(t *testing.T, k *kinds.Kind, label string, value map[string]any, s style) string {
	t.Helper()
	lines := []files.Attribute{}
	for _, f := range k.Fields {
		is, found := value[f.Name]
		if !found && s.explicit && !f.WriteOnly && f.HasDefault() {
			is, found = theDefault(t, f), true
		}
		if !found || (is == nil && !s.explicit) {
			continue
		}
		text, err := files.Expression(f, map[string]any{f.Name: is})
		if err != nil {
			t.Fatal(err)
		}
		if text == "null" && f.Part != "" {
			continue
		}
		lines = append(lines, files.Attribute{As: f.As, Value: text})
	}
	return files.Pretty(files.Block(fmt.Sprintf("resource %q %q", "nexgile_"+k.Name, label), lines, "")+"\n") + strings.Join(s.more, "\n")
}

func value(t *testing.T, c *api.Client, kind, id string) *api.Item {
	t.Helper()
	item, err := c.Get(context.Background(), kind, id)
	if err != nil {
		t.Fatal(err)
	}
	return item
}
