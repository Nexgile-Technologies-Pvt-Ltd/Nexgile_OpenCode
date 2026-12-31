package provider

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/hashicorp/terraform-plugin-testing/helper/resource"
	"github.com/hashicorp/terraform-plugin-testing/terraform"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/files"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/shape"
)

// TestAccEachKind is the life of one of each kind: it is made, changed, taken over, changed and deleted by hand, and goes. The framework plans again after each
// step and fails when that plan is not empty.
func TestAccEachKind(t *testing.T) {
	w := theWorld(t)
	for _, s := range w.Kinds {
		// these change what others see, and have a test of their own: without AI many parts of the platform are off, and with this one of Git nobody sees a
		// repository for which they have not signed in themselves
		if s.Kind == "ai-use" || s.Kind == "git" {
			continue
		}
		t.Run(s.Kind, func(t *testing.T) {
			t.Parallel()
			k := kinds.Of(s.Kind)
			if k.CanMake() {
				lifeOfOneThatIsMade(t, k, s)
			} else {
				lifeOfOneThatIsThere(t, k, s)
			}
		})
	}
}

func TestAccWithoutAI(t *testing.T) {
	lifeOfOneThatIsThere(t, kinds.Of("ai-use"), theWorld(t).sample(t, "ai-use"))
}

func TestAccGit(t *testing.T) {
	lifeOfOneThatIsThere(t, kinds.Of("git"), theWorld(t).sample(t, "git"))
}

// says: the platform has for these fields what the file has.
func says(t *testing.T, k *kinds.Kind, id *string, want map[string]any) resource.TestCheckFunc {
	return func(state *terraform.State) error {
		is := state.RootModule().Resources["nexgile_"+k.Name+".x"]
		if is == nil {
			return fmt.Errorf("the state has no nexgile_%s.x", k.Name)
		}
		*id = is.Primary.ID
		item := value(t, asked(t), k.Kind, *id)
		if item == nil {
			return fmt.Errorf("the platform has no %s %s", k.Kind, *id)
		}
		if item.ManagedByCode == nil {
			return fmt.Errorf("the platform does not say that it is kept in code")
		}
		return isSaid(k, item.Value, want)
	}
}

func isSaid(k *kinds.Kind, is, want map[string]any) error {
	for _, f := range k.Fields {
		if _, asked := want[f.Name]; !asked || f.WriteOnly {
			continue
		}
		a, err := shape.DecodeField(f, is)
		if err != nil {
			return err
		}
		b, err := shape.DecodeField(f, want)
		if err != nil {
			return err
		}
		if !shape.Same(&f.Shape, a, b) {
			return fmt.Errorf("%s: the platform says %s, and it should be %s", f.As, shape.Raw(&f.Shape, is[f.Name]), shape.Raw(&f.Shape, want[f.Name]))
		}
	}
	return nil
}

// unread are the attributes that an import cannot know.
func unread(k *kinds.Kind) []string {
	out := []string{attrKeep, attrCleared}
	for _, f := range k.Fields {
		if f.WriteOnly {
			out = append(out, f.As, f.As+endVersion)
		}
	}
	return out
}

func without(value map[string]any, names ...string) map[string]any {
	out := with(value)
	for _, n := range names {
		delete(out, n)
	}
	return out
}

// withTheSecret are the kinds of which nothing is written without their secret.
var withTheSecret = []string{"secrets", "git-sign-ins", "publish-targets", "incident-agents"}

func lifeOfOneThatIsMade(t *testing.T, k *kinds.Kind, s sample) {
	name := "nexgile_" + k.Name + ".x"
	var id string
	changed := with(s.Create, s.Change)
	if k.Kind == "incident-agents" {
		// only a webhook has one
		delete(changed, "address")
	}
	// what the change did, taken back by hand
	back := map[string]any{}
	for field := range readableOf(k, s.Change) {
		if was, found := s.Create[field]; found {
			back[field] = was
		} else if f := k.Fields[slices.IndexFunc(k.Fields, func(f *kinds.Field) bool { return f.Name == field })]; f.HasDefault() {
			back[field] = theDefault(t, f)
		}
	}
	// what nobody can read back is written with it where the platform wants that
	for _, f := range k.Fields {
		if is, found := s.Create[f.Name]; found && f.Secret && !f.Fixed && len(back) > 0 && slices.Contains(withTheSecret, k.Kind) {
			back[f.Name] = is
		}
	}
	steps := []resource.TestStep{{Config: block(t, k, "x", s.Create, style{}), Check: says(t, k, &id, s.Create)}}
	if len(s.Change) > 0 {
		steps = append(steps, resource.TestStep{Config: block(t, k, "x", changed, style{}), Check: says(t, k, &id, changed)})
	}
	steps = append(steps,
		// what is left out and what is written though it is taken anyway are the same
		resource.TestStep{Config: block(t, k, "x", changed, style{explicit: true}), PlanOnly: true},
		resource.TestStep{Config: block(t, k, "x", changed, style{}) + readAgain(k), Check: resource.TestCheckOutput("others", "")},
		resource.TestStep{ResourceName: name, ImportState: true, ImportStateVerify: true, ImportStateVerifyIgnore: unread(k)},
	)
	if len(back) > 0 {
		steps = append(steps,
			resource.TestStep{
				PreConfig: func() { hand(t, k, id, back) },
				Config:    block(t, k, "x", changed, style{}), PlanOnly: true, ExpectNonEmptyPlan: true,
			},
			resource.TestStep{Config: block(t, k, "x", changed, style{}), Check: says(t, k, &id, changed)},
		)
	}
	steps = append(steps, resource.TestStep{
		PreConfig: func() {
			if err := asked(t).Delete(context.Background(), k.Kind, id); err != nil {
				t.Fatal(err)
			}
		},
		Config: block(t, k, "x", changed, style{}), Check: says(t, k, &id, changed),
	})
	resource.Test(t, resource.TestCase{
		ProtoV6ProviderFactories: factories,
		Steps:                    steps,
		CheckDestroy: func(*terraform.State) error {
			if item := value(t, asked(t), k.Kind, id); item != nil {
				return fmt.Errorf("%s %s is still there", k.Kind, id)
			}
			return nil
		},
	})
}

// readAgain is a file that reads the same setting as a data source, and says of which fields it has something else.
func readAgain(k *kinds.Kind) string {
	id, same := "", []string{}
	if !k.One {
		id = "\n  id = nexgile_" + k.Name + ".x.id\n"
	}
	for _, f := range k.Fields {
		if !f.WriteOnly {
			same = append(same, fmt.Sprintf("%s = jsonencode(data.nexgile_%[2]s.read.%[1]s) == jsonencode(nexgile_%[2]s.x.%[1]s)", f.As, k.Name))
		}
	}
	return fmt.Sprintf("data \"nexgile_%s\" \"read\" {%s}\noutput \"others\" {\n  value = join(\", \", [for name, same in { %s } : name if !same])\n}\n", k.Name, id, strings.Join(same, ", "))
}

func hand(t *testing.T, k *kinds.Kind, id string, to map[string]any) {
	t.Helper()
	if _, err := asked(t).Change(context.Background(), k.Kind, id, to, "*", false); err != nil {
		t.Fatalf("changed by hand: %v", err)
	}
}

func lifeOfOneThatIsThere(t *testing.T, k *kinds.Kind, s sample) {
	name := "nexgile_" + k.Name + ".x"
	id := s.ID
	file := func(value map[string]any) string {
		is := block(t, k, "x", value, style{})
		if k.One {
			return is
		}
		// by its id: the names are tried in a test of their own
		return strings.Replace(is, "{\n", "{\n  id = "+files.Text(s.ID)+"\n", 1)
	}
	was := map[string]any{}
	for field := range s.Change {
		was[field] = s.Is[field]
	}
	was = readableOf(k, was)
	steps := []resource.TestStep{{Config: file(s.Change), Check: says(t, k, &id, s.Change)}}
	if len(s.Change) > 0 {
		noNull := map[string]any{}
		for field, is := range was {
			if is != nil {
				noNull[field] = is
			}
		}
		steps = append(steps,
			resource.TestStep{Config: file(noNull), Check: says(t, k, &id, noNull)},
			resource.TestStep{Config: file(s.Change), Check: says(t, k, &id, s.Change)},
			resource.TestStep{Config: file(s.Change) + readAgain(k), Check: resource.TestCheckOutput("others", "")},
		)
	}
	steps = append(steps, resource.TestStep{ResourceName: name, ImportState: true, ImportStateId: s.ID, ImportStateVerify: true, ImportStateVerifyIgnore: unread(k)})
	if len(was) > 0 {
		steps = append(steps,
			resource.TestStep{PreConfig: func() { hand(t, k, id, was) }, Config: file(s.Change), PlanOnly: true, ExpectNonEmptyPlan: true},
			resource.TestStep{Config: file(s.Change), Check: says(t, k, &id, s.Change)},
		)
	}
	resource.Test(t, resource.TestCase{
		ProtoV6ProviderFactories: factories,
		Steps:                    steps,
		CheckDestroy: func(*terraform.State) error {
			item := value(t, asked(t), k.Kind, s.ID)
			if item == nil {
				return fmt.Errorf("%s %s is gone", k.Kind, s.ID)
			}
			if item.ManagedByCode != nil {
				return fmt.Errorf("the platform still says that it is kept in code")
			}
			return isSaid(k, item.Value, was)
		},
	})
}
