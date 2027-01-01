package provider

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/hashicorp/terraform-plugin-framework/diag"
	"github.com/hashicorp/terraform-plugin-framework/path"
	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema"
	"github.com/hashicorp/terraform-plugin-go/tftypes"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/api"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
)

// member is a person of the organisation. Whoever is not there yet is invited: for the platform those are two kinds of setting, for a file it is one person.
type member struct {
	client *api.Client
}

var (
	_ resource.ResourceWithConfigure      = &member{}
	_ resource.ResourceWithModifyPlan     = &member{}
	_ resource.ResourceWithValidateConfig = &member{}
	_ resource.ResourceWithImportState    = &member{}
)

const (
	membersKind     = "members"
	invitationsKind = "invitations"

	isMember  = "member"
	isInvited = "invited"
	isOver    = "ended"
)

var address = regexp.MustCompile(`^[^@\s]+@[^@\s]+\.[^@\s]+$`)

func (r *member) Metadata(_ context.Context, _ resource.MetadataRequest, resp *resource.MetadataResponse) {
	resp.TypeName = "nexgile_member"
}

// memberAttributes are the attributes, in the order of the documents.
func memberAttributes() map[string]schema.Attribute {
	return map[string]schema.Attribute{
		"email":           schema.StringAttribute{Required: true, MarkdownDescription: kinds.Member("email")},
		"role":            schema.StringAttribute{Required: true, MarkdownDescription: kinds.Member("role")},
		"ends_on":         schema.StringAttribute{Optional: true, MarkdownDescription: kinds.Member("ends_on")},
		"studio_approver": schema.BoolAttribute{Optional: true, Computed: true, MarkdownDescription: kinds.Member("studio_approver")},
		"auditor":         schema.BoolAttribute{Optional: true, Computed: true, MarkdownDescription: kinds.Member("auditor")},
		"send_email":      schema.BoolAttribute{Optional: true, MarkdownDescription: kinds.Member("send_email")},
		attrKeep:          schema.BoolAttribute{Optional: true, MarkdownDescription: kinds.Member(attrKeep)},
		attrID:            schema.StringAttribute{Computed: true, MarkdownDescription: kinds.Member(attrID)},
		"user_id":         schema.StringAttribute{Computed: true, MarkdownDescription: kinds.Member("user_id")},
		"status":          schema.StringAttribute{Computed: true, MarkdownDescription: kinds.Member("status")},
	}
}

func (r *member) Schema(_ context.Context, _ resource.SchemaRequest, resp *resource.SchemaResponse) {
	resp.Schema = schema.Schema{
		MarkdownDescription: "A person of the organisation. Whoever is not there yet is invited, and what the files say counts from the moment they accept: apply once more then.",
		Attributes:          memberAttributes(),
	}
}

func (r *member) Configure(_ context.Context, req resource.ConfigureRequest, _ *resource.ConfigureResponse) {
	if c, ok := req.ProviderData.(*api.Client); ok {
		r.client = c
	}
}

func membersOf() *kinds.Kind { return kinds.Of(membersKind) }

func (r *member) ValidateConfig(_ context.Context, req resource.ValidateConfigRequest, resp *resource.ValidateConfigResponse) {
	config := rowOf(req.Config.Raw)
	checkFields(slices.DeleteFunc(slices.Clone(membersOf().Fields), func(f *kinds.Field) bool { return f.Required && !config.has(f.As) }), config, path.Empty(), false, &resp.Diagnostics)
	if v := config["email"]; v.IsKnown() && !v.IsNull() && !address.MatchString(config.text("email")) {
		resp.Diagnostics.AddAttributeError(path.Root("email"), "The platform would refuse it", fmt.Sprintf("%q is no email address.", config.text("email")))
	}
}

func yes(is bool) tftypes.Value { return tftypes.NewValue(tftypes.Bool, is) }

var nothing = tftypes.NewValue(tftypes.String, nil)

func (r *member) ModifyPlan(ctx context.Context, req resource.ModifyPlanRequest, resp *resource.ModifyPlanResponse) {
	if req.Plan.Raw.IsNull() {
		return
	}
	plan, was := rowOf(req.Plan.Raw), rowOf(req.State.Raw)
	config := rowOf(req.Config.Raw)
	for _, name := range []string{"studio_approver", "auditor"} {
		if !config.has(name) {
			plan[name] = yes(false)
		}
	}
	plan[attrID] = unknownText
	if email := config.text("email"); email != "" {
		plan[attrID] = text(strings.ToLower(email))
	}
	if req.State.Raw.IsNull() {
		plan["user_id"], plan["status"] = unknownText, unknownText
	} else {
		plan["user_id"], plan["status"] = was["user_id"], was["status"]
		if !strings.EqualFold(plan.text("email"), was.text("email")) && !r.isTheSame(ctx, plan.text("email"), was.text("user_id")) {
			resp.RequiresReplace = append(resp.RequiresReplace, path.Root("email"))
			plan["user_id"], plan["status"] = unknownText, unknownText
		} else if was.text("status") != isMember && !tftypes.NewValue(req.Plan.Raw.Type(), map[string]tftypes.Value(plan)).Equal(req.State.Raw) {
			// they can accept at any moment
			plan["user_id"], plan["status"] = unknownText, unknownText
		}
	}
	resp.Plan.Raw = tftypes.NewValue(req.Plan.Raw.Type(), map[string]tftypes.Value(plan))
}

// isTheSame: a person has changed their address, and the file follows.
func (r *member) isTheSame(ctx context.Context, email, userID string) bool {
	if r.client == nil || email == "" || userID == "" {
		return false
	}
	item, err := r.person(ctx, email, "")
	return err == nil && item != nil && item.ID == userID
}

// person looks for somebody by their id and else by their address. Nil: the organisation has no such member.
func (r *member) person(ctx context.Context, email, userID string) (*api.Item, error) {
	if userID != "" {
		if item, err := r.client.Find(ctx, membersKind, userID); err != nil || item != nil {
			return item, err
		}
	}
	items, err := r.client.List(ctx, membersKind)
	if err != nil {
		return nil, err
	}
	for _, item := range items {
		if email != "" && strings.EqualFold(aboutText(item, "email"), email) {
			return item, nil
		}
	}
	return nil, nil
}

// invitation that somebody can still accept.
func (r *member) invitation(ctx context.Context, email string) (open, expired *api.Item, err error) {
	items, err := r.client.List(ctx, invitationsKind)
	if err != nil {
		return nil, nil, err
	}
	for _, item := range items {
		if is, _ := item.Value["email"].(string); strings.EqualFold(is, email) {
			if gone, _ := item.About["isExpired"].(bool); gone {
				expired = item
			} else {
				open = item
			}
		}
	}
	return open, expired, nil
}

func isPast(day string) bool {
	last, err := time.Parse(time.DateOnly, day)
	return err == nil && time.Now().UTC().After(last.AddDate(0, 0, 1))
}

// become makes the person what the file says, whatever they are now.
func (r *member) become(ctx context.Context, plan, config row, userID string, isNew bool, diags *diag.Diagnostics) bool {
	email := plan.text("email")
	for try := 0; ; try++ {
		item, err := r.person(ctx, email, userID)
		if err != nil {
			refusal(diags, membersOf(), err, "The members could not be read")
			return false
		}
		if item != nil {
			return r.set(ctx, item, plan, isNew, diags)
		}
		if isPast(plan.text("ends_on")) {
			plan["user_id"], plan["status"] = nothing, text(isOver)
			diags.AddAttributeWarning(path.Root("ends_on"), "The time of this person is over", fmt.Sprintf("%s is not invited: %s has passed. The block can go out of the file.", email, plan.text("ends_on")))
			return true
		}
		err = r.invite(ctx, plan, config, diags)
		var already *api.Refusal
		if errors.As(err, &already) && already.Status == http.StatusConflict && try == 0 {
			// they have accepted, or somebody else invited them, a moment ago
			r.client.Forget(membersKind)
			r.client.Forget(invitationsKind)
			continue
		}
		if err != nil {
			refusal(diags, kinds.Of(invitationsKind), err, email+" was not invited")
			return false
		}
		plan["user_id"], plan["status"] = nothing, text(isInvited)
		return true
	}
}

func (r *member) set(ctx context.Context, item *api.Item, plan row, isNew bool, diags *diag.Diagnostics) bool {
	email := plan.text("email")
	if !r.client.Claim(membersKind, item.ID) && isNew {
		diags.AddError("Twice in the files", "Another block has this person already: "+email)
		return false
	}
	want := map[string]any{"role": plan.text("role"), "endsOn": nil, "studioApprover": plan.yes("studio_approver"), "auditor": plan.yes("auditor")}
	if day := plan.text("ends_on"); day != "" {
		want["endsOn"] = day
	}
	value := map[string]any{}
	for name, is := range want {
		if item.Value[name] != is {
			value[name] = is
		}
	}
	if isNew && item.ManagedByCode != nil && len(value) > 0 {
		diags.AddError("The person is kept in code already", fmt.Sprintf("The token %q has set what %s may do on %s, to something else than this file says. When two files, or two blocks, have the same person, each of them writes over the other: take one of them away. To keep the person in this block: terraform import nexgile_member.<name> %s", item.ManagedByCode.Token.Name, email, item.ManagedByCode.At, strings.ToLower(email)))
		return false
	}
	if isNew && item.ManagedByCode == nil {
		diags.AddWarning("The person is a member already", email+" belongs to this file from now on. When the block goes out of the file they leave the organisation, unless it says `keep_on_destroy = true`.")
	}
	if len(value) > 0 || item.ManagedByCode == nil {
		if _, err := r.client.Change(ctx, membersKind, item.ID, value, item.Etag, true); err != nil {
			refusal(diags, membersOf(), err, email+" was not changed")
			return false
		}
	}
	plan["user_id"], plan["status"] = text(item.ID), text(isMember)
	return true
}

func (r *member) invite(ctx context.Context, plan, config row, diags *diag.Diagnostics) error {
	open, expired, err := r.invitation(ctx, plan.text("email"))
	if err != nil {
		return err
	}
	if open != nil && open.Value["role"] == plan.text("role") {
		return nil
	}
	// the role stands in the invitation: another role is another invitation, and one that ended makes room for a new one
	for _, one := range []*api.Item{open, expired} {
		if one != nil {
			if err := r.client.Delete(ctx, invitationsKind, one.ID); err != nil {
				return err
			}
		}
	}
	value := map[string]any{"email": plan.text("email"), "role": plan.text("role")}
	if config.has("send_email") {
		value["sendEmail"] = config.yes("send_email")
	}
	if _, err = r.client.Create(ctx, invitationsKind, value); err != nil {
		return err
	}
	if plan.text("ends_on") != "" || plan.yes("studio_approver") || plan.yes("auditor") {
		diags.AddWarning("One more time when they have accepted", plan.text("email")+" is invited. `ends_on`, `studio_approver` and `auditor` need somebody who is there: apply once more when the invitation is accepted.")
	}
	return nil
}

func (r *member) Create(ctx context.Context, req resource.CreateRequest, resp *resource.CreateResponse) {
	plan := rowOf(req.Plan.Raw)
	if !r.become(ctx, plan, rowOf(req.Config.Raw), "", true, &resp.Diagnostics) {
		resp.State.RemoveResource(ctx)
		return
	}
	resp.State.Raw = tftypes.NewValue(req.Plan.Raw.Type(), map[string]tftypes.Value(plan))
}

func (r *member) Update(ctx context.Context, req resource.UpdateRequest, resp *resource.UpdateResponse) {
	plan, was := rowOf(req.Plan.Raw), rowOf(req.State.Raw)
	if !r.become(ctx, plan, rowOf(req.Config.Raw), was.text("user_id"), false, &resp.Diagnostics) {
		return
	}
	resp.State.Raw = tftypes.NewValue(req.Plan.Raw.Type(), map[string]tftypes.Value(plan))
}

func (r *member) Read(ctx context.Context, req resource.ReadRequest, resp *resource.ReadResponse) {
	state := rowOf(req.State.Raw)
	if !r.look(ctx, state, &resp.Diagnostics) {
		if !resp.Diagnostics.HasError() {
			resp.State.RemoveResource(ctx)
		}
		return
	}
	resp.State.Raw = tftypes.NewValue(req.State.Raw.Type(), map[string]tftypes.Value(state))
}

// look fills the state with what the person is now. False: neither a member nor invited.
func (r *member) look(ctx context.Context, state row, diags *diag.Diagnostics) bool {
	email := state.text("email")
	item, err := r.person(ctx, email, state.text("user_id"))
	if err != nil {
		refusal(diags, membersOf(), err, "The members could not be read")
		return false
	}
	if item != nil {
		if is := aboutText(item, "email"); is != "" && !strings.EqualFold(is, email) {
			diags.AddWarning("Another address", fmt.Sprintf("%s has changed their address to %s. Write it into the file: it stays the same person.", email, is))
		}
		state["user_id"], state["status"] = text(item.ID), text(isMember)
		state["ends_on"] = nothing
		if day, _ := item.Value["endsOn"].(string); day != "" {
			state["ends_on"] = text(day)
		}
		role, _ := item.Value["role"].(string)
		approver, _ := item.Value["studioApprover"].(bool)
		auditor, _ := item.Value["auditor"].(bool)
		state["role"], state["studio_approver"], state["auditor"] = text(role), yes(approver), yes(auditor)
		return true
	}
	open, _, err := r.invitation(ctx, email)
	if err != nil {
		refusal(diags, kinds.Of(invitationsKind), err, "The invitations could not be read")
		return false
	}
	state["user_id"] = nothing
	switch {
	case open != nil:
		role, _ := open.Value["role"].(string)
		state["role"], state["status"] = text(role), text(isInvited)
		for _, name := range []string{"studio_approver", "auditor"} {
			if state[name].IsNull() {
				state[name] = yes(false)
			}
		}
		return true
	case isPast(state.text("ends_on")):
		state["status"] = text(isOver)
		return true
	}
	return false
}

func (r *member) Delete(ctx context.Context, req resource.DeleteRequest, resp *resource.DeleteResponse) {
	was := rowOf(req.State.Raw)
	email := was.text("email")
	item, err := r.person(ctx, email, was.text("user_id"))
	if err == nil && item != nil {
		if was.yes(attrKeep) {
			_, err = r.client.Change(ctx, membersKind, item.ID, map[string]any{}, "*", false)
		} else {
			err = r.client.Delete(ctx, membersKind, item.ID)
		}
		if err != nil && !api.Is(err, http.StatusNotFound) {
			refusal(&resp.Diagnostics, membersOf(), err, email+" did not leave the organisation")
			resp.Diagnostics.AddError("How to go on", "`keep_on_destroy = true` leaves the person in the organisation.")
		}
		return
	}
	if err == nil && !was.yes(attrKeep) {
		var open, expired *api.Item
		if open, expired, err = r.invitation(ctx, email); err == nil {
			for _, one := range []*api.Item{open, expired} {
				if one != nil && err == nil {
					err = r.client.Delete(ctx, invitationsKind, one.ID)
				}
			}
		}
	}
	if err != nil {
		refusal(&resp.Diagnostics, kinds.Of(invitationsKind), err, "The invitation of "+email+" did not end")
	}
}

func (r *member) ImportState(ctx context.Context, req resource.ImportStateRequest, resp *resource.ImportStateResponse) {
	state := row{"email": text(req.ID)}
	if api.IsID(req.ID) {
		item, err := r.person(ctx, "", req.ID)
		if err != nil {
			refusal(&resp.Diagnostics, membersOf(), err, "The members could not be read")
			return
		}
		if item == nil {
			resp.Diagnostics.AddError("There is no such person", req.ID+" is no member of the organisation. The address works too.")
			return
		}
		state["email"], state["user_id"] = text(aboutText(item, "email")), text(item.ID)
	}
	email := state.text("email")
	if !r.look(ctx, state, &resp.Diagnostics) {
		if !resp.Diagnostics.HasError() {
			resp.Diagnostics.AddError("There is no such person", email+" is neither a member nor invited.")
		}
		return
	}
	resp.Diagnostics.Append(resp.State.SetAttribute(ctx, path.Root(attrID), strings.ToLower(email))...)
	resp.Diagnostics.Append(resp.State.SetAttribute(ctx, path.Root("email"), email)...)
	resp.Diagnostics.Append(resp.State.SetAttribute(ctx, path.Root("role"), state.text("role"))...)
}
