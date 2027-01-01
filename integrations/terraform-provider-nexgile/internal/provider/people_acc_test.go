package provider

import (
	"context"
	"fmt"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/hashicorp/terraform-plugin-testing/helper/resource"
	"github.com/hashicorp/terraform-plugin-testing/plancheck"
	"github.com/hashicorp/terraform-plugin-testing/terraform"
)

const person = "nexgile_member.x"

func personFile(email string, lines ...string) string {
	return fmt.Sprintf("resource \"nexgile_member\" \"x\" {\n  email = %q\n  %s\n}\n", email, strings.Join(lines, "\n  "))
}

// The platform takes a day that is at most a year away.
var (
	inHalfAYear = time.Now().AddDate(0, 6, 0).Format(time.DateOnly)
	lastDay     = fmt.Sprintf("ends_on = %q", inHalfAYear)
)

// address of a person that no other test uses.
func someone(t *testing.T) string {
	return strings.ToLower(regexp.MustCompile(`[^a-zA-Z]`).ReplaceAllString(t.Name(), "")) + fmt.Sprint(time.Now().UnixNano()) + "@acme.test"
}

func has(name, is string) resource.TestCheckFunc {
	return resource.TestCheckResourceAttr(person, name, is)
}

func isNoMember(t *testing.T, email string) resource.TestCheckFunc {
	return func(*terraform.State) error {
		r := &member{client: asked(t)}
		if item, err := r.person(context.Background(), email, ""); err != nil || item != nil {
			return fmt.Errorf("%s is still a member (%v)", email, err)
		}
		if open, expired, err := r.invitation(context.Background(), email); err != nil || open != nil || expired != nil {
			return fmt.Errorf("%s is still invited (%v)", email, err)
		}
		return nil
	}
}

// TestAccPersonLife is a person from the invitation to the day they leave.
func TestAccPersonLife(t *testing.T) {
	theWorld(t)
	t.Parallel()
	email := someone(t)
	var userID string
	resource.Test(t, resource.TestCase{
		ProtoV6ProviderFactories: factories,
		CheckDestroy:             isNoMember(t, email),
		Steps: []resource.TestStep{
			{Config: personFile(email, `role = "viewer"`, `send_email = false`), Check: resource.ComposeTestCheckFunc(has("status", "invited"), has("id", email), resource.TestCheckNoResourceAttr(person, "user_id"))},
			// another role before they accepted: another invitation
			{Config: personFile(email, `role = "editor"`, `send_email = false`), Check: has("status", "invited")},
			{ResourceName: person, ImportState: true, ImportStateId: email, ImportStateVerify: true, ImportStateVerifyIgnore: []string{"send_email"}},
			// it ended: they are invited again
			{PreConfig: func() { byHand(t, "expire", map[string]any{"email": email}) }, Config: personFile(email, `role = "editor"`, `send_email = false`), Check: has("status", "invited")},
			// what an invitation cannot say waits until they are there
			{Config: personFile(email, `role = "editor"`, `auditor = true`, lastDay), Check: has("status", "invited")},
			{
				PreConfig: func() { userID, _ = byHand(t, "accept", map[string]any{"email": email})["userId"].(string) },
				Config:    personFile(email, `role = "editor"`, `auditor = true`, lastDay),
				PlanOnly:  true, ExpectNonEmptyPlan: true,
			},
			{Config: personFile(email, `role = "editor"`, `auditor = true`, lastDay), Check: resource.ComposeTestCheckFunc(has("status", "member"), has("ends_on", inHalfAYear), has("auditor", "true"), func(*terraform.State) error {
				if item := value(t, asked(t), membersKind, userID); item == nil || item.Value["auditor"] != true || item.Value["endsOn"] != inHalfAYear || item.ManagedByCode == nil {
					return fmt.Errorf("the platform says %v", item)
				}
				return nil
			})},
			{ResourceName: person, ImportState: true, ImportStateIdFunc: func(*terraform.State) (string, error) { return userID, nil }, ImportStateVerify: true},
			// the same address in other letters is the same person
			{Config: personFile(strings.ToUpper(email[:3])+email[3:], `role = "editor"`, `auditor = true`, lastDay), ConfigPlanChecks: resource.ConfigPlanChecks{PreApply: []plancheck.PlanCheck{plancheck.ExpectResourceAction(person, plancheck.ResourceActionUpdate)}}},
			// changed on the page
			{
				PreConfig: func() { hand(t, membersOf(), userID, map[string]any{"role": "viewer"}) },
				Config:    personFile(email, `role = "editor"`, `auditor = true`, lastDay), PlanOnly: true, ExpectNonEmptyPlan: true,
			},
			{Config: personFile(email, `role = "viewer"`), Check: resource.ComposeTestCheckFunc(has("auditor", "false"), resource.TestCheckNoResourceAttr(person, "ends_on"))},
			// they left by hand, and the file wants them: they are invited
			{
				PreConfig: func() {
					if err := asked(t).Delete(context.Background(), membersKind, userID); err != nil {
						t.Fatal(err)
					}
				},
				Config: personFile(email, `role = "viewer"`), Check: has("status", "invited"),
			},
		},
	})
}

// TestAccPersonAddress: a person changes their address, and stays the same one when the file follows.
func TestAccPersonAddress(t *testing.T) {
	theWorld(t)
	t.Parallel()
	email := someone(t)
	var userID string
	resource.Test(t, resource.TestCase{
		ProtoV6ProviderFactories: factories,
		CheckDestroy:             isNoMember(t, "new-"+email),
		Steps: []resource.TestStep{
			{Config: personFile(email, `role = "viewer"`), Check: has("status", "invited")},
			{PreConfig: func() { userID, _ = byHand(t, "accept", map[string]any{"email": email})["userId"].(string) }, Config: personFile(email, `role = "viewer"`), Check: has("status", "member")},
			{PreConfig: func() { byHand(t, "address", map[string]any{"userId": userID, "email": "new-" + email}) }, Config: personFile(email, `role = "viewer"`), PlanOnly: true},
			{
				Config:           personFile("new-"+email, `role = "viewer"`),
				ConfigPlanChecks: resource.ConfigPlanChecks{PreApply: []plancheck.PlanCheck{plancheck.ExpectResourceAction(person, plancheck.ResourceActionUpdate)}},
				Check:            resource.ComposeTestCheckFunc(has("id", "new-"+email), has("status", "member"), func(*terraform.State) error { return stillThere(t, userID) }),
			},
			// another person's address is another person
			{Config: personFile("other-"+email, `role = "viewer"`), ConfigPlanChecks: resource.ConfigPlanChecks{PreApply: []plancheck.PlanCheck{plancheck.ExpectResourceAction(person, plancheck.ResourceActionReplace)}}, Check: has("status", "invited")},
		},
	})
}

func stillThere(t *testing.T, userID string) error {
	if value(t, asked(t), membersKind, userID) == nil {
		return fmt.Errorf("%s left", userID)
	}
	return nil
}

// TestAccPersonWhoIsThere: somebody came before the file, and stays when it goes.
func TestAccPersonWhoIsThere(t *testing.T) {
	theWorld(t)
	t.Parallel()
	email := someone(t)
	c := asked(t)
	if _, err := c.Create(context.Background(), invitationsKind, map[string]any{"email": email, "role": "viewer", "sendEmail": false}); err != nil {
		t.Fatal(err)
	}
	userID, _ := byHand(t, "accept", map[string]any{"email": email})["userId"].(string)
	resource.Test(t, resource.TestCase{
		ProtoV6ProviderFactories: factories,
		CheckDestroy: func(*terraform.State) error {
			item := value(t, asked(t), membersKind, userID)
			if item == nil || item.ManagedByCode != nil || item.Value["role"] != "editor" {
				return fmt.Errorf("the platform says %v", item)
			}
			return nil
		},
		Steps: []resource.TestStep{
			{Config: personFile(email, `role = "editor"`, `keep_on_destroy = true`), Check: has("user_id", userID)},
			// twice in the files
			{Config: personFile(email, `role = "editor"`, `keep_on_destroy = true`) + fmt.Sprintf("resource \"nexgile_member\" \"twice\" {\n email = %q\n role = \"viewer\"\n}\n", email), ExpectError: regexp.MustCompile("(?s)Twice in the files|already")},
			{Config: personFile(email, `role = "editor"`, `keep_on_destroy = true`), PlanOnly: true},
		},
	})
}

// TestAccPersonOver: whoever is not a member any more because their time is over is not invited again.
func TestAccPersonOver(t *testing.T) {
	theWorld(t)
	t.Parallel()
	email := someone(t)
	resource.Test(t, resource.TestCase{
		ProtoV6ProviderFactories: factories,
		CheckDestroy:             isNoMember(t, email),
		Steps: []resource.TestStep{
			{Config: personFile(email, `role = "viewer"`, `ends_on = "2020-01-31"`), Check: resource.ComposeTestCheckFunc(has("status", "ended"), isNoMember(t, email))},
			{Config: personFile(email, `role = "viewer"`), Check: has("status", "invited")},
		},
	})
}

// TestAccPersonRefused: what the page does not let a program do, and what cannot be right.
func TestAccPersonRefused(t *testing.T) {
	w := theWorld(t)
	t.Parallel()
	resource.Test(t, resource.TestCase{
		ProtoV6ProviderFactories: factories,
		Steps: []resource.TestStep{
			{Config: personFile("nobody", `role = "viewer"`), ExpectError: regexp.MustCompile(`"nobody" is no email address`)},
			{Config: personFile("a@acme.test", `role = "boss"`), ExpectError: regexp.MustCompile(`and not "boss"`)},
			{Config: personFile("a@acme.test", `role = "viewer"`, `ends_on = "31.1.2099"`), ExpectError: regexp.MustCompile(`It is a day such as 2027-06-30`)},
			{Config: personFile(someone(t), `role = "owner"`), ExpectError: regexp.MustCompile(`(?s)was\s+not\s+invited`)},
			// the token belongs to this person
			{Config: personFile(w.Owner, `role = "viewer"`), ExpectError: regexp.MustCompile(`(?s)Who is an owner is decided on the\s+page only`)},
		},
	})
}
