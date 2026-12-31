package provider

import (
	"context"
	"encoding/json"
	"slices"
	"strings"

	"github.com/hashicorp/terraform-plugin-framework/diag"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/api"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/shape"
)

// memory is what the state holds beside what people read in it. It has nothing of a secret.
type memory struct {
	// Etag of the setting as it was read or written last.
	Etag string `json:"etag"`
	// Echo: what the platform made of a field that a file writes in another way, such as another order or a name in small letters. As long as it still says the
	// same, the file is right as it is.
	Echo map[string]string `json:"echo,omitempty"`
	// Before: what a setting was that the platform had from the start, to put it back.
	Before map[string]any `json:"before,omitempty"`
	// Mine: the fields that a file has set.
	Mine []string `json:"mine,omitempty"`
	// Fields that the platform had at that time: another version of it may have more, and then another etag without a change.
	Fields string `json:"fields,omitempty"`
}

const memoryKey = "nexgile"

type getsKey interface {
	GetKey(context.Context, string) ([]byte, diag.Diagnostics)
}
type setsKey interface {
	SetKey(context.Context, string, []byte) diag.Diagnostics
}

// remembered is nil for what was just imported.
func remembered(ctx context.Context, from getsKey, diags *diag.Diagnostics) *memory {
	text, d := from.GetKey(ctx, memoryKey)
	diags.Append(d...)
	if len(text) == 0 {
		return nil
	}
	m := &memory{}
	read := json.NewDecoder(strings.NewReader(string(text)))
	read.UseNumber()
	if err := read.Decode(m); err != nil {
		return nil
	}
	return m
}

func (m *memory) keep(ctx context.Context, in setsKey, diags *diag.Diagnostics) {
	text, err := json.Marshal(m)
	if err != nil {
		diags.AddError("The state could not be written", err.Error())
		return
	}
	diags.Append(in.SetKey(ctx, memoryKey, text)...)
}

func fieldsOf(item *api.Item) string {
	names := make([]string, 0, len(item.Value))
	for name := range item.Value {
		names = append(names, name)
	}
	slices.Sort(names)
	return strings.Join(names, " ")
}

func (m *memory) saw(item *api.Item) {
	m.Etag, m.Fields = item.Etag, fieldsOf(item)
}

func (m *memory) isMine(names ...string) {
	for _, n := range names {
		if !slices.Contains(m.Mine, n) {
			m.Mine = append(m.Mine, n)
		}
	}
	slices.Sort(m.Mine)
}

// says whether the platform still says of a field what it made of the file.
func (m *memory) stands(f *kinds.Field, item *api.Item) bool {
	is, found := m.Echo[f.Name]
	return found && is == echoOf(f, item)
}

func echoOf(f *kinds.Field, item *api.Item) string { return shape.Raw(&f.Shape, item.Value[f.Name]) }
