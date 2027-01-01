// Package api speaks to the settings API of the platform (docs/cloud/settings-api.md). The same request again makes nothing twice there, so whatever got no
// answer is simply sent again.
package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Item is a setting as the platform has it.
type Item struct {
	Kind          string         `json:"kind"`
	ID            string         `json:"id"`
	Value         map[string]any `json:"value"`
	About         map[string]any `json:"about"`
	Etag          string         `json:"etag"`
	ManagedByCode *KeptBy        `json:"managedByCode"`
}

// KeptBy says which token keeps a setting in code.
type KeptBy struct {
	Token struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"token"`
	At string `json:"at"`
}

// KindInfo is what the platform says about a kind.
type KindInfo struct {
	Kind string `json:"kind"`
	IsOn bool   `json:"isOn"`
}

// FieldProblem is what the platform says about one field. Path is as the platform writes it: `body.value.policy.steps[0].name`.
type FieldProblem struct {
	Path    string `json:"path"`
	Message string `json:"message"`
}

// Refusal is an answer that is none of the good ones.
type Refusal struct {
	Status    int
	Code      string
	Message   string
	RequestID string
	Fields    []FieldProblem
	// Details of the other refusals, by name.
	Details map[string]any
}

func (r *Refusal) Error() string {
	words := r.Message
	if words == "" {
		words = http.StatusText(r.Status)
	}
	for _, f := range r.Fields {
		words += "\n" + strings.TrimPrefix(strings.TrimPrefix(f.Path, "body."), "value.") + ": " + f.Message
	}
	if needs, ok := r.Details["requiredScopes"].([]any); ok && len(needs) > 0 {
		names := make([]string, len(needs))
		for i, n := range needs {
			names[i] = fmt.Sprint(n)
		}
		words += "\nThe token needs the scope " + strings.Join(names, " or ") + "."
	}
	return words
}

// Is says whether err is a refusal with this status.
func Is(err error, status int) bool {
	var r *Refusal
	return errors.As(err, &r) && r.Status == status
}

// Exists is the id of the setting that is there already, when that is why the platform made none.
func Exists(err error) string {
	var r *Refusal
	if errors.As(err, &r) && r.Status == http.StatusConflict && r.Details["reason"] == "exists" {
		id, _ := r.Details["id"].(string)
		return id
	}
	return ""
}

// Client asks one platform about one organisation.
type Client struct {
	base    string
	org     string
	token   string
	version string
	http    *http.Client
	// Sleep is exchanged in tests.
	Sleep func(context.Context, time.Duration) error
	// Now is exchanged in tests.
	Now func() time.Time

	orgOnce sync.Mutex
	orgID   string

	lists map[string]*held
	mu    sync.Mutex
	// settings that a resource of this run stands for
	claimed map[string]bool

	offMu sync.Mutex
	// kinds that the organisation has switched off, once somebody asked
	off map[string]bool
}

type held struct {
	mu    sync.Mutex
	at    time.Time
	items []*Item
	byID  map[string]*Item
}

// ListFor is how long a list that was read stands for what the platform has. A plan reads hundreds of settings in a moment, and each of them would be a request.
const ListFor = 20 * time.Second

// patience is how long a platform that is away or in trouble is waited for.
const patience = 3 * time.Minute

// New checks the address and gives a client. `org` is the id of the organisation or the name in its address.
func New(address, org, token, version string) (*Client, error) {
	u, err := url.Parse(strings.TrimRight(strings.TrimSpace(address), "/"))
	if err != nil || u.Host == "" || (u.Scheme != "https" && u.Scheme != "http") {
		return nil, fmt.Errorf("%q is no address: it looks like https://app.example.com", address)
	}
	if u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return nil, errors.New("the address is the one of the platform alone, without a name, a password or anything behind a ?")
	}
	if u.Scheme == "http" && !isHere(u.Hostname()) {
		return nil, fmt.Errorf("%s: a token goes over https only", address)
	}
	if strings.TrimSpace(org) == "" {
		return nil, errors.New("the organisation is missing")
	}
	if strings.TrimSpace(token) == "" {
		return nil, errors.New("the token is missing")
	}
	return &Client{
		base: u.String(), org: strings.TrimSpace(org), token: strings.TrimSpace(token), version: version,
		http: &http.Client{
			Timeout: 110 * time.Second,
			// a token is not carried to another address
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		Sleep: sleep, Now: time.Now, lists: map[string]*held{}, claimed: map[string]bool{},
	}, nil
}

func isHere(host string) bool {
	ip := net.ParseIP(host)
	return host == "localhost" || strings.HasSuffix(host, ".localhost") || (ip != nil && ip.IsLoopback())
}

func sleep(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

// Org is the id of the organisation.
func (c *Client) Org(ctx context.Context) (string, error) {
	c.orgOnce.Lock()
	defer c.orgOnce.Unlock()
	if c.orgID != "" {
		return c.orgID, nil
	}
	if isID(c.org) {
		c.orgID = strings.ToLower(c.org)
		return c.orgID, nil
	}
	var orgs struct {
		Items []struct{ ID, Slug, Name string }
	}
	if err := c.send(ctx, http.MethodGet, "/api/v1/orgs", nil, nil, &orgs); err != nil {
		var r *Refusal
		if errors.As(err, &r) && r.Code == "insufficient_scope" {
			why := *r
			why.Message = fmt.Sprintf("To find the organisation %q by its name the token needs the scope org:read too. With the id of the organisation instead of the name it does not.", c.org)
			why.Details = nil
			return "", &why
		}
		return "", err
	}
	names := []string{}
	for _, o := range orgs.Items {
		if strings.EqualFold(o.Slug, c.org) {
			c.orgID = o.ID
			return o.ID, nil
		}
		names = append(names, o.Slug)
	}
	return "", fmt.Errorf("the token does not see an organisation %q. It sees: %s", c.org, strings.Join(names, ", "))
}

func isID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i, r := range s {
		if i == 8 || i == 13 || i == 18 || i == 23 {
			if r != '-' {
				return false
			}
		} else if !strings.ContainsRune("0123456789abcdefABCDEF", r) {
			return false
		}
	}
	return true
}

// IsID says whether a text looks like an id of the platform.
func IsID(s string) bool { return isID(s) }

func (c *Client) config(ctx context.Context, path string) (string, error) {
	org, err := c.Org(ctx)
	return "/api/v1/orgs/" + org + "/config" + path, err
}

// send asks until there is an answer that counts. A request that is too early waits for as long as the platform says; a platform that is away or in trouble is
// asked again for some minutes.
func (c *Client) send(ctx context.Context, method, path string, body any, headers map[string]string, into any) error {
	var text []byte
	if body != nil {
		var err error
		if text, err = json.Marshal(body); err != nil {
			return err
		}
	}
	waited := time.Duration(0)
	for tries := 0; ; tries++ {
		status, header, answer, err := c.once(ctx, method, path, text, headers)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err == nil && status < 300 {
			if into == nil || len(answer) == 0 {
				return nil
			}
			read := json.NewDecoder(bytes.NewReader(answer))
			read.UseNumber()
			if err := read.Decode(into); err != nil {
				return fmt.Errorf("%s %s: the answer is not what this version of the provider understands (%w). Is the address the one of the platform?", method, c.base, err)
			}
			return nil
		}
		if err == nil && status != http.StatusTooManyRequests && status < 500 {
			return refusal(status, header, answer)
		}
		wait := pause(tries)
		if after, ok := retryAfter(header, c.Now()); ok {
			wait = after
		}
		if err != nil || status >= 500 {
			// how often it was too early does not count: a large file takes its time
			if waited += wait; waited > patience {
				if err != nil {
					return fmt.Errorf("no answer from %s: %w", c.base, err)
				}
				return refusal(status, header, answer)
			}
		}
		if err := c.Sleep(ctx, wait); err != nil {
			return err
		}
	}
}

// pause is 1, 2, 4 seconds and so on up to 30, and never the same for two programs.
func pause(tries int) time.Duration {
	d := min(time.Second<<min(tries, 5), 30*time.Second)
	return d + time.Duration(rand.Int64N(int64(d/4)+1))
}

func retryAfter(header http.Header, now time.Time) (time.Duration, bool) {
	is := header.Get("Retry-After")
	if is == "" {
		return 0, false
	}
	if seconds, err := strconv.Atoi(is); err == nil && seconds >= 0 {
		return min(time.Duration(seconds)*time.Second, 5*time.Minute) + time.Duration(rand.Int64N(int64(time.Second))), true
	}
	if at, err := http.ParseTime(is); err == nil {
		return min(max(at.Sub(now), 0), 5*time.Minute), true
	}
	return 0, false
}

func (c *Client) once(ctx context.Context, method, path string, text []byte, headers map[string]string) (int, http.Header, []byte, error) {
	var body io.Reader
	if text != nil {
		body = bytes.NewReader(text)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, body)
	if err != nil {
		return 0, nil, nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "terraform-provider-nexgile/"+c.version)
	if text != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := c.http.Do(req)
	if err != nil {
		return 0, nil, nil, err
	}
	defer res.Body.Close()
	answer, err := io.ReadAll(io.LimitReader(res.Body, 64<<20))
	return res.StatusCode, res.Header, answer, err
}

func refusal(status int, header http.Header, answer []byte) error {
	r := &Refusal{Status: status, RequestID: header.Get("X-Request-Id")}
	var said struct {
		Error struct {
			Code      string          `json:"code"`
			Message   string          `json:"message"`
			RequestID string          `json:"requestId"`
			Details   json.RawMessage `json:"details"`
		} `json:"error"`
	}
	if json.Unmarshal(answer, &said) != nil || said.Error.Code == "" {
		if status >= 300 && status < 400 {
			r.Message = "the address sends to " + header.Get("Location") + ". Give the address of the platform itself"
		} else {
			r.Message = fmt.Sprintf("an answer that is none of the platform (%d %s). Is the address right?", status, http.StatusText(status))
		}
		return r
	}
	r.Code, r.Message = said.Error.Code, said.Error.Message
	if said.Error.RequestID != "" {
		r.RequestID = said.Error.RequestID
	}
	if json.Unmarshal(said.Error.Details, &r.Fields) != nil {
		r.Fields = nil
		_ = json.Unmarshal(said.Error.Details, &r.Details)
	}
	return r
}

// Kinds says which kinds the platform has, and which of them are switched on.
func (c *Client) Kinds(ctx context.Context) ([]KindInfo, error) {
	path, err := c.config(ctx, "")
	if err != nil {
		return nil, err
	}
	var is struct {
		Kinds []KindInfo `json:"kinds"`
	}
	if err := c.send(ctx, http.MethodGet, path, nil, nil, &is); err != nil {
		return nil, err
	}
	return is.Kinds, nil
}

// IsOff says whether the organisation has the part of the platform with this kind switched off. It asks once.
func (c *Client) IsOff(ctx context.Context, kind string) (bool, error) {
	c.offMu.Lock()
	defer c.offMu.Unlock()
	if c.off == nil {
		infos, err := c.Kinds(ctx)
		if err != nil {
			return false, err
		}
		c.off = map[string]bool{}
		for _, info := range infos {
			c.off[info.Kind] = !info.IsOn
		}
	}
	return c.off[kind], nil
}

func (c *Client) held(kind string) *held {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.lists[kind] == nil {
		c.lists[kind] = &held{}
	}
	return c.lists[kind]
}

// Forget the list of a kind: something of it was written.
func (c *Client) Forget(kind string) {
	h := c.held(kind)
	h.mu.Lock()
	h.items, h.byID, h.at = nil, nil, time.Time{}
	h.mu.Unlock()
}

// Claim says that a resource stands for this setting, and whether it is the first one of this run that does.
func (c *Client) Claim(kind, id string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	was := c.claimed[kind+"/"+id]
	c.claimed[kind+"/"+id] = true
	return !was
}

// List gives every setting of a kind. Whoever asks for the same kind meanwhile waits for the same answer.
func (c *Client) List(ctx context.Context, kind string) ([]*Item, error) {
	h := c.held(kind)
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.items != nil && c.Now().Sub(h.at) < ListFor {
		return h.items, nil
	}
	path, err := c.config(ctx, "/"+kind)
	if err != nil {
		return nil, err
	}
	at, items, cursor := c.Now(), []*Item{}, ""
	for {
		var page struct {
			Items      []*Item `json:"items"`
			NextCursor *string `json:"nextCursor"`
		}
		if err := c.send(ctx, http.MethodGet, path+cursor, nil, nil, &page); err != nil {
			return nil, unknown(kind, err)
		}
		items = append(items, page.Items...)
		if page.NextCursor == nil {
			break
		}
		cursor = "?cursor=" + url.QueryEscape(*page.NextCursor)
	}
	h.items, h.at, h.byID = items, at, make(map[string]*Item, len(items))
	for _, item := range items {
		h.byID[item.ID] = item
	}
	return items, nil
}

// unknown says what is wrong when the platform has no such kind of setting at all: it is older than this provider.
func unknown(kind string, err error) error {
	var r *Refusal
	if !errors.As(err, &r) || r.Code == "" {
		return err
	}
	isKind := slices.ContainsFunc(r.Fields, func(f FieldProblem) bool { return f.Path == "kind" || strings.HasSuffix(f.Path, ".kind") })
	if r.Status != http.StatusNotFound && !isKind {
		return err
	}
	return fmt.Errorf("the platform knows nothing of `%s`. It is older than this provider: take a version of the provider of its time, or bring the platform up to date. Or the organisation is another one: the platform says %q", kind, r.Message)
}

// Find reads one setting, from the list of its kind where that was read a moment ago. Nil: there is none.
func (c *Client) Find(ctx context.Context, kind, id string) (*Item, error) {
	if _, err := c.List(ctx, kind); err != nil {
		return nil, err
	}
	h := c.held(kind)
	h.mu.Lock()
	item := h.byID[id]
	h.mu.Unlock()
	if item != nil {
		return item, nil
	}
	// a list that is read while others write may miss one: only this answer says that it is gone
	return c.Get(ctx, kind, id)
}

// Get reads one setting from the platform. Nil: there is none.
func (c *Client) Get(ctx context.Context, kind, id string) (*Item, error) {
	path, err := c.config(ctx, "/"+kind+"/"+url.PathEscape(id))
	if err != nil {
		return nil, err
	}
	item := &Item{}
	if err := c.send(ctx, http.MethodGet, path, nil, nil, item); err != nil {
		if Is(err, http.StatusNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return item, nil
}

type written struct {
	Value         map[string]any `json:"value"`
	ManagedByCode bool           `json:"managedByCode"`
}

// Create makes one.
func (c *Client) Create(ctx context.Context, kind string, value map[string]any) (*Item, error) {
	path, err := c.config(ctx, "/"+kind)
	if err != nil {
		return nil, err
	}
	defer c.Forget(kind)
	item := &Item{}
	if err := c.send(ctx, http.MethodPost, path, written{value, true}, nil, item); err != nil {
		return nil, err
	}
	return item, nil
}

// Change changes the fields that are given, when the setting is still the one with this etag. `kept`: the page says that it is kept in code.
func (c *Client) Change(ctx context.Context, kind, id string, value map[string]any, etag string, kept bool) (*Item, error) {
	path, err := c.config(ctx, "/"+kind+"/"+url.PathEscape(id))
	if err != nil {
		return nil, err
	}
	defer c.Forget(kind)
	item := &Item{}
	if err := c.send(ctx, http.MethodPatch, path, written{value, kept}, map[string]string{"If-Match": etag}, item); err != nil {
		return nil, err
	}
	return item, nil
}

// Delete deletes one, whatever it is by now. That there is none any more is what was wanted.
func (c *Client) Delete(ctx context.Context, kind, id string) error {
	path, err := c.config(ctx, "/"+kind+"/"+url.PathEscape(id))
	if err != nil {
		return err
	}
	defer c.Forget(kind)
	if err := c.send(ctx, http.MethodDelete, path, nil, map[string]string{"If-Match": "*"}, nil); err != nil && !Is(err, http.StatusNotFound) {
		return err
	}
	return nil
}
