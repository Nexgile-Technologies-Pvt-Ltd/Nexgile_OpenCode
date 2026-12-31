package shape

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/hashicorp/terraform-plugin-go/tftypes"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
)

// Each rule of how a file becomes JSON and back, by itself, with fields that are made up.

func said(text string) tftypes.Value { return tftypes.NewValue(tftypes.String, text) }

func asJSON(t *testing.T, is any, err error) string {
	t.Helper()
	if err != nil {
		return "error: " + err.Error()
	}
	text, err := json.Marshal(is)
	if err != nil {
		t.Fatal(err)
	}
	return string(text)
}

func TestWhatIsEmptyIsSentAsNothing(t *testing.T) {
	text := kinds.Shape{Type: "string"}
	nothing := tftypes.NewValue(tftypes.String, nil)
	unknown := tftypes.NewValue(tftypes.String, tftypes.UnknownValue)
	way := &kinds.Field{Shape: text, Name: "way", As: "way"}
	may := func(f kinds.Field) []*kinds.Field {
		f.Shape, f.Name, f.As = text, "note", "note"
		return []*kinds.Field{way, &f}
	}
	byDay := &kinds.When{By: "way", In: []string{"day"}}
	for _, c := range []struct {
		what   string
		fields []*kinds.Field
		values map[string]tftypes.Value
		want   string
	}{
		{"the platform has a word for nothing", may(kinds.Field{Nullable: true}), map[string]tftypes.Value{"note": nothing}, `{"note":null}`},
		{"it has none", may(kinds.Field{}), map[string]tftypes.Value{"note": nothing}, `{}`},
		{"the file does not know the field", may(kinds.Field{Nullable: true}), map[string]tftypes.Value{}, `{}`},
		{"nobody knows yet", may(kinds.Field{Nullable: true}), map[string]tftypes.Value{"note": unknown}, `{}`},
		{"it belongs to what is chosen", may(kinds.Field{Nullable: true, When: byDay}), map[string]tftypes.Value{"way": said("day"), "note": nothing}, `{"note":null,"way":"day"}`},
		{"it belongs to something else", may(kinds.Field{Nullable: true, When: byDay}), map[string]tftypes.Value{"way": said("week"), "note": nothing}, `{"way":"week"}`},
		{"nothing is chosen", may(kinds.Field{Nullable: true, When: byDay}), map[string]tftypes.Value{"way": nothing, "note": nothing}, `{}`},
		{"a part of a value does not empty the whole", may(kinds.Field{Nullable: true, Part: "secretRef"}), map[string]tftypes.Value{"note": nothing}, `{}`},
	} {
		is, err := EncodeFields(c.fields, c.values)
		if got := asJSON(t, is, err); got != c.want {
			t.Errorf("%s: %s, and not %s", c.what, got, c.want)
		}
	}

	// inside an object only what has a default is said to be nothing: the object is written as a whole
	inside := func(f kinds.Field) string {
		of := kinds.Shape{Type: "object", Fields: may(f)}
		is, err := Encode(&of, tftypes.NewValue(Type(&of), map[string]tftypes.Value{"way": said("day"), "note": nothing}))
		return asJSON(t, is, err)
	}
	if got := inside(kinds.Field{Nullable: true}); got != `{"way":"day"}` {
		t.Errorf("inside, without a default: %s", got)
	}
	if got := inside(kinds.Field{Nullable: true, Default: json.RawMessage(`"x"`)}); got != `{"note":null,"way":"day"}` {
		t.Errorf("inside, with a default: %s", got)
	}

	// a value and its other form are one field for the platform: the empty one does not take away what the other says
	two := []*kinds.Field{{Shape: text, Name: "url", As: "url_secret_ref", Part: "secretRef"}, {Shape: text, Name: "url", As: "url", Nullable: true}}
	is, err := EncodeFields(two, map[string]tftypes.Value{"url_secret_ref": said("DOOR"), "url": nothing})
	if got := asJSON(t, is, err); got != `{"url":{"secretRef":"DOOR"}}` {
		t.Errorf("the other form: %s", got)
	}
}

func TestPartsOfAValue(t *testing.T) {
	text := kinds.Shape{Type: "string"}
	words := kinds.Shape{Type: "map", Of: &text}
	fields := []*kinds.Field{
		{Shape: text, Name: "url", As: "url"},
		{Shape: text, Name: "url", As: "url_secret_ref", Part: "secretRef"},
		{Shape: words, Name: "headers", As: "headers"},
		{Shape: words, Name: "headers", As: "headers_secret_ref", Part: "secretRef"},
	}
	for _, c := range []struct{ is, want string }{
		{`{"url":"https://a.test","headers":{"X-A":"1"}}`, `url="https://a.test" headers={"X-A":"1"}`},
		{`{"url":{"secretRef":"DOOR"},"headers":{"X-A":{"secretRef":"A"},"X-B":{"secretRef":"B"}}}`, `url_secret_ref="DOOR" headers={} headers_secret_ref={"X-A":"A","X-B":"B"}`},
		{`{"url":"https://a.test","headers":{"X-A":"1","X-B":{"secretRef":"B"}}}`, `url="https://a.test" headers={"X-A":"1"} headers_secret_ref={"X-B":"B"}`},
		{`{"url":{"other":"x"},"headers":{"X-B":{"other":"B"}}}`, `headers={}`},
		{`{"url":{"secretRef":null}}`, ``},
		{`{"headers":"no map"}`, `error`},
	} {
		values, err := DecodeFields(fields, parsed(t, c.is).(map[string]any))
		if err != nil {
			if c.want != "error" {
				t.Errorf("%s: %v", c.is, err)
			}
			continue
		}
		got := []string{}
		for _, f := range fields {
			if v := values[f.As]; !v.IsNull() {
				is, err := Encode(&f.Shape, v)
				got = append(got, f.As+"="+asJSON(t, is, err))
			}
		}
		if strings.Join(got, " ") != c.want {
			t.Errorf("%s: %s, and not %s", c.is, strings.Join(got, " "), c.want)
		}
		if strings.Contains(c.is, "other") || strings.Contains(c.is, "null") {
			continue
		}
		// and back: the parts are one value again
		back, err := EncodeFields(fields, values)
		var a, b any
		_ = json.Unmarshal([]byte(asJSON(t, back, err)), &a)
		_ = json.Unmarshal([]byte(c.is), &b)
		x, _ := json.Marshal(a)
		y, _ := json.Marshal(b)
		if string(x) != string(y) {
			t.Errorf("%s comes back as %s", y, x)
		}
	}

	// only the other form of a map is given
	refs := tftypes.NewValue(tftypes.Map{ElementType: tftypes.String}, map[string]tftypes.Value{"X-A": said("A")})
	only, err := EncodeFields(fields, map[string]tftypes.Value{"headers": Null(&words), "headers_secret_ref": refs})
	if got := asJSON(t, only, err); got != `{"headers":{"X-A":{"secretRef":"A"}}}` {
		t.Errorf("only the other form: %s", got)
	}

	// objects in a map that has no parts stay what they are
	whole := &kinds.Field{Shape: kinds.Shape{Type: "map", Of: &kinds.Shape{Type: "object", Fields: []*kinds.Field{{Shape: text, Name: "a", As: "a"}}}}, Name: "m", As: "m"}
	v, err := DecodeField(whole, parsed(t, `{"m":{"x":{"a":"1"}}}`).(map[string]any))
	if err != nil {
		t.Fatal(err)
	}
	is, err := Encode(&whole.Shape, v)
	if got := asJSON(t, is, err); got != `{"x":{"a":"1"}}` {
		t.Errorf("objects in a map: %s", got)
	}
}

func TestWhatHasItsDefaultIsLeftOut(t *testing.T) {
	fields := []*kinds.Field{
		{Shape: kinds.Shape{Type: "int"}, Name: "days", As: "days", Default: json.RawMessage(`30`)},
		{Shape: kinds.Shape{Type: "string", Pattern: "time"}, Name: "at", As: "at"},
	}
	read := func(text string) string {
		values, err := DecodeFields(fields, parsed(t, text).(map[string]any))
		if err != nil {
			return "error"
		}
		is, err := EncodeFields(fields, values)
		return asJSON(t, is, err)
	}
	for is, want := range map[string]string{
		`{"days":30}`:                       `{}`,
		`{"days":31}`:                       `{"days":31}`,
		`{"days":null}`:                     `{}`,
		`{"at":"2027-06-30T00:00:00.000Z"}`: `{"at":"2027-06-30T00:00:00Z"}`,
		`{"at":"2027-06-30T00:00:00.250Z"}`: `{"at":"2027-06-30T00:00:00.25Z"}`,
		`{"at":"some day"}`:                 `{"at":"some day"}`,
		`{"days":"thirty"}`:                 `error`,
		`{"at":7}`:                          `error`,
	} {
		if got := read(is); got != want {
			t.Errorf("%s: %s, and not %s", is, got, want)
		}
	}
}

func TestAnotherKindOfAnswerIsAnError(t *testing.T) {
	text := &kinds.Shape{Type: "string"}
	for _, c := range []struct {
		s    kinds.Shape
		is   string
		want string
	}{
		{kinds.Shape{Type: "string"}, `7`, "a number where this version of the provider knows a string"},
		{kinds.Shape{Type: "bool"}, `"yes"`, "a text where this version of the provider knows a bool"},
		{kinds.Shape{Type: "int"}, `true`, "yes or no where this version of the provider knows a int"},
		{kinds.Shape{Type: "list", Of: text}, `{"a":1}`, "an object where this version of the provider knows a list"},
		{kinds.Shape{Type: "set", Of: text}, `"a"`, "a text where this version of the provider knows a set"},
		{kinds.Shape{Type: "map", Of: text}, `["a"]`, "a list where this version of the provider knows a map"},
		{kinds.Shape{Type: "object"}, `["a"]`, "a list where this version of the provider knows a object"},
		{kinds.Shape{Type: "list", Of: text}, `["a",7]`, "[1]: the platform says a number"},
		{kinds.Shape{Type: "map", Of: text}, `{"a":7}`, `["a"]: the platform says a number`},
	} {
		if _, err := Decode(&c.s, parsed(t, c.is)); err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s as %s: %v", c.is, c.s.Type, err)
		}
	}
}

func TestNullInsideAValue(t *testing.T) {
	texts := tftypes.List{ElementType: tftypes.String}
	if _, err := Encode(&kinds.Shape{Type: "list", Of: &kinds.Shape{Type: "string"}}, tftypes.NewValue(texts, []tftypes.Value{said("a"), tftypes.NewValue(tftypes.String, nil)})); err == nil || err.Error() != "entry 1 is null" {
		t.Errorf("null in a list: %v", err)
	}
	named := tftypes.Map{ElementType: tftypes.String}
	is, err := Encode(&kinds.Shape{Type: "map", Of: &kinds.Shape{Type: "string"}}, tftypes.NewValue(named, map[string]tftypes.Value{"a": said("1"), "b": tftypes.NewValue(tftypes.String, nil)}))
	if got := asJSON(t, is, err); got != `{"a":"1"}` {
		t.Errorf("null in a map: %s", got)
	}
	// where anything may stand, null in a list stays null, and in an object it is left out
	mixed := tftypes.Tuple{ElementTypes: []tftypes.Type{tftypes.String, tftypes.String, tftypes.Object{AttributeTypes: map[string]tftypes.Type{"a": tftypes.Bool, "b": tftypes.Number}}}}
	is, err = Encode(&kinds.Shape{Type: "any"}, tftypes.NewValue(mixed, []tftypes.Value{said("x"), tftypes.NewValue(tftypes.String, nil), tftypes.NewValue(mixed.ElementTypes[2], map[string]tftypes.Value{"a": tftypes.NewValue(tftypes.Bool, true), "b": tftypes.NewValue(tftypes.Number, nil)})}))
	if got := asJSON(t, is, err); got != `["x",null,{"a":true}]` {
		t.Errorf("null where anything may stand: %s", got)
	}
}

func TestNobodyKnowsYetIsNotTheSame(t *testing.T) {
	s := &kinds.Shape{Type: "string"}
	unknown := tftypes.NewValue(tftypes.String, tftypes.UnknownValue)
	for _, pair := range [][2]tftypes.Value{{unknown, said("a")}, {said("a"), unknown}, {unknown, unknown}, {said(""), unknown}} {
		if Same(s, pair[0], pair[1]) {
			t.Errorf("%v is the same as %v", pair[0], pair[1])
		}
	}
}

func TestSnakeOfLettersAndSigns(t *testing.T) {
	for is, want := range map[string]string{"h264Size2": "h264_size2", "cloud-sign-ins": "cloud_sign_ins", "A": "a", "plain_1": "plain_1", "é": "é"} {
		if got := Snake(is); got != want {
			t.Errorf("%s: %s", is, got)
		}
	}
}
