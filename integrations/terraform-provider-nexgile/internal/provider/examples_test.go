package provider

import (
	"math/big"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/hashicorp/hcl/v2"
	"github.com/hashicorp/hcl/v2/hclsyntax"
	"github.com/hashicorp/terraform-plugin-framework/diag"
	"github.com/hashicorp/terraform-plugin-framework/path"
	"github.com/hashicorp/terraform-plugin-go/tftypes"
	"github.com/zclconf/go-cty/cty"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
)

// valueIn is what an example says in a place. What it takes from somewhere else, such as the id of a repository, nobody knows here.
func valueIn(expr hclsyntax.Expression) tftypes.Value {
	switch e := expr.(type) {
	case *hclsyntax.ObjectConsExpr:
		fields, types := map[string]tftypes.Value{}, map[string]tftypes.Type{}
		for _, item := range e.Items {
			key, _ := item.KeyExpr.Value(nil)
			fields[key.AsString()] = valueIn(item.ValueExpr)
			types[key.AsString()] = fields[key.AsString()].Type()
		}
		return tftypes.NewValue(tftypes.Object{AttributeTypes: types}, fields)
	case *hclsyntax.TupleConsExpr:
		items, types := []tftypes.Value{}, []tftypes.Type{}
		for _, one := range e.Exprs {
			items = append(items, valueIn(one))
			types = append(types, items[len(items)-1].Type())
		}
		return tftypes.NewValue(tftypes.Tuple{ElementTypes: types}, items)
	}
	v, wrong := expr.Value(nil)
	switch {
	case wrong.HasErrors() || !v.IsKnown():
		return tftypes.NewValue(tftypes.DynamicPseudoType, tftypes.UnknownValue)
	case v.IsNull():
		return tftypes.NewValue(tftypes.String, nil)
	case v.Type() == cty.String:
		return tftypes.NewValue(tftypes.String, v.AsString())
	case v.Type() == cty.Bool:
		return tftypes.NewValue(tftypes.Bool, v.True())
	}
	return tftypes.NewValue(tftypes.Number, new(big.Float).Set(v.AsBigFloat()))
}

// wrongIn is what the plan would say about the resources of a file, without a platform.
func wrongIn(t *testing.T, name string, text []byte) (resources int, wrong []string) {
	t.Helper()
	file, bad := hclsyntax.ParseConfig(text, name, hcl.InitialPos)
	if bad.HasErrors() {
		t.Fatal(bad)
	}
	for _, block := range file.Body.(*hclsyntax.Body).Blocks {
		if block.Type != "resource" {
			continue
		}
		for _, k := range kinds.All() {
			if block.Labels[0] != "nexgile_"+k.Name {
				continue
			}
			resources++
			values := row{}
			for as, a := range block.Body.Attributes {
				values[as] = valueIn(a.Expr)
			}
			var diags diag.Diagnostics
			checkFields(k.Fields, values, path.Empty(), false, &diags)
			for _, d := range diags {
				wrong = append(wrong, strings.Join(block.Labels, ".")+": "+d.Summary()+": "+d.Detail())
			}
		}
	}
	return resources, wrong
}

// Whoever adds a kind hears at once that its example is one that the platform would refuse. TestAccExamples, which has a platform, takes some minutes.
func TestExamplesHoldTheRulesOfTheirFields(t *testing.T) {
	seen := 0
	for _, glob := range []string{"resources/*/resource.tf", "company/*.tf"} {
		paths, _ := filepath.Glob(filepath.Join(examples, glob))
		for _, at := range paths {
			text, err := os.ReadFile(at)
			if err != nil {
				t.Fatal(err)
			}
			found, wrong := wrongIn(t, at, text)
			seen += found
			for _, words := range wrong {
				t.Errorf("%s: %s", at, words)
			}
		}
	}
	if seen < len(kinds.All()) {
		t.Errorf("%d resources in the examples, and there are %d kinds", seen, len(kinds.All()))
	}
	_, wrong := wrongIn(t, "made up", []byte(`resource "nexgile_cloud_sign_in" "amazon" {
  name     = "Amazon, read only"
  settings = { cloud = "aws", role = var.role, region = "eu-central-1" }
}`))
	if len(wrong) != 1 || !strings.Contains(wrong[0], `another form than "Amazon, read only"`) {
		t.Errorf("a name that the platform would refuse: %q", wrong)
	}
}
