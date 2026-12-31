package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWhatAWorkspaceDoesNotAllow(t *testing.T) {
	const create, exec, volume = "/v1.52/containers/create", "/v1.52/containers/x/exec", "/volumes/create"
	for _, c := range []struct{ path, body, says string }{
		{create, `{"HostConfig":{"Privileged":true}}`, "--privileged"},
		{create, `{"hostconfig":{"privileged":true}}`, "--privileged"},
		{create, `{"HostConfig":{"PidMode":"host"}}`, "--pid=host"},
		{create, `{"HostConfig":{"Devices":[{"PathOnHost":"/dev/sda"}]}}`, "--device"},
		{create, `{"HostConfig":{"DeviceCgroupRules":["a *:* rwm"]}}`, "--device"},
		{create, `{"HostConfig":{"CapAdd":["NET_ADMIN","cap_sys_admin"]}}`, "--cap-add=cap_sys_admin"},
		{create, `{"HostConfig":{"CapAdd":["ALL"]}}`, "--cap-add=ALL"},
		{create, `{"HostConfig":{"CapAdd":["DAC_READ_SEARCH"]}}`, "--cap-add=DAC_READ_SEARCH"},
		{create, `{"HostConfig":{"MaskedPaths":[],"ReadonlyPaths":[]}}`, "systempaths"},
		{create, `{"HostConfig":{"Binds":["/:/host"]}}`, "a mount of /."},
		{create, `{"HostConfig":{"Binds":["/data/..:/host:ro"]}}`, "a mount of /."},
		{create, `{"HostConfig":{"Binds":["/proc/1:/x"]}}`, "a mount of /proc/1"},
		{create, `{"HostConfig":{"Binds":["/run:/x"]}}`, "a mount of /run"},
		{create, `{"HostConfig":{"Binds":["/tmp/a:/x"]}}`, "a /tmp of its own"},
		{create, `{"HostConfig":{"Mounts":[{"Type":"bind","Source":"/sys","Target":"/x"}]}}`, "a mount of /sys"},
		{create, `{"HostConfig":{"Mounts":[{"Type":"volume","VolumeOptions":{"DriverConfig":{"Options":{"type":"none","o":"bind","device":"/"}}}}]}}`, "a mount of /"},
		{exec, `{"Privileged":true,"Cmd":["sh"]}`, "docker exec --privileged"},
		{volume, `{"Driver":"local","DriverOpts":{"type":"none","o":"bind","device":"/dev"}}`, "a mount of /dev"},
		{"/v1.52/swarm/init", `{}`, "swarm"},
		{"/services/create", `{}`, "swarm"},
		{"/plugins/pull", `{}`, "swarm"},

		{create, `{"Image":"postgres","HostConfig":{"NetworkMode":"host","CapAdd":["NET_ADMIN","SYS_PTRACE"],"MaskedPaths":null}}`, ""},
		{create, `{"HostConfig":{"Binds":["/data/workspace/app:/app","named:/var/lib","/var/run/docker.sock:/var/run/docker.sock","` + "/run/docker.sock" + `:/s"]}}`, ""},
		{create, `{"HostConfig":{"Binds":["/data/workspace/not-yet-there:/app"]}}`, ""},
		{create, `{"HostConfig":{"Mounts":[{"Type":"tmpfs","Target":"/x"},{"Type":"volume","Source":"v","Target":"/y"}]}}`, ""},
		{create, `not json`, ""},
		{exec, `{"Cmd":["sh"]}`, ""},
		{volume, `{"DriverOpts":{"type":"tmpfs","device":"tmpfs"}}`, ""},
		{volume, `{}`, ""},
	} {
		rule := ruleFor(c.path)
		if rule == nil {
			t.Fatalf("no rule for %s", c.path)
		}
		got := rule([]byte(c.body))
		if c.says == "" && got != "" || !strings.Contains(got, c.says) {
			t.Errorf("%s %s: %q, not %q", c.path, c.body, got, c.says)
		}
		if c.says != "" && !strings.HasSuffix(got, seeGuide) {
			t.Errorf("%s %s: %q names no guide", c.path, c.body, got)
		}
	}
	for _, path := range []string{"/v1.52/containers/json", "/containers/x/start", "/images/create", "/_ping", "/build"} {
		if ruleFor(path) != nil {
			t.Errorf("a rule for %s", path)
		}
	}
}

func TestLinksAreFollowed(t *testing.T) {
	// Outside /tmp, which has a sentence of its own
	home, err := os.MkdirTemp(".", "links-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(home)
	home, _ = filepath.Abs(home)
	hidden := filepath.Join(home, "containers")
	if err := os.Mkdir(hidden, 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv(hideVariable, hidden)
	for name, c := range map[string]struct{ to, says string }{
		"proc": {"/proc", "a mount of /proc"}, "root": {"/", "a mount of /."}, "disk": {hidden, "a mount of " + hidden}, "own": {home, ""}, "gone": {home + "/nothing", ""},
	} {
		link := filepath.Join(home, name)
		if err := os.Symlink(c.to, link); err != nil {
			t.Fatal(err)
		}
		if got := folderRule(link); c.says == "" && got != "" || !strings.Contains(got, c.says) {
			t.Errorf("a link to %s: %q, not %q", c.to, got, c.says)
		}
	}
	if got := folderRule(hidden + "/docker.img"); !strings.Contains(got, "a mount of "+hidden) {
		t.Errorf("the disk itself: %q", got)
	}
}

func TestNoRoom(t *testing.T) {
	const gb = 1 << 30
	for _, c := range []struct {
		path string
		room room
		says string
	}{
		{"/v1.52/images/create", room{workspace: gb - 1, docker: 5 * gb}, "The disk of the workspace is almost full: 1023 MB"},
		{"/build", room{workspace: gb, docker: 100 << 20}, "Docker's part of the workspace's disk is full: 100 MB"},
		{"/containers/create", room{workspace: gb, docker: gb}, ""},
		{"/containers/create", room{workspace: -1, docker: -1}, ""},
		// What makes room goes on
		{"/images/prune", room{}, ""},
		{"/containers/x/start", room{}, ""},
	} {
		got := noRoom(c.path, c.room)
		if c.says == "" && got != "" || !strings.HasPrefix(got, c.says) {
			t.Errorf("%s %+v: %q", c.path, c.room, got)
		}
	}
}
