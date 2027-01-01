package provider

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
)

// What happens between a plan and its apply, or in another file. Nothing of somebody else is written over, and the words say how to go on.

// says runs the tool, and gives what it printed on one line, without the lines that it draws.
func (p *place) says(want int, args ...string) string {
	p.t.Helper()
	return strings.Join(strings.Fields(strings.NewReplacer("│", " ", "╷", " ", "╵", " ").Replace(p.good(want, append(args, "-no-color")...))), " ")
}

func contains(t *testing.T, out string, want ...string) {
	t.Helper()
	for _, words := range want {
		if !strings.Contains(out, words) {
			t.Errorf("%q is not said:\n%s", words, out)
		}
	}
}

func termOf(t *testing.T, term string) string {
	t.Helper()
	items, err := asked(t).List(context.Background(), "spec-terms")
	if err != nil {
		t.Fatal(err)
	}
	for _, item := range items {
		if item.Value["term"] == term {
			return item.ID
		}
	}
	return ""
}

func TestAccSomebodyWasFaster(t *testing.T) {
	theWorld(t)
	k := kinds.Of("spec-terms")
	p := newPlace(t, "faster")
	term := fmt.Sprintf("faster %d", time.Now().UnixNano())
	file := func(meaning string) string {
		return needs + fmt.Sprintf("resource \"nexgile_spec_term\" \"x\" {\n  term = %q\n  meaning = %q\n}\n", term, meaning)
	}
	p.write("main.tf", file("One"))
	p.says(0, "apply", "-auto-approve")
	id := termOf(t, term)

	// somebody changes what the file says, after the plan
	p.write("main.tf", file("Two"))
	p.says(0, "plan", "-out=two.tfplan")
	hand(t, k, id, map[string]any{"meaning": "By hand"})
	contains(t, p.says(1, "apply", "two.tfplan"), "It was not changed", "somebody changed `meaning` since the plan. Plan again to see it", "on main.tf line 8, in resource \"nexgile_spec_term\" \"x\"")
	if is := value(t, asked(t), k.Kind, id).Value["meaning"]; is != "By hand" {
		t.Errorf("it was written over: %v", is)
	}
	// the next plan shows it, and then the file counts
	contains(t, p.says(0, "plan", "-out=two.tfplan"), "By hand", "Two")
	// somebody changes something else, about which the file says nothing: that is no reason to stop, and it stays
	hand(t, k, id, map[string]any{"avoid": []any{"another word"}})
	p.says(0, "apply", "two.tfplan")
	if is := value(t, asked(t), k.Kind, id).Value; is["meaning"] != "Two" || fmt.Sprint(is["avoid"]) != "[another word]" {
		t.Errorf("the platform has %v", is)
	}

	// somebody deletes it after the plan
	p.write("main.tf", file("Three"))
	p.says(0, "plan", "-out=three.tfplan")
	if err := asked(t).Delete(context.Background(), k.Kind, id); err != nil {
		t.Fatal(err)
	}
	contains(t, p.says(1, "apply", "three.tfplan"), "somebody deleted it since the plan. Plan again")
	p.says(0, "apply", "-auto-approve")
	if id = termOf(t, term); id == "" {
		t.Fatal("it was not made again")
	}
	p.says(0, "destroy", "-auto-approve")

	// somebody makes it after the plan
	p.says(0, "plan", "-out=new.tfplan")
	made := fmt.Sprint(byHand(t, "make", map[string]any{"kind": k.Kind, "value": map[string]any{"term": term, "meaning": "By hand"}})["id"])
	contains(t, p.says(1, "apply", "new.tfplan"), "There is one already", term, "import nexgile_spec_term.<name> "+made)
	if is := value(t, asked(t), k.Kind, made).Value["meaning"]; is != "By hand" {
		t.Errorf("it was written over: %v", is)
	}
	p.says(0, "import", "nexgile_spec_term.x", made)
	p.says(0, "apply", "-auto-approve")
	p.says(0, "destroy", "-auto-approve")
}

// TestAccTwoBlocksForOne: two blocks, or two files, want the same thing.
func TestAccTwoBlocksForOne(t *testing.T) {
	w := theWorld(t)
	term := fmt.Sprintf("twice %d", time.Now().UnixNano())
	p := newPlace(t, "twice")
	block := func(name string) string {
		return fmt.Sprintf("resource \"nexgile_spec_term\" %q {\n  term = %q\n  meaning = %q\n}\n", name, term, name)
	}
	p.write("main.tf", needs+block("a")+block("b"))
	contains(t, p.says(1, "apply", "-auto-approve", "-parallelism=1"), "There is one already", "Another block of the files has it already.")
	p.says(0, "destroy", "-auto-approve")
	if termOf(t, term) != "" {
		t.Error("it is still there")
	}

	s := w.sample(t, "agent-limits")
	t.Cleanup(func() { hand(t, kinds.Of(s.Kind), kinds.One, s.Is) })
	limits := func(name string, n int) string {
		return fmt.Sprintf("resource \"nexgile_agent_limits\" %q {\n  runs_at_once = %d\n}\n", name, n)
	}
	p.write("main.tf", needs+limits("a", 7)+limits("b", 8))
	contains(t, p.says(1, "apply", "-auto-approve", "-parallelism=1"), "Twice in the files", "Another block has nexgile_agent_limits already")
	p.says(0, "destroy", "-auto-approve")

	// another folder with files of its own
	p.write("main.tf", needs+limits("a", 7))
	p.says(0, "apply", "-auto-approve")
	other := newPlace(t, "other")
	other.write("main.tf", needs+limits("a", 8))
	contains(t, other.says(1, "apply", "-auto-approve"), "It is kept in code already", "to something else than this file says")
	if is := value(t, asked(t), s.Kind, kinds.One).Value["runsAtOnce"]; fmt.Sprint(is) != "7" {
		t.Errorf("it was written over: %v", is)
	}
	other.write("main.tf", needs+limits("a", 7))
	contains(t, other.says(0, "apply", "-auto-approve"), "It is kept in code already", "to the same as this file")
	other.says(0, "state", "rm", "nexgile_agent_limits.a")
	p.says(0, "destroy", "-auto-approve")
}

// TestAccWrongWords: what is not there, or is said twice, with the words that lead on.
func TestAccWrongWords(t *testing.T) {
	theWorld(t)
	p := newPlace(t, "words")
	p.write("main.tf", needs+"resource \"nexgile_member\" \"x\" {\n  email = \"nobody@words.test\"\n  role = \"viewer\"\n}\n")
	contains(t, p.says(1, "import", "nexgile_member.x", "nobody@words.test"), "There is no such person", "nobody@words.test is neither a member nor invited.")
	contains(t, p.says(1, "import", "nexgile_member.x", "01a2ccd7-6142-7043-9c4e-0f6d4f0c7d10"), "There is no such person", "is no member of the organisation. The address works too.")

	p.write("main.tf", needs+"resource \"nexgile_member\" \"x\" {\n  email = \"words@words.test\"\n  role = \"editor\"\n  auditor = true\n  send_email = false\n}\n")
	contains(t, p.says(0, "apply", "-auto-approve"), "One more time when they have accepted", "apply once more when the invitation is accepted")
	p.says(0, "destroy", "-auto-approve")

	p.write("main.tf", needs+"data \"nexgile_group\" \"x\" {\n  id = \"01a2ccd7-6142-7043-9c4e-0f6d4f0c7d10\"\n}\n")
	contains(t, p.says(1, "plan"), "there is none with the id 01a2ccd7-6142-7043-9c4e-0f6d4f0c7d10")

	for name, lacks := range map[string]string{"organization": EnvOrg, "token": EnvToken} {
		t.Run("without "+name, func(t *testing.T) {
			lacking := newPlace(t, "lacking")
			env := lacking.env[:0:0]
			for _, one := range lacking.env {
				if !strings.HasPrefix(one, lacks+"=") {
					env = append(env, one)
				}
			}
			lacking.env = env
			lacking.write("main.tf", needs+"data \"nexgile_groups\" \"all\" {}\n")
			contains(t, lacking.says(1, "plan"), "It is missing", "`"+name+"`", lacks)
		})
	}
}

// TestAccMeanwhile: another block of the same file, or somebody on the page, changes another part of the same setting in the moment before the change arrives.
func TestAccMeanwhile(t *testing.T) {
	theWorld(t)
	k := kinds.Of("ai-policy")
	p := newPlace(t, "meanwhile")
	before := value(t, asked(t), k.Kind, "org").Value
	t.Cleanup(func() {
		byHand(t, "meanwhile", []any{})
		hand(t, k, "org", map[string]any{"allowBypassPermissions": before["allowBypassPermissions"], "allowLookBack": before["allowLookBack"]})
	})
	hand(t, k, "org", map[string]any{"allowBypassPermissions": true, "allowLookBack": true})
	file := func(is bool) string {
		return needs + fmt.Sprintf("resource \"nexgile_ai_policy\" \"x\" {\n  allow_bypass_permissions = %t\n}\n", is)
	}
	// the field is changed each time, to begin with to `first`
	others := func(field string, first bool, times int) []any {
		out := []any{}
		for i := range times {
			out = append(out, map[string]any{"kind": k.Kind, "value": map[string]any{field: first == (i%2 == 0)}})
		}
		return out
	}
	says := func(when string, bypass, lookBack bool) {
		t.Helper()
		if is := value(t, asked(t), k.Kind, "org").Value; is["allowBypassPermissions"] != bypass || is["allowLookBack"] != lookBack {
			t.Errorf("%s: the platform has %v and %v", when, is["allowBypassPermissions"], is["allowLookBack"])
		}
	}

	// the first time, and a change later: three times somebody is faster with something else, and what they set stays
	p.write("main.tf", file(false))
	byHand(t, "meanwhile", others("allowLookBack", false, 3))
	p.says(0, "apply", "-auto-approve")
	says("the first time", false, false)
	p.write("main.tf", file(true))
	byHand(t, "meanwhile", others("allowLookBack", true, 3))
	p.says(0, "apply", "-auto-approve")
	says("a change", true, true)
	p.says(0, "plan", "-detailed-exitcode")

	// what the file itself says was changed: that is not written over
	p.says(0, "destroy", "-auto-approve")
	hand(t, k, "org", map[string]any{"allowBypassPermissions": false, "allowLookBack": true})
	byHand(t, "meanwhile", others("allowBypassPermissions", true, 1))
	p.write("main.tf", file(false))
	contains(t, p.says(1, "apply", "-auto-approve"), "It was not changed", "somebody changed `allow_bypass_permissions` since the plan")
	says("changed by somebody", true, true)

	// it does not go on for ever
	byHand(t, "meanwhile", others("allowLookBack", false, 50))
	contains(t, p.says(1, "apply", "-auto-approve"), "It was not changed", "It was changed since you read it")
	if left := byHand(t, "meanwhile", []any{})["left"]; left != 40.0 {
		t.Errorf("%v of 50 were not needed: it has to be tried ten times", left)
	}
}
