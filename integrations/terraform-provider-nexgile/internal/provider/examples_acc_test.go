package provider

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
)

const examples = "../../examples"

var (
	made      = regexp.MustCompile(`(?m)^resource "(\w+)"`)
	variables = regexp.MustCompile(`\bvar\.(\w+)`)
)

// here puts what the world of the tests has in the place of what an example calls it.
func here(t *testing.T, w *world, text string) string {
	t.Helper()
	pairs := []string{"01a2ccd7-6142-7043-9c4e-0f6d4f0c7d10", w.Project, "gitlab.example.com", "gitlab.test", "confluence.example.com", "confluence.fabrikam.test", "sonar.example.com", "sonar.fabrikam.test"}
	for kind, name := range map[string]string{"network-systems": "Orders database", "knowledge-sources": "Handbook", "person-sources": "Tickets", "chat-programs": "Acme chat", "chat-rooms": "shop", "ticket-starts": "Shop tickets", "security-projects": "Shop"} {
		if strings.Contains(text, `resource "nexgile_`+kinds.Of(kind).Name+`"`) {
			s := w.sample(t, kind)
			pairs = append(pairs, `= "`+name+`"`, fmt.Sprintf("= %q", nameOf(kinds.Of(kind), value(t, asked(t), kind, s.ID))))
		}
	}
	return strings.NewReplacer(pairs...).Replace(text)
}

// TestAccExamples: every example of the documents goes up, changes nothing when it is planned again, and goes away.
func TestAccExamples(t *testing.T) {
	w := theWorld(t)
	dirs, err := os.ReadDir(filepath.Join(examples, "resources"))
	if err != nil {
		t.Fatal(err)
	}
	// two examples that make something of the same sort may call it the same
	var mu sync.Mutex
	busy := map[string]*sync.Mutex{}
	for _, dir := range dirs {
		t.Run(dir.Name(), func(t *testing.T) {
			// these two change what the others see (TestAccEachKind)
			if dir.Name() != "nexgile_ai_use" && dir.Name() != "nexgile_git" {
				t.Parallel()
			}
			text, err := os.ReadFile(filepath.Join(examples, "resources", dir.Name(), "resource.tf"))
			if err != nil {
				t.Fatal(err)
			}
			sorts := []string{}
			for _, found := range made.FindAllStringSubmatch(string(text), -1) {
				sorts = append(sorts, found[1])
			}
			if !slices.Contains(sorts, dir.Name()) {
				t.Fatalf("the example does not show %s", dir.Name())
			}
			slices.Sort(sorts)
			for _, sort := range slices.Compact(sorts) {
				mu.Lock()
				if busy[sort] == nil {
					busy[sort] = &sync.Mutex{}
				}
				one := busy[sort]
				mu.Unlock()
				one.Lock()
				defer one.Unlock()
			}
			p := newPlace(t, "example")
			p.write("main.tf", needs+here(t, w, string(text)))
			declared := ""
			for _, found := range variables.FindAllStringSubmatch(string(text), -1) {
				if block := fmt.Sprintf("variable %q {\n  type      = string\n  sensitive = true\n}\n", found[1]); !strings.Contains(declared, block) {
					declared += block
					is := w.Variables[found[1]]
					if is == "" {
						t.Fatalf("the world has no value for var.%s", found[1])
					}
					p.env = append(p.env, "TF_VAR_"+found[1]+"="+is)
				}
			}
			p.write("variables.tf", declared)
			p.good(0, "apply", "-no-color", "-auto-approve")
			p.good(0, "plan", "-no-color", "-detailed-exitcode")
			p.good(0, "destroy", "-no-color", "-auto-approve")
		})
	}
}

// everythingThere is every setting of the organisation as it is, by kind.
func everythingThere(t *testing.T) map[string]string {
	t.Helper()
	c, out := asked(t), map[string]string{}
	for _, k := range kinds.All() {
		items, err := c.List(context.Background(), k.Kind)
		if err != nil {
			t.Fatal(k.Kind, err)
		}
		for _, item := range items {
			text, _ := json.Marshal(map[string]any{"value": item.Value, "kept": item.ManagedByCode})
			out[k.Kind+" "+item.ID] = string(text)
		}
	}
	return out
}

func difference(a, b map[string]string) []string {
	out := []string{}
	for id, is := range a {
		if b[id] != is {
			out = append(out, fmt.Sprintf("%s: %s, and then %s", id, is, b[id]))
		}
	}
	for id, is := range b {
		if _, found := a[id]; !found {
			out = append(out, fmt.Sprintf("%s is new: %s", id, is))
		}
	}
	return out
}

// TestAccCompany: the example of a whole company goes up, is changed, and goes away without a rest.
func TestAccCompany(t *testing.T) {
	w := theWorld(t)
	before := everythingThere(t)
	p := newPlace(t, "company")
	p.env = append(p.env, "TF_VAR_npm_token=a-token-for-packages")
	paths, _ := filepath.Glob(filepath.Join(examples, "company", "*.tf*"))
	for _, path := range paths {
		text, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		p.write(filepath.Base(path), here(t, w, string(text)))
	}
	vars := "-var-file=company.tfvars"
	p.good(0, "apply", "-no-color", "-auto-approve", vars)
	p.good(0, "plan", "-no-color", "-detailed-exitcode", vars)
	if where := p.stands("a-token-for-packages"); len(where) > 0 {
		t.Fatalf("the token stands in %v", where)
	}
	// Tom accepts, and the next run puts Tom into the teams
	byHand(t, "accept", map[string]any{"email": "tom@acme.test"})
	if out := p.good(0, "apply", "-no-color", "-auto-approve", vars); !strings.Contains(out, "2 changed") {
		t.Fatal(out)
	}
	p.good(0, "plan", "-no-color", "-detailed-exitcode", vars)
	// a team gets more money, somebody goes, and a rule is another one
	text, _ := os.ReadFile(filepath.Join(p.dir, "company.tfvars"))
	changed := strings.NewReplacer("budget_usd = 600", "budget_usd = 750", `  "lena@acme.test" = { role = "viewer", teams = ["Support"] }`+"\n", "", `rules = "Careful"`, `rules = "Normal"`).Replace(string(text))
	if len(changed) >= len(text) {
		t.Fatal("the example has other words now, and this test changes nothing")
	}
	p.write("company.tfvars", changed)
	out := p.good(2, "plan", "-no-color", "-detailed-exitcode", vars)
	if !strings.Contains(out, "1 to add, 3 to change, 2 to destroy") {
		t.Fatal(out)
	}
	p.good(0, "apply", "-no-color", "-auto-approve", vars)
	p.good(0, "plan", "-no-color", "-detailed-exitcode", vars)
	p.good(0, "destroy", "-no-color", "-auto-approve", vars)
	after := everythingThere(t)
	if rest := difference(before, after); len(rest) > 0 {
		t.Fatalf("what is left:\n%s", strings.Join(rest, "\n"))
	}
}
