package provider

import (
	"context"
	"encoding/json"
	"fmt"
	"math/big"
	"slices"
	"strings"
	"testing"

	"github.com/hashicorp/terraform-plugin-framework/datasource"
	"github.com/hashicorp/terraform-plugin-framework/diag"
	"github.com/hashicorp/terraform-plugin-framework/path"
	"github.com/hashicorp/terraform-plugin-framework/provider"
	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-go/tftypes"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/api"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/shape"
)

// The schemas are right for the framework, and no two resources have one name.
func TestSchemas(t *testing.T) {
	ctx := context.Background()
	p := New("test")()
	var meta provider.SchemaResponse
	p.Schema(ctx, provider.SchemaRequest{}, &meta)
	if d := meta.Schema.ValidateImplementation(ctx); d.HasError() {
		t.Fatal(d)
	}
	names := map[string]bool{}
	for _, make := range p.Resources(ctx) {
		r := make()
		var name resource.MetadataResponse
		var is resource.SchemaResponse
		r.Metadata(ctx, resource.MetadataRequest{ProviderTypeName: "nexgile"}, &name)
		r.Schema(ctx, resource.SchemaRequest{}, &is)
		if d := is.Schema.ValidateImplementation(ctx); d.HasError() {
			t.Errorf("%s: %v", name.TypeName, d)
		}
		if names[name.TypeName] {
			t.Errorf("%s is there twice", name.TypeName)
		}
		names[name.TypeName] = true
		for as, a := range is.Schema.Attributes {
			if a.GetMarkdownDescription() == "" {
				t.Errorf("%s.%s has no words", name.TypeName, as)
			}
		}
	}
	sources := map[string]bool{}
	for _, make := range p.DataSources(ctx) {
		d := make()
		var name datasource.MetadataResponse
		var is datasource.SchemaResponse
		d.Metadata(ctx, datasource.MetadataRequest{ProviderTypeName: "nexgile"}, &name)
		d.Schema(ctx, datasource.SchemaRequest{}, &is)
		if diags := is.Schema.ValidateImplementation(ctx); diags.HasError() {
			t.Errorf("%s: %v", name.TypeName, diags)
		}
		if sources[name.TypeName] {
			t.Errorf("the data source %s is there twice", name.TypeName)
		}
		sources[name.TypeName] = true
	}
	for name := range names {
		if !sources[name] {
			t.Errorf("%s has no data source", name)
		}
	}
}

// A secret is marked as one, in every resource that has one, and what stands in the state is never its other form.
func TestEverySecretIsMarked(t *testing.T) {
	n := 0
	for _, k := range kinds.All() {
		if !IsResource(k) {
			continue
		}
		a := attributes(k)
		for _, f := range k.Fields {
			if f.Secret {
				n++
				if !f.WriteOnly || !a[f.As].IsSensitive() || !a[f.As+endUnseen].IsWriteOnly() || a[f.As+endVersion] == nil {
					t.Errorf("%s.%s can be seen", k.Kind, f.As)
				}
			}
		}
	}
	if n < 10 {
		t.Errorf("only %d secrets", n)
	}
}

func checked(kind string, values row) string {
	var diags diag.Diagnostics
	checkFields(kinds.Of(kind).Fields, values, path.Empty(), false, &diags)
	out := []string{}
	for _, d := range diags {
		at := ""
		if with, ok := d.(diag.DiagnosticWithPath); ok {
			at = with.Path().String() + ": "
		}
		out = append(out, at+d.Detail())
	}
	return strings.Join(out, "\n")
}

func from(t *testing.T, kind, as, is string) tftypes.Value {
	t.Helper()
	f := kinds.Of(kind).Field(as)
	if f == nil {
		t.Fatalf("%s has no %s", kind, as)
	}
	var value any
	read := json.NewDecoder(strings.NewReader(is))
	read.UseNumber()
	if err := read.Decode(&value); err != nil {
		t.Fatal(err)
	}
	v, err := shape.DecodeField(f, map[string]any{f.Name: value})
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func TestWhatIsWrongIsSaidBeforeAPlan(t *testing.T) {
	long := strings.Repeat("🙂", 41)
	for _, c := range []struct{ kind, as, is, want string }{
		{"budgets", "period", `"year"`, `period: It is one of "day" or "week" or "month", and not "year".`},
		{"budgets", "amount_usd", `-1`, `amount_usd: It is at least 0.`},
		{"budgets", "amount_usd", `10000001`, `amount_usd: It is at most 10000000.`},
		{"budgets", "amount_usd", `10000000`, ``},
		{"budgets", "warn_percent", `80.5`, `warn_percent: It is a whole number.`},
		{"budgets", "user_id", `"olivia"`, `user_id: It is an id, such as 01a2ccd7-6142-7043-9c4e-0f6d4f0c7d10, and not "olivia".`},
		{"groups", "name", `""`, `name: It must not be empty.`},
		{"organization", "name", `"` + long + `"`, `name: It has at most 80 characters, and not 82.`},
		{"organization", "name", `"a\u0007"`, `name: It needs another form than "a\a"`},
		{"organization", "name", `"Käse & Co"`, ``},
		{"members", "ends_on", `"30.6.2027"`, `ends_on: It is a day such as 2027-06-30, and not "30.6.2027".`},
		{"secrets", "expires_at", `"tomorrow"`, `expires_at: It is a time such as 2027-06-30T18:00:00Z, and not "tomorrow".`},
		{"secrets", "value", `""`, `value: It must not be empty.`},
	} {
		got := checked(c.kind, row{c.as: from(t, c.kind, c.as, c.is)})
		if c.want == "" && got != "" || !strings.HasPrefix(got, c.want) {
			t.Errorf("%s.%s = %s: %q", c.kind, c.as, c.is, got)
		}
	}
	// what is not known yet cannot be wrong
	if got := checked("budgets", row{"period": unknownText, "amount_usd": tftypes.NewValue(tftypes.Number, tftypes.UnknownValue)}); got != "" {
		t.Error(got)
	}
}

func TestTooMuchOfIt(t *testing.T) {
	var kind string
	var f *kinds.Field
	for _, k := range kinds.All() {
		for _, one := range k.Fields {
			if (one.Type == "set" || one.Type == "list") && one.MaxItems > 0 && one.MaxItems < 200 && one.Of.Type == "string" && one.Of.Pattern == "" && len(one.Of.Enum) == 0 {
				kind, f = k.Kind, one
			}
		}
	}
	items := []tftypes.Value{}
	for i := range f.MaxItems + 1 {
		items = append(items, text(fmt.Sprint("x", i)))
	}
	if got := checked(kind, row{f.As: tftypes.NewValue(shape.Type(&f.Shape), items)}); !strings.Contains(got, fmt.Sprintf("It has at most %d, and not %d.", f.MaxItems, len(items))) {
		t.Errorf("%s.%s: %q", kind, f.As, got)
	}
	items = []tftypes.Value{nothing}
	if got := checked(kind, row{f.As: tftypes.NewValue(shape.Type(&f.Shape), items)}); !strings.Contains(got, "compact([…])") {
		t.Errorf("%q", got)
	}
}

// An object with several shapes: a field belongs to some of them, and some need it.
func TestShapesOfAnObject(t *testing.T) {
	what := kinds.Of("message-rules").Field("what")
	kind := func(words string) string {
		var is any
		_ = json.Unmarshal([]byte(words), &is)
		v, err := shape.DecodeField(what, map[string]any{"what": is})
		if err != nil {
			t.Fatal(err)
		}
		return checked("message-rules", row{"what": v})
	}
	if got := kind(`{"kind":"pattern","pattern":"KD-[0-9]{6}"}`); got != "" {
		t.Error(got)
	}
	if got := kind(`{"kind":"pattern"}`); !strings.Contains(got, "With `kind` = \"pattern\" it needs `pattern`") {
		t.Error(got)
	}
	if got := kind(`{"kind":"words","words":["a"],"pattern":"x"}`); !strings.Contains(got, "`pattern` belongs to `kind` = \"pattern\", and here it is \"words\".") {
		t.Error(got)
	}
}

// An object of which no field says which one it is: what does not go together is said, and never what stands in it.
func TestWaysOfAnObject(t *testing.T) {
	secret := "figd-0123456789" // gitleaks:allow: a test value, not a secret (OPS-05)
	for is, want := range map[string]string{
		`{"token":"` + secret + `"}`:                         "",
		`{"token":"` + secret + `","email":"mia@acme.test"}`: "",
		`{"token":"` + secret + `","header":"X-Key"}`:        "",
		`{"open":true}`:                        "",
		`{"people":{}}`:                        "",
		`{"certificate":"a","privateKey":"b"}`: "",
		`{"certificate":"a"}`:                  "credential: It has `certificate`, and it needs `secret`, or `certificate` and `private_key`, or",
		`{"token":"` + secret + `","header":"X-Key","email":"a@b.cd"}`: "credential: It has `email`, `header` and `token`, and it needs `secret`, or",
		`{}`: "credential: It is empty. It needs `secret`, or",
	} {
		values := row{"credential": from(t, "knowledge-connections", "credential", is)}
		got := checked("knowledge-connections", values)
		if want == "" && got != "" || !strings.HasPrefix(got, want) || strings.Contains(got, secret) {
			t.Errorf("%s: %q", is, got)
		}
		var diags diag.Diagnostics
		checkFields(kinds.Of("knowledge-connections").Fields, values, path.Empty(), false, &diags)
		for _, d := range diags {
			if _, shows := d.(diag.DiagnosticWithPath); shows {
				t.Errorf("%s: the tool prints the line of a secret for %q", is, d.Detail())
			}
		}
	}
	// a field that is known later may be nothing
	field := kinds.Of("knowledge-connections").Field("credential")
	parts := map[string]tftypes.Value{}
	for name, of := range shape.Type(&field.Shape).(tftypes.Object).AttributeTypes {
		parts[name] = tftypes.NewValue(of, nil)
	}
	parts["certificate"] = tftypes.NewValue(tftypes.String, tftypes.UnknownValue)
	if got := checked("knowledge-connections", row{"credential": tftypes.NewValue(shape.Type(&field.Shape), parts)}); got != "" {
		t.Error(got)
	}
}

// Every pattern of the platform is one that Go knows too, or this test says which are left to the platform.
func TestPatterns(t *testing.T) {
	unknown := []string{}
	var walk func(kind string, s *kinds.Shape)
	walk = func(kind string, s *kinds.Shape) {
		if s.Pattern != "" && !slices.Contains([]string{"id", "time", "day"}, s.Pattern) && pattern(s.Pattern) == nil {
			unknown = append(unknown, kind+" "+s.Pattern)
		}
		if s.Of != nil {
			walk(kind, s.Of)
		}
		for _, f := range s.Fields {
			walk(kind, &f.Shape)
		}
	}
	for _, k := range kinds.All() {
		walk(k.Kind, &kinds.Shape{Type: "object", Fields: k.Fields})
	}
	if len(unknown) > 0 {
		t.Errorf("Go does not know %v", unknown)
	}
}

func TestPlaceOf(t *testing.T) {
	policy := kinds.Of("approval-templates").Fields
	for at, want := range map[string]string{
		"body.value.name":                            "name",
		"body.value.policy.steps[0].approvers[2]":    "policy.steps[0].approvers[2]",
		"body.value.policy.steps.0.approvers.2":      "policy.steps[0].approvers[2]",
		"body.value.policy.phases.bugfix.approvers":  "policy.phases.bugfix.approvers",
		"body.value.policy.somethingThatNobodyKnows": "policy",
		"body.value.somethingThatNobodyKnows":        "",
		"headers.if-match":                           "",
		"":                                           "",
	} {
		got, ok := placeOf(policy, at)
		if got.String() != want || ok != (want != "") {
			t.Errorf("%q became %q %v", at, got, ok)
		}
	}
	if got, _ := placeOf(kinds.Of("groups").Fields, "body.value.people[3]"); got.String() != "people" {
		t.Errorf("a set has no third: %s", got)
	}
}

// What the platform says stands at its line, with the number under which it knows the request, and the line of a secret is not printed.
func TestRefusal(t *testing.T) {
	r := &api.Refusal{Status: 422, Code: "validation_failed", Message: "The request did not pass validation.", RequestID: "r-1", Fields: []api.FieldProblem{{Path: "body.value.kind", Message: "is not right"}, {Path: "body.value.value", Message: "is too short"}, {Path: "headers.x", Message: "is missing"}}}
	var diags diag.Diagnostics
	refusal(&diags, kinds.Of("secrets"), r, "It was not made")
	if len(diags) != 3 {
		t.Fatal(diags)
	}
	at, ok := diags[0].(diag.DiagnosticWithPath)
	if !ok || at.Path().String() != "kind" || !strings.Contains(at.Detail(), "is not right") || !strings.Contains(at.Detail(), "r-1") {
		t.Error(diags[0])
	}
	if _, ok := diags[1].(diag.DiagnosticWithPath); ok || !strings.HasPrefix(diags[1].Detail(), "value: is too short") {
		t.Error(diags[1])
	}
	if !strings.Contains(diags[2].Detail(), "headers.x: is missing") {
		t.Error(diags[2])
	}
	// of a value that is whatever somebody writes, the words say the place inside it
	diags = nil
	refusal(&diags, kinds.Of("company-map-entries"), &api.Refusal{Status: 400, Code: "validation_failed", Fields: []api.FieldProblem{{Path: "body.value.content.valid.until", Message: "is missing"}}}, "It was not made")
	if at, ok := diags[0].(diag.DiagnosticWithPath); !ok || at.Path().String() != "content" || at.Detail() != "content.valid.until: is missing" {
		t.Error(diags[0])
	}
	diags = nil
	refusal(&diags, kinds.Of("network"), &api.Refusal{Status: 403, Code: "insufficient_scope", Message: "No."}, "It was not changed")
	if is := kinds.Of("network").IsProtected; is != strings.Contains(diags[0].Detail(), kinds.ProtectedScope) {
		t.Error(diags)
	}
}

func TestSecretsOfAnUpdate(t *testing.T) {
	s := &setting{kind: kinds.Of("secrets")}
	n := func(is int64) tftypes.Value { return tftypes.NewValue(tftypes.Number, big.NewFloat(float64(is))) }
	for name, c := range map[string]struct {
		config, was row
		isNew       bool
		want        any
	}{
		"made":                    {row{"value": text("a")}, nil, true, "a"},
		"made unseen":             {row{"value_wo": text("a")}, nil, true, "a"},
		"the same":                {row{"value": text("a")}, row{"value": text("a")}, false, nil},
		"another one":             {row{"value": text("b")}, row{"value": text("a")}, false, "b"},
		"unseen, nothing changed": {row{"value_wo": text("b"), "value_wo_version": n(1)}, row{"value_wo_version": n(1)}, false, nil},
		"unseen, another version": {row{"value_wo": text("b"), "value_wo_version": n(2)}, row{"value_wo_version": n(1)}, false, "b"},
		"unseen, without version": {row{"value_wo": text("b")}, row{}, false, nil},
		"unseen, changed by hand": {row{"value_wo": text("b"), "value_wo_version": n(1)}, row{"value_wo_version": tftypes.NewValue(tftypes.Number, nil)}, false, "b"},
		"nothing about it":        {row{}, row{"value": text("a")}, false, nil},
	} {
		got, err := s.secrets(c.config, c.was, c.isNew)
		if err != nil || got["value"] != c.want {
			t.Errorf("%s: %v %v", name, got, err)
		}
	}
}
