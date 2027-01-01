package shape

import (
	"encoding/json"
	"math/big"
	"reflect"
	"strings"
	"testing"

	"github.com/hashicorp/terraform-plugin-go/tftypes"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
)

func parsed(t *testing.T, text string) any {
	t.Helper()
	var is any
	read := json.NewDecoder(strings.NewReader(text))
	read.UseNumber()
	if err := read.Decode(&is); err != nil {
		t.Fatal(text, err)
	}
	return is
}

func field(t *testing.T, kind, as string) *kinds.Field {
	t.Helper()
	f := kinds.Of(kind).Field(as)
	if f == nil {
		t.Fatalf("%s has no %s", kind, as)
	}
	return f
}

// What the platform says comes back as it was, for a value of every sort.
func TestThereAndBack(t *testing.T) {
	for _, c := range []struct{ kind, as, value string }{
		{"budgets", "amount_usd", `0.1`}, {"budgets", "amount_usd", `12345678901234567890`}, {"budgets", "amount_usd", `null`}, {"budgets", "warn_percent", `80`},
		{"groups", "people", `["b","a"]`}, {"groups", "people", `[]`}, {"groups", "description", `""`}, {"groups", "name", `"${x} \"%{y}\" \\ ä 🙂\n"`},
		{"rule-sets", "rules", `{"mode":"ask"}`},
		// the file of an entry says with null that there is no end
		{"company-map-entries", "content", `{"also":["a"],"deep":{"b":null},"valid":{"from":"2026-01-01","until":null}}`},
		{"data-connections", "settings", `{"host":"db.example.com","port":5432,"tls":true,"list":["a",1],"deep":{"a_B-c":null}}`},
	} {
		f := field(t, c.kind, c.as)
		is := parsed(t, c.value)
		v, err := DecodeField(f, map[string]any{f.Name: is})
		if err != nil {
			t.Fatal(c, err)
		}
		if !v.Type().Is(Type(&f.Shape)) && f.Type != "any" {
			t.Errorf("%v has the type %s", c, v.Type())
		}
		if v.IsNull() {
			if is != nil {
				t.Errorf("%v became nothing", c)
			}
			continue
		}
		back, err := Encode(&f.Shape, v)
		if err != nil {
			t.Fatal(c, err)
		}
		a, _ := json.Marshal(back)
		b, _ := json.Marshal(is)
		if c.as == "settings" {
			// what is null in a free value is left out
			b = []byte(strings.Replace(string(b), `"a_B-c":null`, "", 1))
		}
		if string(a) != string(b) {
			t.Errorf("%v: %s became %s", c, b, a)
		}
	}
}

func TestSame(t *testing.T) {
	people := field(t, "groups", "people")
	texts := func(items ...string) tftypes.Value {
		out := []tftypes.Value{}
		for _, i := range items {
			out = append(out, tftypes.NewValue(tftypes.String, i))
		}
		return tftypes.NewValue(Type(&people.Shape), out)
	}
	list := &kinds.Shape{Type: "list", Of: &kinds.Shape{Type: "string"}}
	asList := func(items ...string) tftypes.Value {
		out := []tftypes.Value{}
		for _, i := range items {
			out = append(out, tftypes.NewValue(tftypes.String, i))
		}
		return tftypes.NewValue(Type(list), out)
	}
	if !Same(&people.Shape, texts("a", "b"), texts("b", "a", "a")) || Same(&people.Shape, texts("a"), texts("a", "b")) {
		t.Error("a set has no order")
	}
	if Same(list, asList("a", "b"), asList("b", "a")) {
		t.Error("a list has one")
	}
	money := &field(t, "budgets", "amount_usd").Shape
	number := func(text string) tftypes.Value {
		n, _, _ := big.ParseFloat(text, 10, 512, big.ToNearestEven)
		return tftypes.NewValue(tftypes.Number, n)
	}
	if !Same(money, number("0.10"), number("0.1")) || !Same(money, number("50"), number("50.0")) || Same(money, number("0.1"), number("0.11")) {
		t.Error("a number is the same however it is written")
	}
	if !Same(money, Null(money), Null(money)) || Same(money, Null(money), number("0")) || Same(money, tftypes.NewValue(tftypes.Number, tftypes.UnknownValue), number("0")) {
		t.Error("nothing is the same as nothing, and what is not known as nothing")
	}
	// `yamldecode` makes a moment of a day without quotes
	file := &field(t, "company-map-entries", "content").Shape
	valid := func(from, until any) tftypes.Value {
		day := tftypes.Object{AttributeTypes: map[string]tftypes.Type{"from": tftypes.String, "until": tftypes.String}}
		return tftypes.NewValue(tftypes.Object{AttributeTypes: map[string]tftypes.Type{"valid": day}}, map[string]tftypes.Value{"valid": tftypes.NewValue(day, map[string]tftypes.Value{"from": tftypes.NewValue(tftypes.String, from), "until": tftypes.NewValue(tftypes.String, until)})})
	}
	if !Same(file, valid("2026-01-01", nil), valid("2026-01-01T00:00:00Z", nil)) || Same(file, valid("2026-01-01", nil), valid("2026-01-01T00:00:01Z", nil)) || Same(file, valid("2026-01-01", nil), valid("2026-01-01", "2026-01-01")) {
		t.Error("a day is the moment at which it begins, and no other one")
	}
	// é in one letter, and as e with an accent behind it: the tools write all text in the first way
	name := &kinds.Shape{Type: "string"}
	if !Same(name, tftypes.NewValue(tftypes.String, "Caf\u00e9"), tftypes.NewValue(tftypes.String, "Cafe\u0301")) {
		t.Error("the same letters are the same text")
	}
}

func TestSnake(t *testing.T) {
	for is, want := range map[string]string{"amountUsd": "amount_usd", "id": "id", "allowedHosts": "allowed_hosts", "isOn": "is_on", "htmlUrl": "html_url", "a": "a"} {
		if got := Snake(is); got != want {
			t.Errorf("%s became %s", is, got)
		}
	}
}

// Text, or an object with a reference to a secret, are two arguments of a file.
func TestTwoArgumentsForOneField(t *testing.T) {
	found := false
	for _, k := range kinds.All() {
		for _, f := range k.Fields {
			walk(&f.Shape, func(fields []*kinds.Field) {
				for _, part := range fields {
					if part.Part == "" || part.Type != "string" {
						continue
					}
					found = true
					values := map[string]tftypes.Value{part.As: tftypes.NewValue(tftypes.String, "x")}
					is, err := EncodeFields(fields, values)
					if err != nil || !reflect.DeepEqual(is[part.Name], map[string]any{part.Part: "x"}) {
						t.Errorf("%s %s: %v %v", k.Kind, part.As, is, err)
					}
					back, err := DecodeField(part, is)
					if err != nil || !back.Equal(values[part.As]) {
						t.Errorf("%s %s: %v %v", k.Kind, part.As, back, err)
					}
				}
			})
		}
	}
	if !found {
		t.Error("no kind has such a field, and this test shows nothing")
	}
}

func walk(s *kinds.Shape, do func([]*kinds.Field)) {
	if s.Of != nil {
		walk(s.Of, do)
	}
	if len(s.Fields) > 0 {
		do(s.Fields)
		for _, f := range s.Fields {
			walk(&f.Shape, do)
		}
	}
}

func TestWhatTheProviderDoesNotUnderstand(t *testing.T) {
	f := field(t, "budgets", "warn_percent")
	if _, err := DecodeField(f, map[string]any{f.Name: "eighty"}); err == nil || !strings.Contains(err.Error(), "warn_percent") {
		t.Error(err)
	}
	people := field(t, "groups", "people")
	if _, err := Encode(&people.Shape, tftypes.NewValue(Type(&people.Shape), []tftypes.Value{tftypes.NewValue(tftypes.String, nil)})); err == nil {
		t.Error("an entry that is null was taken")
	}
}
