from __future__ import annotations

import os
import platform
import shutil
import subprocess
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[5]
BIN_DIR = REPO_ROOT / "apps" / "electron" / "resources" / "bin"
SCRIPTS_DIR = REPO_ROOT / "packages" / "agent-resources" / "resources" / "scripts"


def resolve_platform_key() -> str:
    sys_name = platform.system().lower()
    machine = platform.machine().lower()

    if machine in ("x86_64", "amd64"):
        arch = "x64"
    elif machine in ("arm64", "aarch64"):
        arch = "arm64"
    else:
        arch = machine

    if sys_name.startswith("darwin"):
        os_key = "darwin"
    elif sys_name.startswith("linux"):
        os_key = "linux"
    elif sys_name.startswith("windows"):
        os_key = "win32"
    else:
        os_key = os.name

    return f"{os_key}-{arch}"


def resolve_uv_binary() -> Path:
    platform_key = resolve_platform_key()
    uv_name = "uv.exe" if os.name == "nt" else "uv"
    bundled = BIN_DIR / platform_key / uv_name
    if bundled.exists():
        return bundled

    fallback = shutil.which("uv")
    if fallback:
        return Path(fallback)

    raise FileNotFoundError(f"No bundled uv at {bundled} and no uv on PATH")


def resolve_wrapper(tool_name: str) -> Path:
    wrapper = BIN_DIR / (f"{tool_name}.cmd" if os.name == "nt" else tool_name)
    if not wrapper.exists():
        raise FileNotFoundError(f"{tool_name} wrapper not found: {wrapper}")
    return wrapper


def build_env() -> dict[str, str]:
    uv = resolve_uv_binary()
    env = dict(os.environ)
    env["NEXGILE_UV"] = str(uv)
    env["NEXGILE_SCRIPTS"] = str(SCRIPTS_DIR)
    env["PATH"] = os.pathsep.join([
        str(BIN_DIR),
        str(uv.parent),
        env.get("PATH", ""),
    ])
    return env


def run_tool(tool_name: str, *args: str, env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    if env is None:
        env = build_env()
    wrapper = resolve_wrapper(tool_name)
    return subprocess.run(
        [str(wrapper), *args],
        cwd=REPO_ROOT,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


def run_python_with(packages: list[str], code: str, *args: str, env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    """Run a Python snippet in a uv-managed environment that has `packages` installed.

    Lets tests inspect tool output with real libraries (e.g. openpyxl) without
    depending on what the system Python has installed.
    """
    if env is None:
        env = build_env()
    cmd = [env["NEXGILE_UV"], "run", "--quiet", "--no-project", "--python", "3.12"]
    for package in packages:
        cmd += ["--with", package]
    cmd += ["python", "-c", code, *args]
    return subprocess.run(cmd, cwd=REPO_ROOT, env=env, capture_output=True, text=True, check=False)
