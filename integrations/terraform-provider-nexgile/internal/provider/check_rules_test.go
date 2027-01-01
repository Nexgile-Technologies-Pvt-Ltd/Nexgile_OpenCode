package provider

import (
	"fmt"
	"math/big"
	"sort"
	"strings"
	"testing"

	"github.com/hashicorp/terraform-plugin-framework/diag"
	"github.com/hashicorp/terraform-plugin-framework/path"
	"github.com/hashicorp/terraform-plugin-go/tftypes"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/shape"
)

// Each check of a file by itself, with fields that are made up.

func aText(is any) tftypes.Value { return tftypes.NewValue(tftypes.String, is) }

// aNumber as the tools read it: with far more digits than a number of JSON has.
func aNumber(t *testing.T, is string) tftypes.Value {
	t.Helper()
	n, _, err := big.ParseFloat(is, 10, 512, big.ToNearestEven)
	if err != nil {
		t.Fatal(err)
	}
	return tftypes.NewValue(tftypes.Number, n)
}

func complaints(diags diag.Diagnostics) string {
	out := []string{}
	for _, d := range diags {
		at := ""
		if with, ok := d.(diag.DiagnosticWithPath); ok {
			at = with.Path().String() + ": "
		}
		out = append(out, at+d.Detail())
	}
	sort.Strings(out)
	return strings.Join(out, "\n")
}

func complaintsAbout(s kinds.Shape, v tftypes.Value, isSecret bool) string {
	var diags diag.Diagnostics
	checkValue(&s, v, path.Root("x"), isSecret, &diags)
	return complaints(diags)
}

func TestLimitsOfNumbers(t *testing.T) {
	limit := func(n float64) *float64 { return &n }
	for _, c := range []struct {
		s        kinds.Shape
		is, want string
	}{
		{kinds.Shape{Type: "int"}, "80", ""},
		{kinds.Shape{Type: "int"}, "-80", ""},
		{kinds.Shape{Type: "int"}, "80.5", "x: It is a whole number."},
		{kinds.Shape{Type: "number"}, "80.5", ""},
		{kinds.Shape{Type: "number", Min: limit(0.1)}, "0.1", ""},
		{kinds.Shape{Type: "number", Min: limit(0.1)}, "0.09", "x: It is at least 0.1."},
		{kinds.Shape{Type: "number", Max: limit(0.3)}, "0.3", ""},
		{kinds.Shape{Type: "number", Max: limit(0.3)}, "0.31", "x: It is at most 0.3."},
		{kinds.Shape{Type: "number", Min: limit(1), Max: limit(10)}, "5", ""},
		{kinds.Shape{Type: "number", Max: limit(10)}, "-5000", ""},
		{kinds.Shape{Type: "number", Min: limit(1)}, "5000", ""},
	} {
		if got := complaintsAbout(c.s, aNumber(t, c.is), false); got != c.want {
			t.Errorf("%s: %q, and not %q", c.is, got, c.want)
		}
	}
}

func TestLimitsOfListsAndMaps(t *testing.T) {
	text := &kinds.Shape{Type: "string", MinLength: 1}
	list := func(items ...tftypes.Value) tftypes.Value {
		return tftypes.NewValue(tftypes.List{ElementType: tftypes.String}, items)
	}
	set := func(items ...tftypes.Value) tftypes.Value {
		return tftypes.NewValue(tftypes.Set{ElementType: tftypes.String}, items)
	}
	a, b, c, empty, null, unknown := aText("a"), aText("b"), aText("c"), aText(""), aText(nil), aText(tftypes.UnknownValue)
	named := func(items map[string]tftypes.Value) tftypes.Value {
		return tftypes.NewValue(tftypes.Map{ElementType: tftypes.String}, items)
	}
	for i, c := range []struct {
		s    kinds.Shape
		is   tftypes.Value
		want string
	}{
		{kinds.Shape{Type: "list", Of: text}, list(a, b, c), ""},
		{kinds.Shape{Type: "list", Of: text}, list(), ""},
		{kinds.Shape{Type: "list", Of: text, MinItems: 2}, list(a), "x: It has at least 2."},
		{kinds.Shape{Type: "list", Of: text, MinItems: 2}, list(a, b), ""},
		{kinds.Shape{Type: "list", Of: text, MaxItems: 2}, list(a, b), ""},
		{kinds.Shape{Type: "list", Of: text, MaxItems: 2}, list(a, b, c), "x: It has at most 2, and not 3."},
		{kinds.Shape{Type: "list", Of: text}, list(a, empty), "x[1]: It must not be empty."},
		{kinds.Shape{Type: "list", Of: text}, list(a, unknown), ""},
		{kinds.Shape{Type: "list", Of: text}, list(null, a), "x[0]: One of the entries is null. `compact([…])` leaves those out."},
		{kinds.Shape{Type: "set", Of: text}, set(a, empty), "x: It must not be empty."},
		{kinds.Shape{Type: "set", Of: text}, set(null), "x: One of the entries is null. `compact([…])` leaves those out."},
		{kinds.Shape{Type: "map", Of: text}, named(map[string]tftypes.Value{"one": a, "two": empty}), `x["two"]: It must not be empty.`},
		{kinds.Shape{Type: "map", Of: text}, named(map[string]tftypes.Value{"one": null, "two": unknown}), ""},
	} {
		if got := complaintsAbout(c.s, c.is, false); got != c.want {
			t.Errorf("%d: %q, and not %q", i, got, c.want)
		}
	}
}

// What a secret is stands in no complaint, whichever rule it breaks, and neither does the line where it is written.
func TestASecretIsInNoComplaint(t *testing.T) {
	const secret = "hunter-2-of-nobody" // gitleaks:allow: a test value, not a secret (OPS-05)
	for _, s := range []kinds.Shape{
		{Type: "string", Enum: []string{"a", "b"}}, {Type: "string", MinLength: 90}, {Type: "string", MaxLength: 3}, {Type: "string", Pattern: "id"},
		{Type: "string", Pattern: "time"}, {Type: "string", Pattern: "day"}, {Type: "string", Pattern: "^[0-9]+$"},
	} {
		var diags diag.Diagnostics
		checkValue(&s, aText(secret), path.Root("x"), true, &diags)
		if len(diags) != 1 {
			t.Fatalf("%+v: %d complaints", s, len(diags))
		}
		if _, hasLine := diags[0].(diag.DiagnosticWithPath); hasLine || strings.Contains(diags[0].Summary()+diags[0].Detail(), secret) || !strings.HasPrefix(diags[0].Detail(), "x: ") {
			t.Errorf("%+v: %s", s, diags[0].Detail())
		}
		if got := complaintsAbout(s, aText(secret), false); !strings.HasPrefix(got, "x: ") {
			t.Errorf("not a secret: %q", got)
		}
	}
	// inside an object, a list and a map as well
	is := kinds.Shape{Type: "string", MaxLength: 3}
	for _, c := range []struct {
		s kinds.Shape
		v tftypes.Value
	}{
		{kinds.Shape{Type: "list", Of: &is}, tftypes.NewValue(tftypes.List{ElementType: tftypes.String}, []tftypes.Value{aText(secret)})},
		{kinds.Shape{Type: "map", Of: &is}, tftypes.NewValue(tftypes.Map{ElementType: tftypes.String}, map[string]tftypes.Value{"a": aText(secret)})},
		{kinds.Shape{Type: "object", Fields: []*kinds.Field{{Shape: is, Name: "a", As: "a"}}}, tftypes.NewValue(tftypes.Object{AttributeTypes: map[string]tftypes.Type{"a": tftypes.String}}, map[string]tftypes.Value{"a": aText(secret)})},
	} {
		var diags diag.Diagnostics
		checkValue(&c.s, c.v, path.Root("x"), true, &diags)
		if len(diags) != 1 || strings.Contains(fmt.Sprint(diags), secret) {
			t.Errorf("%s: %v", c.s.Type, diags)
		} else if _, hasLine := diags[0].(diag.DiagnosticWithPath); hasLine {
			t.Errorf("%s: the tools print the line of it", c.s.Type)
		}
	}
}

func TestAPatternThatGoDoesNotKnowIsLeftToThePlatform(t *testing.T) {
	if got := complaintsAbout(kinds.Shape{Type: "string", Pattern: "^(?!a)b$"}, aText("c"), false); got != "" {
		t.Errorf("%q", got)
	}
}

func TestFieldsThatBelongToAChoice(t *testing.T) {
	fields := []*kinds.Field{
		{Shape: kinds.Shape{Type: "string"}, Name: "way", As: "way"},
		{Shape: kinds.Shape{Type: "string"}, Name: "day", As: "day", Words: "The day.", When: &kinds.When{By: "way", In: []string{"weekly", "monthly"}, Needed: []string{"weekly"}}},
	}
	for i, c := range []struct {
		is   row
		want string
	}{
		{row{"way": aText("weekly"), "day": aText("Monday")}, ""},
		{row{"way": aText("weekly"), "day": aText(tftypes.UnknownValue)}, ""},
		{row{"way": aText("weekly"), "day": aText(nil)}, "With `way` = \"weekly\" it needs `day`: The day."},
		{row{"way": aText("weekly")}, "With `way` = \"weekly\" it needs `day`: The day."},
		{row{"way": aText("monthly"), "day": aText(nil)}, ""},
		{row{"way": aText("daily"), "day": aText("Monday")}, "day: `day` belongs to `way` = \"weekly\" or \"monthly\", and here it is \"daily\"."},
		{row{"way": aText("daily"), "day": aText(nil)}, ""},
		{row{"way": aText(nil), "day": aText("Monday")}, ""},
		{row{"way": aText(tftypes.UnknownValue), "day": aText("Monday")}, ""},
	} {
		var diags diag.Diagnostics
		checkFields(fields, c.is, path.Empty(), false, &diags)
		if got := strings.TrimPrefix(complaints(diags), ": "); got != c.want {
			t.Errorf("%d: %q, and not %q", i, got, c.want)
		}
	}
}

func TestWaysOfAMadeUpObject(t *testing.T) {
	text := kinds.Shape{Type: "string"}
	s := kinds.Shape{Type: "object", Fields: []*kinds.Field{{Shape: text, Name: "a", As: "a"}, {Shape: text, Name: "b", As: "b"}, {Shape: text, Name: "c", As: "c"}}}
	of := func(a, b, c any) tftypes.Value {
		return tftypes.NewValue(shape.Type(&s), map[string]tftypes.Value{"a": aText(a), "b": aText(b), "c": aText(c)})
	}
	one := []kinds.Way{{Needs: []string{"a"}, May: []string{"c"}}, {Needs: []string{"b"}}}
	for i, c := range []struct {
		ways []kinds.Way
		is   tftypes.Value
		want string
	}{
		{one, of("1", nil, nil), ""},
		{one, of("1", nil, "3"), ""},
		{one, of(nil, "2", nil), ""},
		{one, of(nil, "2", "3"), "x: It has `b` and `c`, and it needs `a`, or `b`."},
		{one, of(nil, nil, nil), "x: It is empty. It needs `a`, or `b`."},
		{one, of(nil, "2", tftypes.UnknownValue), ""},
		{[]kinds.Way{{May: []string{"a"}}}, of(nil, nil, nil), ""},
		{nil, of(nil, nil, nil), ""},
	} {
		s.Ways = c.ways
		if got := complaintsAbout(s, c.is, false); got != c.want {
			t.Errorf("%d: %q, and not %q", i, got, c.want)
		}
	}
}

func TestReadingARow(t *testing.T) {
	texts := func(items ...tftypes.Value) tftypes.Value {
		return tftypes.NewValue(tftypes.List{ElementType: tftypes.String}, items)
	}
	r := row{"yes": tftypes.NewValue(tftypes.Bool, true), "no": tftypes.NewValue(tftypes.Bool, false), "text": aText("a"), "null": aText(nil), "unknown": aText(tftypes.UnknownValue),
		"texts": texts(aText("a"), aText(nil), aText(tftypes.UnknownValue), aText("b"))}
	if !r.yes("yes") || r.yes("no") || r.yes("null") || r.yes("not there") || r.yes("text") {
		t.Error("yes")
	}
	if r.text("text") != "a" || r.text("null")+r.text("unknown")+r.text("not there")+r.text("yes") != "" {
		t.Error("text")
	}
	if got := strings.Join(r.texts("texts"), ","); got != "a,b" || len(r.texts("null"))+len(r.texts("not there"))+len(r.texts("text")) != 0 {
		t.Errorf("texts: %s", got)
	}
	if !r.has("text") || !r.has("unknown") || r.has("null") || r.has("not there") {
		t.Error("has")
	}
	if len(rowOf(aText(nil))) != 0 || len(rowOf(aText(tftypes.UnknownValue))) != 0 {
		t.Error("a row of nothing")
	}
}
