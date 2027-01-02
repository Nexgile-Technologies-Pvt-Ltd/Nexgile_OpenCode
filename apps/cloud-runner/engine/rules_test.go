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
		{volume, `{"DriverOpts":{"type":"none","o":"ro,rbind","device":"/"}}`, "a mount of /."},
		// "bind" counts more than the type, and a path that begins nowhere begins at /
		{volume, `{"DriverOpts":{"type":"tmpfs","o":"bind","device":"/"}}`, "a mount of /."},
		{volume, `{"DriverOpts":{"type":"none","o":"bind","device":"proc"}}`, "a mount of /proc"},
		// A disk of this kind needs no folder to show the machine
		{volume, `{"DriverOpts":{"type":"proc","device":"proc"}}`, "a volume of the type proc"},
		{volume, `{"DriverOpts":{"type":"hostfs","device":"none","o":"/"}}`, "a volume of the type hostfs"},
		{volume, `{"DriverOpts":{"type":"overlay","device":"overlay","o":"lowerdir=/opt:/etc"}}`, "a volume of the type overlay"},
		{volume, `{"DriverOpts":{"type":"ext4","device":"/dev/ubda"}}`, "a volume of the type ext4"},
		{volume, `{"DriverOpts":{"type":"none","device":"/data/workspace/app"}}`, "a volume of the type none"},
		{create, `{"HostConfig":{"Mounts":[{"Type":"volume","VolumeOptions":{"DriverConfig":{"Options":{"type":"cgroup2","device":"cgroup2"}}}}]}}`, "a volume of the type cgroup2"},
		{create, `{"HostConfig":{"CgroupnsMode":"host","SecurityOpt":["writable-cgroups=true"]}}`, "writable-cgroups"},
		{"/v1.52/swarm/init", `{}`, "swarm"},
		{"/services/create", `{}`, "swarm"},
		{"/plugins/pull", `{}`, "swarm"},

		{create, `{"Image":"postgres","HostConfig":{"NetworkMode":"host","CapAdd":["NET_ADMIN","SYS_PTRACE"],"MaskedPaths":null}}`, ""},
		{create, `{"HostConfig":{"Binds":["/data/workspace/app:/app","named:/var/lib","/var/run/docker.sock:/var/run/docker.sock","` + "/run/docker.sock" + `:/s"]}}`, ""},
		{create, `{"HostConfig":{"Binds":["/data/workspace/not-yet-there:/app"]}}`, ""},
		{create, `{"HostConfig":{"Mounts":[{"Type":"tmpfs","Target":"/x"},{"Type":"volume","Source":"v","Target":"/y"}]}}`, ""},
		{create, `{"HostConfig":{"CgroupnsMode":"private","SecurityOpt":["writable-cgroups=true","seccomp=unconfined"]}}`, ""},
		{create, `{"HostConfig":{"CgroupnsMode":"host"}}`, ""},
		{exec, `{"Cmd":["sh"]}`, ""},
		{volume, `{"DriverOpts":{"type":"tmpfs","device":"tmpfs"}}`, ""},
		{volume, `{"DriverOpts":{"type":"none","o":"bind","device":"/data/workspace/app"}}`, ""},
		{volume, `{"DriverOpts":{"type":"none","o":"bind"}}`, ""},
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
	// Docker makes a folder that is not there yet, behind the link too; and `..` leads on from where the link leads
	if got := folderRule(filepath.Join(home, "proc", "new", "folder")); !strings.Contains(got, "a mount of /proc/new/folder") {
		t.Errorf("a new folder behind a link: %q", got)
	}
	if err := os.Symlink("/proc/self", filepath.Join(home, "deep")); err != nil {
		t.Fatal(err)
	}
	if got := folderRule(home + "/deep/.."); !strings.Contains(got, "a mount of /proc") {
		t.Errorf("beside a link: %q", got)
	}
	if got := folderRule(hidden + "/docker.img"); !strings.Contains(got, "a mount of "+hidden) {
		t.Errorf("the disk itself: %q", got)
	}
}

func TestKeptBack(t *testing.T) {
	const block, mb = 4096, int64(1) << 20
	gb := 1024 * mb
	for _, c := range []struct {
		what                       string
		disk, free, space, writing int64
		want                       int64
	}{
		{"room for all of it: ext4's own number", 8 * gb, 6 * gb, 9 * gb, 0, 4096},
		{"a small disk", 100 * mb, 90 * mb, 9 * gb, 0, 100 * mb / block / 50},
		{"larger than what is left beside it", 20 * gb, 18 * gb, 5 * gb, 0, (18*gb - 5*gb + 512*mb) / block},
		{"what is on its way to the disk counts", 20 * gb, 18 * gb, 5 * gb, 200 * mb, (18*gb - 5*gb + 712*mb) / block},
		{"nothing is left: nothing more can be written", 20 * gb, 18 * gb, 300 * mb, 0, 18 * gb / block},
		{"nothing is left, and Docker's disk is full", 8 * gb, 0, 0, 0, 4096},
	} {
		if got := keptBack(c.disk/block, c.free/block, block, c.space, c.writing); got != c.want {
			t.Errorf("%s: %d, not %d", c.what, got, c.want)
		}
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
