package provider

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"testing"

	"github.com/hashicorp/terraform-plugin-testing/helper/resource"
	"github.com/hashicorp/terraform-plugin-testing/terraform"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
)

// What is there from the start: it keeps what the file does not say, and gets back what it had.

func platformHas(t *testing.T, kind, id string, want map[string]any) resource.TestCheckFunc {
	return func(*terraform.State) error {
		item := value(t, asked(t), kind, id)
		if item == nil {
			return fmt.Errorf("%s %s is gone", kind, id)
		}
		return isSaid(kinds.Of(kind), item.Value, want)
	}
}

// TestAccFoundByName: a repository is named in the file, in whatever letters.
func TestAccFoundByName(t *testing.T) {
	w := theWorld(t)
	s := w.sample(t, "comment-commands")
	item := value(t, asked(t), s.Kind, s.ID)
	name := aboutText(item, "repository")
	file := func(name, more string) string {
		return fmt.Sprintf("resource \"nexgile_comment_command\" \"x\" {\n  repository = %q\n  %s\n}\n", name, more)
	}
	resource.Test(t, resource.TestCase{
		ProtoV6ProviderFactories: factories,
		CheckDestroy:             platformHas(t, s.Kind, s.ID, s.Is),
		Steps: []resource.TestStep{
			{Config: file(name, "budget_usd = 3"), Check: resource.ComposeTestCheckFunc(resource.TestCheckResourceAttr("nexgile_comment_command.x", "id", s.ID), platformHas(t, s.Kind, s.ID, with(s.Is, map[string]any{"budgetUsd": json.Number("3")})))},
			{ResourceName: "nexgile_comment_command.x", ImportState: true, ImportStateId: name, ImportStateVerify: true},
			{Config: file("CFG"+name[3:], "budget_usd = 3"), Check: resource.TestCheckResourceAttr("nexgile_comment_command.x", "id", s.ID), ExpectError: nil},
			{Config: file("acme/unknown", "budget_usd = 3"), ExpectError: regexp.MustCompile(`there is none with\s+repository = "acme/unknown". There are:`)},
			{Config: "resource \"nexgile_comment_command\" \"x\" {\n  budget_usd = 3\n}\n", ExpectError: regexp.MustCompile("nexgile_comment_command needs `repository` or `id`")},
		},
	})
}

// TestAccLeftOutAndCleared: what a file does not say stays, also when somebody changes it, and `cleared` empties a field.
func TestAccLeftOutAndCleared(t *testing.T) {
	w := theWorld(t)
	s := w.sample(t, "agent-limits")
	k := kinds.Of(s.Kind)
	names := clearable(k)
	if len(names) < 2 {
		t.Fatalf("%s has no fields that can be empty", s.Kind)
	}
	one, other := k.Field(names[0]), k.Field(names[1])
	file := func(lines string) string { return "resource \"nexgile_agent_limits\" \"x\" {\n" + lines + "\n}\n" }
	resource.Test(t, resource.TestCase{
		ProtoV6ProviderFactories: factories,
		CheckDestroy:             platformHas(t, s.Kind, kinds.One, map[string]any{one.Name: s.Is[one.Name]}),
		Steps: []resource.TestStep{
			{Config: file(one.As + " = 7"), Check: platformHas(t, s.Kind, kinds.One, map[string]any{one.Name: json.Number("7")})},
			// somebody sets the other one on the page: the file says nothing about it
			{PreConfig: func() { hand(t, k, kinds.One, map[string]any{other.Name: 9}) }, Config: file(one.As + " = 7"), PlanOnly: true},
			{Config: file(`cleared = ["` + one.As + `"]`), Check: platformHas(t, s.Kind, kinds.One, map[string]any{one.Name: nil, other.Name: json.Number("9")})},
			{Config: file(one.As + " = 7\ncleared = [\"" + one.As + "\"]"), ExpectError: regexp.MustCompile("has a value in the file, and is to be empty")},
			{Config: file(`cleared = ["nothing"]`), ExpectError: regexp.MustCompile("is none of the arguments that can be")},
			{PreConfig: func() { hand(t, k, kinds.One, map[string]any{other.Name: nil}) }, Config: file(one.As + " = 7"), Check: platformHas(t, s.Kind, kinds.One, map[string]any{one.Name: json.Number("7")})},
		},
	})
}

// TestAccKept: with `keep_on_destroy` the setting stays as the file had it.
func TestAccKept(t *testing.T) {
	w := theWorld(t)
	s := w.sample(t, "guests")
	t.Cleanup(func() { hand(t, kinds.Of(s.Kind), kinds.One, s.Is) })
	resource.Test(t, resource.TestCase{
		ProtoV6ProviderFactories: factories,
		CheckDestroy:             platformHas(t, s.Kind, kinds.One, map[string]any{"allowedDomains": []any{"kept.test"}}),
		Steps:                    []resource.TestStep{{Config: "resource \"nexgile_guests\" \"x\" {\n  allowed_domains = [\"kept.test\"]\n  keep_on_destroy = true\n}\n"}},
	})
}

// TestAccUnknownKind: a kind that the platform does not know, as when it is older than the provider.
func TestAccUnknownKind(t *testing.T) {
	theWorld(t)
	if _, err := asked(t).List(context.Background(), "unicorns"); err == nil || !strings.Contains(err.Error(), "older than this provider") {
		t.Error(err)
	}
}

// TestAccForeseen: a plan says already what the platform will refuse, or that somebody made one of this name by hand.
func TestAccForeseen(t *testing.T) {
	theWorld(t)
	p := newPlace(t, "foreseen")
	set := func(name string) string {
		return needs + "resource \"nexgile_rule_set\" \"x\" {\n  name  = \"" + name + "\"\n  rules = { mode = \"ask\" }\n}\n"
	}
	// the tool warns of the provider that is taken from a folder
	warnings := func(out string) int {
		return strings.Count(out, "Warning:") - strings.Count(out, "Warning: Provider development overrides")
	}
	plan := func(want ...string) {
		t.Helper()
		out := strings.Join(strings.Fields(strings.ReplaceAll(p.good(0, "plan", "-no-color"), "│", " ")), " ")
		if !strings.Contains(out, "Plan: 1 to add") || (warnings(out) > 0) != (len(want) > 0) {
			t.Errorf("%d warnings:\n%s", warnings(out), out)
		}
		for _, words := range want {
			if !strings.Contains(out, words) {
				t.Errorf("%q is not said:\n%s", words, out)
			}
		}
	}
	p.write("main.tf", set("Foreseen"))
	plan()

	made := fmt.Sprint(byHand(t, "make", map[string]any{"kind": "rule-sets", "value": map[string]any{"name": "FORESEEN", "rules": map[string]any{"mode": "ask"}}})["id"])
	plan("There is one by this name", "somebody made Foreseen by hand", "import nexgile_rule_set.<name> "+made)

	t.Cleanup(func() { byHand(t, "turn", map[string]any{"key": "cloud.rule_sets", "on": true}) })
	byHand(t, "turn", map[string]any{"key": "cloud.rule_sets", "on": false})
	plan("This part of the platform is off", "nexgile_rule_set: the organisation has it not switched on")
	if out := p.good(1, "apply", "-no-color", "-auto-approve"); !strings.Contains(out, "This feature is turned off for now.") {
		t.Error(out)
	}
	byHand(t, "turn", map[string]any{"key": "cloud.rule_sets", "on": true})

	// what the files have already is no second one, also while it is made anew
	if err := asked(t).Delete(context.Background(), "rule-sets", made); err != nil {
		t.Fatal(err)
	}
	p.good(0, "apply", "-no-color", "-auto-approve")
	if out := p.good(2, "plan", "-no-color", "-detailed-exitcode", "-replace=nexgile_rule_set.x"); warnings(out) > 0 {
		t.Errorf("no warning is expected:\n%s", out)
	}
	p.good(0, "destroy", "-no-color", "-auto-approve")
}

// TestAccReading: every data source answers, with what the resources of the same names say.
func TestAccReading(t *testing.T) {
	w := theWorld(t)
	c := asked(t)
	infos, err := c.Kinds(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	config, checks := "", []resource.TestCheckFunc{}
	for _, info := range infos {
		if !info.IsOn {
			t.Errorf("%s is off in the world of the tests", info.Kind)
			continue
		}
		k := kinds.Of(info.Kind)
		items, err := c.List(context.Background(), k.Kind)
		if err != nil {
			t.Fatal(err)
		}
		if !k.One {
			config += fmt.Sprintf("data \"nexgile_%s\" \"all\" {}\n", pluralOf(k))
			checks = append(checks, resource.TestCheckResourceAttr("data.nexgile_"+pluralOf(k)+".all", "all.#", fmt.Sprint(len(items))))
			if len(items) == 0 {
				continue
			}
			config += fmt.Sprintf("data \"nexgile_%s\" \"one\" {\n  id = %q\n}\n", k.Name, items[0].ID)
		} else {
			config += fmt.Sprintf("data \"nexgile_%s\" \"one\" {}\n", k.Name)
			checks = append(checks, resource.TestCheckResourceAttr("data.nexgile_"+k.Name+".one", attrOrg, w.OrgID))
		}
		checks = append(checks, resource.TestCheckResourceAttr("data.nexgile_"+k.Name+".one", "id", items[0].ID))
	}
	config += fmt.Sprintf("data \"nexgile_member\" \"editor\" {\n  email = %q\n}\n", w.Editor.Email)
	checks = append(checks, resource.TestCheckResourceAttr("data.nexgile_member.editor", "id", w.Editor.UserID), resource.TestCheckResourceAttr("data.nexgile_member.editor", "user_id", w.Editor.UserID), resource.TestCheckResourceAttr("data.nexgile_organization.one", "slug", w.Slug))
	resource.Test(t, resource.TestCase{
		ProtoV6ProviderFactories: factories,
		Steps: []resource.TestStep{
			{Config: config, Check: resource.ComposeAggregateTestCheckFunc(checks...)},
			{Config: "data \"nexgile_member\" \"x\" {}\n", ExpectError: regexp.MustCompile("needs `email` or `id`")},
			{Config: "data \"nexgile_member\" \"x\" {\n  email = \"nobody@acme.test\"\n}\n", ExpectError: regexp.MustCompile("there is none with email")},
		},
	})
}
