package provider

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/hashicorp/terraform-plugin-framework/diag"
	"github.com/hashicorp/terraform-plugin-framework/path"
	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema"
	"github.com/hashicorp/terraform-plugin-go/tftypes"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/api"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/shape"
)

// setting is the resource of every kind: what a kind has of its own comes from the list.
type setting struct {
	kind   *kinds.Kind
	client *api.Client
}

var (
	_ resource.ResourceWithConfigure      = &setting{}
	_ resource.ResourceWithModifyPlan     = &setting{}
	_ resource.ResourceWithValidateConfig = &setting{}
	_ resource.ResourceWithImportState    = &setting{}
)

func (s *setting) name() string { return "nexgile_" + s.kind.Name }

func (s *setting) Metadata(_ context.Context, _ resource.MetadataRequest, resp *resource.MetadataResponse) {
	resp.TypeName = s.name()
}

func (s *setting) Schema(_ context.Context, _ resource.SchemaRequest, resp *resource.SchemaResponse) {
	words := s.kind.Title + "."
	if s.kind.Why != "" {
		words += " " + strings.ToUpper(s.kind.Why[:1]) + s.kind.Why[1:] + "."
	}
	resp.Schema = schema.Schema{MarkdownDescription: words, Attributes: attributes(s.kind)}
}

func (s *setting) Configure(_ context.Context, req resource.ConfigureRequest, _ *resource.ConfigureResponse) {
	if c, ok := req.ProviderData.(*api.Client); ok {
		s.client = c
	}
}

func (s *setting) ValidateConfig(_ context.Context, req resource.ValidateConfigRequest, resp *resource.ValidateConfigResponse) {
	config := rowOf(req.Config.Raw)
	checkFields(s.kind.Fields, config, path.Empty(), false, &resp.Diagnostics)
	for _, f := range s.kind.Fields {
		if !f.Secret {
			continue
		}
		unseen := f.As + endUnseen
		if v := config[unseen]; config.has(unseen) && v.IsKnown() {
			checkValue(&f.Shape, v, path.Root(unseen), true, &resp.Diagnostics)
		}
		if config.has(f.As) && config.has(unseen) {
			resp.Diagnostics.AddAttributeError(path.Root(unseen), "One of the two", fmt.Sprintf("Give `%s` or `%s`, and not both.", f.As, unseen))
		}
	}
	if !s.kind.CanMake() && !s.kind.One && !config.has(attrID) && !config.has(s.kind.Key.As) {
		resp.Diagnostics.AddError("Which one?", fmt.Sprintf("%s needs `%s` or `id`.", s.name(), s.kind.Key.As))
	}
	for _, name := range config.texts(attrCleared) {
		at := path.Root(attrCleared)
		if !slices.Contains(clearable(s.kind), name) {
			resp.Diagnostics.AddAttributeError(at, "It cannot be empty", fmt.Sprintf("`%s` is none of the arguments that can be empty: %s.", name, quoted(clearable(s.kind))))
		} else if config.has(name) {
			resp.Diagnostics.AddAttributeError(at, "One of the two", fmt.Sprintf("`%s` has a value in the file, and is to be empty.", name))
		}
	}
}

func text(is string) tftypes.Value { return tftypes.NewValue(tftypes.String, is) }

var unknownText = tftypes.NewValue(tftypes.String, tftypes.UnknownValue)

// ModifyPlan says of every argument what it will be, so that a plan shows it and the same file is no change.
func (s *setting) ModifyPlan(ctx context.Context, req resource.ModifyPlanRequest, resp *resource.ModifyPlanResponse) {
	if req.Plan.Raw.IsNull() {
		return
	}
	config, plan := rowOf(req.Config.Raw), rowOf(req.Plan.Raw)
	isNew := req.State.Raw.IsNull()
	was := rowOf(req.State.Raw)
	other := func(name string) { resp.RequiresReplace = append(resp.RequiresReplace, path.Root(name)) }
	cleared := config.texts(attrCleared)

	for _, f := range s.kind.Fields {
		given, old := config[f.As], was[f.As]
		if f.WriteOnly {
			plan[f.As] = given
			if f.Fixed && !isNew && config.has(f.As) && !old.IsNull() && !shape.Same(&f.Shape, given, old) {
				other(f.As)
			}
			if isNew && f.Required && !config.has(f.As) && !config.has(f.As+endUnseen) {
				resp.Diagnostics.AddAttributeError(path.Root(f.As), "Something is missing", fmt.Sprintf("To make it, it needs `%s` or `%s`: %s", f.As, f.As+endUnseen, f.Words))
			}
			continue
		}
		switch {
		case config.has(f.As):
			plan[f.As] = given
			if f.Nulls && !isNew && shape.Same(&f.Shape, given, old) {
				// the file says it in another way than the platform, which is no change
				plan[f.As] = old
			}
		case slices.Contains(cleared, f.As):
			plan[f.As] = shape.Null(&f.Shape)
		case !s.kind.CanMake(), !f.HasDefault() && !f.Nullable && !f.Required:
			// it stays as it is, or the platform says what it is
			if isNew {
				plan[f.As] = tftypes.NewValue(shape.Type(&f.Shape), tftypes.UnknownValue)
			} else {
				plan[f.As] = old
			}
		default:
			plan[f.As] = shape.Default(f)
		}
		if f.Fixed && !isNew && !shape.Same(&f.Shape, plan[f.As], old) {
			other(f.As)
		}
	}

	switch {
	case s.kind.One:
		plan[attrID] = text(kinds.One)
	case isNew && !config.has(attrID):
		plan[attrID] = unknownText
	case isNew:
		plan[attrID] = config[attrID]
	default:
		plan[attrID] = was[attrID]
		if config.has(attrID) && !config[attrID].Equal(was[attrID]) {
			plan[attrID] = config[attrID]
			other(attrID)
		}
	}
	if as := keyOutside(s.kind); as != "" && !s.kind.CanMake() {
		switch {
		case config.has(as):
			plan[as] = config[as]
			if !isNew && (!config[as].IsKnown() || !strings.EqualFold(config.text(as), was.text(as))) {
				other(as)
			}
		case isNew:
			plan[as] = unknownText
		default:
			plan[as] = was[as]
		}
	}
	resp.Plan.Raw = tftypes.NewValue(req.Plan.Raw.Type(), map[string]tftypes.Value(plan))
	if isNew && s.client != nil {
		s.foresee(ctx, plan, &resp.Diagnostics)
	}
}

// foresee says in the plan what would go wrong with a new one in the run: that this part of the platform cannot be used, or that there is one by this name.
func (s *setting) foresee(ctx context.Context, plan row, diags *diag.Diagnostics) {
	off, err := s.client.IsOff(ctx, s.kind.Kind)
	if off {
		// no error: somebody may switch it on before the run
		diags.AddWarning("This part of the platform is off", fmt.Sprintf("%s: the organisation has it not switched on, and the platform refuses to change it until then.", s.name()))
		return
	}
	items := []*api.Item{}
	if err == nil {
		items, err = s.client.List(ctx, s.kind.Kind)
	}
	if err != nil {
		s.refused(diags, err, "It could not be read")
		return
	}
	if !s.kind.CanMake() || s.kind.Key == nil {
		return
	}
	name := plan.text(s.kind.Key.As)
	for _, item := range items {
		if name != "" && item.ManagedByCode == nil && strings.EqualFold(nameOf(s.kind, item), name) {
			diags.AddAttributeWarning(path.Root(s.kind.Key.As), "There is one by this name", fmt.Sprintf("%s: somebody made %s by hand. To keep that one in this file: terraform import %[1]s.<name> %[3]s. Otherwise the platform makes a second one, or refuses it.", s.name(), name, item.ID))
			return
		}
	}
}

// secrets gives what is written and never read back: what the file has, or what it has and no state may hold.
func (s *setting) secrets(config, was row, isNew bool) (map[string]any, error) {
	out := map[string]any{}
	for _, f := range s.kind.Fields {
		if !f.WriteOnly || (f.Fixed && !isNew) {
			continue
		}
		v := config[f.As]
		isOther := isNew || !shape.Same(&f.Shape, v, was[f.As])
		if !config.has(f.As) && f.Secret {
			v = config[f.As+endUnseen]
			version := f.As + endVersion
			isOther = isNew || (config.has(version) && !config[version].Equal(was[version]))
			if !config.has(f.As + endUnseen) {
				continue
			}
		}
		if v.IsNull() || !isOther {
			continue
		}
		is, err := shape.Encode(&f.Shape, v)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", f.As, err)
		}
		out[f.Name] = is
	}
	return out, nil
}

// settle fills a row with what the platform says now. What was asked for stays as the file has it: the platform took it, and `echo` has what it made of it.
func (s *setting) settle(plan row, item *api.Item, sent map[string]any, m *memory) error {
	if m.Echo == nil {
		m.Echo = map[string]string{}
	}
	for _, f := range s.kind.Fields {
		if f.WriteOnly {
			if f.Secret {
				plan[f.As+endUnseen] = shape.Null(&f.Shape)
			}
			continue
		}
		is, err := shape.DecodeField(f, item.Value)
		if err != nil {
			return err
		}
		planned, found := plan[f.As]
		if !found || !planned.IsFullyKnown() {
			plan[f.As] = is
			delete(m.Echo, f.Name)
			continue
		}
		if _, isSent := sent[f.Name]; isSent {
			delete(m.Echo, f.Name)
			if !shape.Same(&f.Shape, planned, is) {
				m.Echo[f.Name] = echoOf(f, item)
			}
		}
	}
	plan[attrID] = text(item.ID)
	if as := keyOutside(s.kind); as != "" && !s.kind.CanMake() {
		// a name in other letters is the same one
		if is := aboutText(item, s.kind.Key.OfAbout()); !strings.EqualFold(is, plan.text(as)) {
			plan[as] = text(is)
		}
	}
	m.saw(item)
	return nil
}

func aboutText(item *api.Item, name string) string {
	is, _ := item.About[name].(string)
	return is
}

func (s *setting) Create(ctx context.Context, req resource.CreateRequest, resp *resource.CreateResponse) {
	plan, config := rowOf(req.Plan.Raw), rowOf(req.Config.Raw)
	m := &memory{}
	var item *api.Item
	var sent map[string]any
	if s.kind.CanMake() {
		item, sent = s.make(ctx, plan, config, &resp.Diagnostics)
	} else {
		item, sent = s.takeOver(ctx, plan, config, m, &resp.Diagnostics)
	}
	if item == nil {
		// nothing of it is in the state, also when it was changed: the next run finds it as it is
		resp.State.RemoveResource(ctx)
		return
	}
	if err := s.settle(plan, item, sent, m); err != nil {
		resp.Diagnostics.AddError("The answer of the platform", err.Error())
	}
	resp.State.Raw = tftypes.NewValue(req.Plan.Raw.Type(), map[string]tftypes.Value(plan))
	m.keep(ctx, resp.Private, &resp.Diagnostics)
}

func (s *setting) make(ctx context.Context, plan, config row, diags *diag.Diagnostics) (*api.Item, map[string]any) {
	value, err := shape.EncodeFields(readable(s.kind.Fields), plan)
	if err == nil {
		var written map[string]any
		if written, err = s.secrets(config, nil, true); err == nil {
			for name, is := range written {
				value[name] = is
			}
		}
	}
	if err != nil {
		diags.AddError("The file", err.Error())
		return nil, nil
	}
	item, err := s.client.Create(ctx, s.kind.Kind, value)
	if id := api.Exists(err); id != "" {
		return s.already(ctx, id, value, plan, diags, err), value
	}
	if err != nil {
		s.refused(diags, err, "It was not made")
		return nil, nil
	}
	s.client.Claim(s.kind.Kind, item.ID)
	return item, value
}

// already: there is one. It is the one of this file when a run before was stopped after it had made it and before anybody wrote that down.
func (s *setting) already(ctx context.Context, id string, value map[string]any, plan row, diags *diag.Diagnostics, why error) *api.Item {
	item, err := s.client.Get(ctx, s.kind.Kind, id)
	if err != nil {
		s.refused(diags, err, "It was not made")
		return nil
	}
	first := s.client.Claim(s.kind.Kind, id)
	if first && item != nil && item.ManagedByCode != nil && s.isAsPlanned(item, plan) {
		diags.AddWarning("It was there already", fmt.Sprintf("%s\nThe token %q made it, with the same values: a run before was stopped, it seems. It belongs to this file from now on. When another file or another block has it too, take one of them away.", s.which(id, plan), item.ManagedByCode.Token.Name))
		if written := secretsOf(s.kind, value); len(written) > 0 {
			// nobody can tell whether the secret is the one of the file
			if item, err = s.client.Change(ctx, s.kind.Kind, id, written, item.Etag, true); err != nil {
				s.refused(diags, err, "It was not made")
				return nil
			}
		}
		return item
	}
	words := why.Error() + "\n" + s.which(id, plan)
	if first {
		words += fmt.Sprintf("\nTo keep it in this file: %s import %s.<name> %s", "terraform", s.name(), id)
	} else {
		words += "\nAnother block of the files has it already."
	}
	diags.AddError("There is one already", words)
	return nil
}

func secretsOf(k *kinds.Kind, value map[string]any) map[string]any {
	out := map[string]any{}
	for _, f := range k.Fields {
		if is, found := value[f.Name]; found && f.WriteOnly && !f.Fixed {
			out[f.Name] = is
		}
	}
	return out
}

func (s *setting) which(id string, plan row) string {
	if s.kind.Key != nil && s.kind.Key.OfAbout() == "" {
		if name := plan.text(s.kind.Key.As); name != "" {
			return fmt.Sprintf("%s (%s)", name, id)
		}
	}
	return id
}

// isAsPlanned: the platform says of every field what the file says.
func (s *setting) isAsPlanned(item *api.Item, plan row) bool {
	for _, f := range readable(s.kind.Fields) {
		is, err := shape.DecodeField(f, item.Value)
		if err != nil {
			return false
		}
		if planned := plan[f.As]; planned.IsFullyKnown() && !shape.Same(&f.Shape, planned, is) {
			return false
		}
	}
	return true
}

// readableOf is a value without what nobody can read back.
func readableOf(k *kinds.Kind, value map[string]any) map[string]any {
	out := map[string]any{}
	for _, f := range readable(k.Fields) {
		if is, found := value[f.Name]; found {
			out[f.Name] = is
		}
	}
	return out
}

func readable(fields []*kinds.Field) []*kinds.Field {
	return slices.DeleteFunc(slices.Clone(fields), func(f *kinds.Field) bool { return f.WriteOnly })
}

// find looks for the one that a file names: by its id, or by its name.
func (s *setting) find(ctx context.Context, id, name string) (*api.Item, error) {
	if s.kind.One {
		id = kinds.One
	}
	if id != "" {
		item, err := s.client.Find(ctx, s.kind.Kind, id)
		if err == nil && item == nil {
			err = fmt.Errorf("there is none with the id %s", id)
		}
		return item, err
	}
	items, err := s.client.List(ctx, s.kind.Kind)
	if err != nil {
		return nil, err
	}
	return byName(s.kind, items, name)
}

func byName(k *kinds.Kind, items []*api.Item, name string) (*api.Item, error) {
	found := []*api.Item{}
	names := []string{}
	for _, item := range items {
		is := nameOf(k, item)
		if strings.EqualFold(is, name) {
			found = append(found, item)
		}
		names = append(names, is)
	}
	switch len(found) {
	case 1:
		return found[0], nil
	case 0:
		words := fmt.Sprintf("there is none with %s = %q", k.Key.As, name)
		if len(names) > 0 {
			slices.Sort(names)
			more := ""
			if len(names) > 20 {
				names, more = names[:20], fmt.Sprintf(" and %d more", len(items)-20)
			}
			words += ". There are: " + strings.Join(names, ", ") + more
		}
		return nil, errors.New(words)
	}
	ids := make([]string, len(found))
	for i, item := range found {
		ids[i] = item.ID
	}
	return nil, fmt.Errorf("several have %s = %q. Give the id of one: %s", k.Key.As, name, strings.Join(ids, ", "))
}

// nameOf is what people know a setting by; empty for one without a name.
func nameOf(k *kinds.Kind, item *api.Item) string {
	if k.Key == nil {
		return ""
	}
	if of := k.Key.OfAbout(); of != "" {
		return aboutText(item, of)
	}
	is, _ := item.Value[k.Key.From].(string)
	return is
}

// takeOver begins to keep something in code that the platform has from the start.
func (s *setting) takeOver(ctx context.Context, plan, config row, m *memory, diags *diag.Diagnostics) (*api.Item, map[string]any) {
	name := ""
	if !s.kind.One {
		name = config.text(s.kind.Key.As)
	}
	item, err := s.find(ctx, config.text(attrID), name)
	if err != nil {
		s.refused(diags, err, "It was not found")
		return nil, nil
	}
	if !s.client.Claim(s.kind.Kind, item.ID) {
		diags.AddError("Twice in the files", fmt.Sprintf("Another block has %s already: %s", s.name(), item.ID))
		return nil, nil
	}
	m.Before = item.Value
	was := row{}
	for _, f := range readable(s.kind.Fields) {
		if was[f.As], err = shape.DecodeField(f, item.Value); err != nil {
			diags.AddError("The answer of the platform", err.Error())
			return nil, nil
		}
	}
	value, err := s.changed(plan, config, was, m)
	if err == nil {
		var written map[string]any
		if written, err = s.secrets(config, nil, true); err == nil {
			for field, is := range written {
				value[field] = is
			}
		}
	}
	if err != nil {
		diags.AddError("The file", err.Error())
		return nil, nil
	}
	if item.ManagedByCode != nil {
		// a run that was stopped before it could write down what it had done left what the file says; anything else is somebody else's
		if len(readableOf(s.kind, value)) > 0 {
			diags.AddError("It is kept in code already", fmt.Sprintf("The token %q has set it on %s, to something else than this file says. When two files, or two blocks, set the same thing, each of them writes over the other: take one of them away. To keep it in this block: terraform import %s.<name> %s", item.ManagedByCode.Token.Name, item.ManagedByCode.At, s.name(), item.ID))
			return nil, nil
		}
		diags.AddWarning("It is kept in code already", fmt.Sprintf("The token %q has set it on %s, to the same as this file. When another file or another block has it too, take one of them away.", item.ManagedByCode.Token.Name, item.ManagedByCode.At))
	}
	// also when nothing is another one: the page says from now on that it is kept in code
	after, err := s.change(ctx, item.ID, value, item.Etag, config)
	if api.Is(err, http.StatusPreconditionFailed) {
		after, err = s.again(ctx, item.ID, value, was, config, m)
	}
	if err != nil {
		s.refused(diags, err, "It was not changed")
		return nil, nil
	}
	return after, value
}

// changed are the fields that are to be something else than they were.
func (s *setting) changed(plan, config, was row, m *memory) (map[string]any, error) {
	fields := []*kinds.Field{}
	cleared := config.texts(attrCleared)
	for _, f := range readable(s.kind.Fields) {
		if config.has(f.As) || slices.Contains(cleared, f.As) {
			m.isMine(f.Name)
		}
		if planned := plan[f.As]; !f.Fixed && planned.IsFullyKnown() && !shape.Same(&f.Shape, planned, was[f.As]) {
			fields = append(fields, f)
		}
	}
	return shape.EncodeFields(fields, plan)
}

func (s *setting) Read(ctx context.Context, req resource.ReadRequest, resp *resource.ReadResponse) {
	state := rowOf(req.State.Raw)
	id := state.text(attrID)
	item, err := s.client.Find(ctx, s.kind.Kind, id)
	if err != nil {
		s.refused(&resp.Diagnostics, err, "It could not be read")
		return
	}
	if item == nil {
		// somebody deleted it: the plan makes it again
		resp.State.RemoveResource(ctx)
		return
	}
	s.client.Claim(s.kind.Kind, item.ID)
	m := remembered(ctx, req.Private, &resp.Diagnostics)
	if m == nil {
		m = &memory{}
		if !s.kind.CanMake() {
			m.Before = item.Value
		}
	}
	for _, f := range s.kind.Fields {
		if f.WriteOnly {
			if f.Secret && m.Etag != "" && m.Etag != item.Etag && m.Fields == fieldsOf(item) {
				// somebody changed the setting, and nobody can read whether that was the secret: it is written again
				state[f.As] = shape.Null(&f.Shape)
				state[f.As+endVersion] = tftypes.NewValue(tftypes.Number, nil)
			}
			continue
		}
		if m.stands(f, item) {
			continue
		}
		delete(m.Echo, f.Name)
		is, err := shape.DecodeField(f, item.Value)
		if err != nil {
			resp.Diagnostics.AddError("The answer of the platform", err.Error())
			return
		}
		if !shape.Same(&f.Shape, state[f.As], is) {
			state[f.As] = is
		}
	}
	if as := keyOutside(s.kind); as != "" && !s.kind.CanMake() {
		// a name in other letters is the same one
		if is := aboutText(item, s.kind.Key.OfAbout()); !strings.EqualFold(is, state.text(as)) {
			state[as] = text(is)
		}
	}
	m.saw(item)
	resp.State.Raw = tftypes.NewValue(req.State.Raw.Type(), map[string]tftypes.Value(state))
	m.keep(ctx, resp.Private, &resp.Diagnostics)
}

func (s *setting) Update(ctx context.Context, req resource.UpdateRequest, resp *resource.UpdateResponse) {
	plan, config, was := rowOf(req.Plan.Raw), rowOf(req.Config.Raw), rowOf(req.State.Raw)
	m := remembered(ctx, req.Private, &resp.Diagnostics)
	if m == nil {
		m = &memory{Etag: "*"}
	}
	value, err := s.changed(plan, config, was, m)
	if err == nil {
		var written map[string]any
		if written, err = s.secrets(config, was, false); err == nil {
			for field, is := range written {
				value[field] = is
			}
		}
	}
	if err != nil {
		resp.Diagnostics.AddError("The file", err.Error())
		return
	}
	id := was.text(attrID)
	s.client.Claim(s.kind.Kind, id)
	item, err := s.change(ctx, id, value, m.Etag, config)
	if api.Is(err, http.StatusPreconditionFailed) || api.Is(err, http.StatusNotFound) {
		item, err = s.again(ctx, id, value, was, config, m)
	}
	if err != nil {
		s.refused(&resp.Diagnostics, err, "It was not changed")
		return
	}
	if err := s.settle(plan, item, value, m); err != nil {
		resp.Diagnostics.AddError("The answer of the platform", err.Error())
		return
	}
	resp.State.Raw = tftypes.NewValue(req.Plan.Raw.Type(), map[string]tftypes.Value(plan))
	m.keep(ctx, resp.Private, &resp.Diagnostics)
}

// mostTries: how often a change is tried while others change the same setting. Blocks of one file that belong to one page are written side by side.
const mostTries = 10

// again: the setting is not the one that was read. When nothing of what the file says is another one, such as after a person left all groups or another block
// changed its part of the page, it goes on; otherwise somebody changed it since the plan, and that is not written over.
func (s *setting) again(ctx context.Context, id string, value map[string]any, was, config row, m *memory) (*api.Item, error) {
	for tries := 2; ; tries++ {
		item, err := s.client.Get(ctx, s.kind.Kind, id)
		if err != nil {
			return nil, err
		}
		if item == nil {
			return nil, errors.New("somebody deleted it since the plan. Plan again")
		}
		others := []string{}
		for _, f := range readable(s.kind.Fields) {
			if _, isSent := value[f.Name]; !isSent && !config.has(f.As) {
				continue
			}
			is, err := shape.DecodeField(f, item.Value)
			if err != nil {
				return nil, err
			}
			if !m.stands(f, item) && !shape.Same(&f.Shape, is, was[f.As]) {
				others = append(others, f.As)
			}
		}
		if len(others) > 0 {
			return nil, fmt.Errorf("somebody changed %s since the plan. Plan again to see it", quoted(others))
		}
		after, err := s.change(ctx, id, value, item.Etag, config)
		if tries == mostTries || !api.Is(err, http.StatusPreconditionFailed) {
			return after, err
		}
	}
}

// change sends what is another one now. Some secrets are written together with what belongs to them, since nobody can read them back: when the platform asks for
// one that the file has, it gets it. `value` has it then too.
func (s *setting) change(ctx context.Context, id string, value map[string]any, etag string, config row) (*api.Item, error) {
	item, err := s.client.Change(ctx, s.kind.Kind, id, value, etag, true)
	var r *api.Refusal
	if !errors.As(err, &r) {
		return item, err
	}
	isMore := false
	for _, problem := range r.Fields {
		at, ok := placeOf(s.kind.Fields, problem.Path)
		if !ok {
			continue
		}
		f := s.kind.Field(at.Steps()[0].String())
		if f == nil || !f.WriteOnly || f.Fixed {
			continue
		}
		if _, isSent := value[f.Name]; isSent {
			continue
		}
		v := config[f.As]
		if !config.has(f.As) {
			v = config[f.As+endUnseen]
		}
		if v.IsNull() || !v.IsFullyKnown() {
			continue
		}
		if value[f.Name], err = shape.Encode(&f.Shape, v); err != nil {
			return nil, fmt.Errorf("%s: %w", f.As, err)
		}
		isMore = true
	}
	if !isMore {
		return nil, r
	}
	return s.client.Change(ctx, s.kind.Kind, id, value, etag, true)
}

func (s *setting) Delete(ctx context.Context, req resource.DeleteRequest, resp *resource.DeleteResponse) {
	was := rowOf(req.State.Raw)
	id := was.text(attrID)
	if s.kind.CanMake() {
		if err := s.client.Delete(ctx, s.kind.Kind, id); err != nil {
			s.refused(&resp.Diagnostics, err, "It was not deleted")
		}
		return
	}
	m := remembered(ctx, req.Private, &resp.Diagnostics)
	value := map[string]any{}
	if m != nil && !was.yes(attrKeep) {
		for _, f := range readable(s.kind.Fields) {
			if is, found := m.Before[f.Name]; found && slices.Contains(m.Mine, f.Name) {
				value[f.Name] = is
			}
		}
	}
	if _, err := s.client.Change(ctx, s.kind.Kind, id, value, "*", false); err != nil && !api.Is(err, http.StatusNotFound) {
		s.refused(&resp.Diagnostics, err, "It did not get back what it had before")
		resp.Diagnostics.AddError("How to go on", "`keep_on_destroy = true` leaves the setting as it is.")
	}
}

func (s *setting) ImportState(ctx context.Context, req resource.ImportStateRequest, resp *resource.ImportStateResponse) {
	id, name := req.ID, ""
	if !s.kind.One && !api.IsID(id) && s.kind.Key != nil {
		// kinds whose ids are names have both
		if item, err := s.client.Find(ctx, s.kind.Kind, id); err == nil && item != nil {
			name = ""
		} else {
			id, name = "", req.ID
		}
	}
	item, err := s.find(ctx, id, name)
	if err != nil {
		s.refused(&resp.Diagnostics, err, "It could not be imported")
		return
	}
	resp.Diagnostics.Append(resp.State.SetAttribute(ctx, path.Root(attrID), item.ID)...)
}

var step = regexp.MustCompile(`\.?([^.\[\]]+)|\[(\d+)\]`)

// placeOf turns the path of the platform, `body.value.policy.steps[0].approverRoles`, into the line of the file.
func placeOf(fields []*kinds.Field, at string) (path.Path, bool) {
	at = strings.TrimPrefix(strings.TrimPrefix(at, "body."), "value.")
	out := path.Empty()
	here := &kinds.Shape{Type: "object", Fields: fields}
	for _, found := range step.FindAllStringSubmatch(at, -1) {
		name, index := found[1], found[2]
		if n, err := strconv.Atoi(name); err == nil && here.Type != "object" {
			index = strconv.Itoa(n)
		}
		switch {
		case index != "" && here.Type == "list":
			i, _ := strconv.Atoi(index)
			out, here = out.AtListIndex(i), here.Of
		case here.Type == "map":
			out, here = out.AtMapKey(name), here.Of
		case here.Type == "object":
			i := slices.IndexFunc(here.Fields, func(f *kinds.Field) bool { return f.Name == name })
			if i < 0 {
				return out, len(out.Steps()) > 0
			}
			out, here = out.AtName(here.Fields[i].As), &here.Fields[i].Shape
		default:
			// a set has no first and second, and what is inside a free value stands with it
			return out, true
		}
	}
	return out, len(out.Steps()) > 0
}

// refused puts what the platform said at the line that it is about.
func (s *setting) refused(diags *diag.Diagnostics, err error, what string) {
	refusal(diags, s.kind, err, what)
}

func refusal(diags *diag.Diagnostics, k *kinds.Kind, err error, what string) {
	var r *api.Refusal
	if !errors.As(err, &r) {
		diags.AddError(what, err.Error())
		return
	}
	end := ""
	if r.RequestID != "" {
		end = "\n\nThe platform knows this request as " + r.RequestID + "."
	}
	rest := *r
	rest.Fields = nil
	for _, f := range r.Fields {
		if at, ok := placeOf(k.Fields, f.Path); ok {
			// the tools print the lines that an error is about, and those of a secret would show it
			if name := at.Steps()[0].String(); k.Field(name).Secret {
				diags.AddError(what, fmt.Sprintf("%s: %s", name, f.Message)+end)
			} else {
				// a field that is not in the file has no line, so its name is said too
				says := at.String()
				if deep := strings.TrimPrefix(f.Path, "body.value."); k.Field(name).Type == "any" && strings.HasPrefix(deep, k.Field(name).Name+".") {
					// what is inside belongs to whoever wrote it, and no line of the file is known for it
					says = deep
				}
				diags.AddAttributeError(at, what, fmt.Sprintf("%s: %s", says, f.Message)+end)
			}
			continue
		}
		rest.Fields = append(rest.Fields, f)
	}
	if len(rest.Fields) == 0 && len(r.Fields) > 0 {
		return
	}
	words := rest.Error()
	if r.Code == "feature_disabled" {
		words += "\nThe organisation has this part of the platform not switched on."
	}
	if r.Status == http.StatusForbidden && k.IsProtected {
		words += "\nThe page asks people to sign in again for this. A token needs the scope " + kinds.ProtectedScope + " too, which lasts a day."
	}
	if r.Status == http.StatusUnauthorized {
		words += "\nOr the token belongs to another platform than the one at this address."
	}
	diags.AddError(what, words+end)
}
