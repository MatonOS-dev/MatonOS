#!/usr/bin/env python3
"""Fast static checks for MatonOS' device tree and ODM bundle."""

from __future__ import annotations

import os
import re
import shlex
import subprocess
import sys
from pathlib import Path


DEVICE = Path(__file__).resolve().parents[1]
AOSP = DEVICE.parents[2]
ERRORS: list[str] = []
GENERATED_DIRS = ("build", "out", "prebuilt", "node_modules", ".gradle", ".cxx")
# Written by tools/build.sh steps that run after preflight (build-pipewire,
# build-native, build-bundle's bootanim generator); build-bundle.sh still
# fails on a missing input at use time.
BUILD_STEP_OUTPUTS = ("buildinfra/native-built/", "bootanim/out/", "audio/pipewire-hal/prebuilt/")


def build_step_output(path: Path) -> bool:
    rel = path.resolve().relative_to(DEVICE.resolve()).as_posix() if path.resolve().is_relative_to(DEVICE.resolve()) else ""
    return rel.startswith(BUILD_STEP_OUTPUTS)


def error(path: Path | str, message: str) -> None:
    try:
        shown = Path(path).relative_to(DEVICE)
    except (ValueError, TypeError):
        shown = path
    ERRORS.append(f"{shown}: {message}")


def files(root: Path, patterns: tuple[str, ...], *, prune: tuple[str, ...] = ()) -> list[Path]:
    found: list[Path] = []
    for current, dirs, names in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d not in prune and not d.startswith(".git"))
        for name in names:
            if any(Path(name).match(p) for p in patterns):
                found.append(Path(current, name))
    return found


def strip_comments(source: str) -> str:
    # Keep quoted strings intact while removing both Soong comment forms.
    token = re.compile(r'("(?:\\.|[^"\\])*"|/\*.*?\*/|//[^\n]*)', re.S)
    return token.sub(lambda m: m.group(0) if m.group(0).startswith('"') else " " * len(m.group(0)), source)


def module_blocks(source: str):
    clean = strip_comments(source)
    starts = re.finditer(r"(?m)^\s*([A-Za-z_][A-Za-z0-9_]*)\s*\{", clean)
    for match in starts:
        depth = 1
        pos = match.end()
        quote = False
        escaped = False
        while pos < len(clean) and depth:
            char = clean[pos]
            if quote:
                if escaped:
                    escaped = False
                elif char == "\\":
                    escaped = True
                elif char == '"':
                    quote = False
            elif char == '"':
                quote = True
            elif char == "{":
                depth += 1
            elif char == "}":
                depth -= 1
            pos += 1
        if depth == 0:
            yield match.group(1), clean[match.end():pos - 1]


def string_property(block: str, name: str) -> str | None:
    match = re.search(rf"(?m)^\s*{re.escape(name)}\s*:\s*\"([^\"]*)\"", block)
    return match.group(1) if match else None


def check_product_makefiles() -> None:
    for path in files(DEVICE, ("*.mk",), prune=GENERATED_DIRS):
        lines = path.read_text(errors="replace").splitlines()
        logical_lines: list[tuple[int, str]] = []
        pending = ""
        start = 1
        for lineno, line in enumerate(lines, 1):
            if not pending:
                start = lineno
            piece = re.sub(r"#.*$", "", line).rstrip()
            if piece.endswith("\\"):
                pending += piece[:-1] + " "
                continue
            logical_lines.append((start, pending + piece))
            pending = ""
        if pending:
            logical_lines.append((start, pending))

        for lineno, line in logical_lines:
            clean = re.sub(r"#.*$", "", line).strip()
            if not clean:
                continue
            # PRODUCT_PACKAGES from this device tree must only name local modules.
            if "PRODUCT_PACKAGES" in clean and re.search(r"\b(?:lib[a-zA-Z0-9_.+-]+|lib32_[A-Za-z0-9_.+-]+)\b", clean):
                # Local module names are checked against module declarations below;
                # AOSP lib modules are never valid here because they also install
                # their system variant. Exempt modules owned by this device tree.
                values = re.sub(r".*?\+=", "", clean).strip()
                for module in re.findall(r"\b(?:lib[a-zA-Z0-9_.+-]+|lib32_[A-Za-z0-9_.+-]+)\b", values):
                    if module not in LOCAL_MODULES and module not in VENDOR_ONLY_AOSP_LIBS:
                        error(path, f"line {lineno}: PRODUCT_PACKAGES names library {module!r}; device packages must not pull AOSP /system libraries")

            if "PRODUCT_COPY_FILES" in clean and "+=" in clean:
                rhs = clean.split("+=", 1)[1]
                # Dynamic firmware/Mesa globs use nested $(shell)/$(foreach)
                # calls whose whitespace is Make syntax, not a destination
                # path. Static copy rows below are checked token by token.
                if "$(shell" in rhs or "$(foreach" in rhs:
                    continue
                for item in rhs.split():
                    if ":" not in item:
                        # Make variables/functions may expand to file pairs at
                        # build time. A literal token here is usually one half
                        # of a path accidentally split by an embedded space.
                        if "$" not in item:
                            error(path, f"line {lineno}: malformed PRODUCT_COPY_FILES entry (possible space in path): {item!r}")
                        continue
                    source, destination = item.split(":", 1)
                    if " " in source or " " in destination:
                        error(path, f"line {lineno}: PRODUCT_COPY_FILES path contains spaces: {item!r}")
                    if re.search(r"(?:^|/)vintf/.*\.xml$|(?:^|/)manifest/.*\.xml$", destination) or re.search(r"(?:^|/)vintf/.*\.xml$|(?:^|/)manifest/.*\.xml$", source):
                        error(path, f"line {lineno}: VINTF XML must not use PRODUCT_COPY_FILES: {item!r}; use the ODM bundle or DEVICE_MANIFEST_FILE")


def gradle_staged_apks() -> set[str]:
    """APK names tools/build-apps.sh stages into buildinfra/apps-built (after preflight)."""
    listing = DEVICE / "buildinfra" / "apps" / "apps.list"
    names = set()
    for line in listing.read_text().splitlines():
        fields = line.split("\t")
        if len(fields) == 4 and not line.startswith("#"):
            names.add(fields[3].strip())
    return names


def check_android_bp() -> None:
    for path in files(DEVICE, ("Android.bp",), prune=GENERATED_DIRS):
        source = path.read_text(errors="replace")
        for module_type, block in module_blocks(source):
            name = string_property(block, "name") or "<unnamed>"
            if module_type in ("android_app", "android_app_import"):
                partitioned = any(re.search(rf"(?m)^\s*{prop}\s*:\s*true\b", block) for prop in ("vendor", "system_ext_specific", "product_specific", "soc_specific", "device_specific"))
                if not partitioned:
                    error(path, f"{module_type} {name} has no non-/system partition flag")
            if module_type == "android_app_import":
                if re.search(r'(?m)^\s*certificate\s*:\s*"PRESIGNED"', block):
                    error(path, f"android_app_import {name} sets certificate: \"PRESIGNED\"; use preprocessed: true for byte-preserved prebuilts")
                apk = string_property(block, "apk")
                if apk and apk.startswith("apps-built/") and apk.removeprefix("apps-built/") in gradle_staged_apks():
                    pass  # staged later in the same build by tools/build-apps.sh
                elif apk and not (path.parent / apk).is_file():
                    error(path, f"android_app_import {name} apk is missing: {apk}")
            # Check literal src/srcs files for prebuilt module declarations.
            if module_type.startswith("prebuilt_") or "prebuilt" in module_type:
                for prop in ("src", "apk"):
                    value = string_property(block, prop)
                    if value and not value.startswith(":") and not (path.parent / value).is_file():
                        error(path, f"{module_type} {name} {prop} is missing: {value}")
                srcs = re.search(r"(?m)^\s*srcs\s*:\s*\[([^\]]*)\]", block, re.S)
                if srcs:
                    for value in re.findall(r'"([^\"]+)"', srcs.group(1)):
                        if not any(c in value for c in "*?") and not (path.parent / value).is_file() and not build_step_output(path.parent / value):
                            error(path, f"{module_type} {name} srcs file is missing: {value}")


def check_local_modules() -> None:
    global LOCAL_MODULES
    LOCAL_MODULES = set()
    for path in files(DEVICE, ("Android.bp",), prune=GENERATED_DIRS):
        for _, block in module_blocks(path.read_text(errors="replace")):
            name = string_property(block, "name")
            if name:
                LOCAL_MODULES.add(name)


def check_bundle_registry() -> None:
    registry = DEVICE / "bundle/contents.list"
    if not registry.is_file():
        error(registry, "ODM bundle registry is missing")
        return
    for lineno, line in enumerate(registry.read_text(errors="replace").splitlines(), 1):
        try:
            fields = shlex.split(line, comments=True)
        except ValueError as exc:
            error(registry, f"line {lineno}: cannot parse registry row: {exc}")
            continue
        if not fields:
            continue
        kind = fields[0]
        if kind in ("file", "tree") and len(fields) == 3:
            source = DEVICE / fields[1]
            expected = source.is_file() if kind == "file" else source.is_dir()
            if not expected and not build_step_output(source):
                error(registry, f"line {lineno}: {kind} source is missing: {fields[1]}")
        elif kind == "prop" and len(fields) == 2 and "=" in fields[1]:
            continue
        else:
            error(registry, f"line {lineno}: invalid bundle row: {' '.join(fields)}")


# User-approved exceptions to the zero-patches rule (CLAUDE.md), by path
# relative to patches/. Each needs an explicit user decision.
# AOSP libraries that are vendor: true only (no /system variant), so naming
# them in PRODUCT_PACKAGES installs nothing on /system. AIDL audio effects
# (aidlaudioeffectservice_defaults), installed to /vendor/lib64/soundfx.
VENDOR_ONLY_AOSP_LIBS = {
    "libbundleaidl", "libdownmixaidl", "libdynamicsprocessingaidl",
    "libhapticgeneratoraidl", "libloudnessenhanceraidl", "libpreprocessingaidl",
    "libreverbaidl", "libvisualizeraidl",
}

APPROVED_PATCHES = {
    # 2026-11-16: user-approved vold patch series: external drives with Linux
    # filesystems (ext*/btrfs/xfs/f2fs/ntfs3/hfsplus/udf/iso9660, idmapped).
    "system/vold/0001-Add-Linux-filesystems-to-public-volumes.patch",
    # 2026-11-16: user-approved layout work (ESP|SYSTEM image files|USER):
    # first-stage maps image files from maton_system via libfiemap.
    "system/core/0001-map-file-backed-system-images.patch",
    "system/fs/fs_mgr/0001-persist-any-by-name-block-device.patch",
    # 2026-11-15: user-approved ("The launcher3 change is approved"): taskbar
    # slot hosting the Linux status tray pill (org.matonos.tray).
    "packages/apps/Launcher3/0001-linux-status-tray.patch",
    # 2026-11-29: covered by the 2026-11-16 Launcher3 patch-series approval; sole
    # fix for the taskbar all-apps NPE (shared static TaskbarUIController.DEFAULT).
    "packages/apps/Launcher3/0002-taskbar-allapps-default-npe.patch",
    # 2026-09-26: small upstreamable fix for an obvious AOSP bug.
    "frameworks/base/0001-SystemUI-hide-unified-battery-without-battery.patch",
    # 2026-09-27: user-approved GMS-replacement support (microG, NOTES.md v3).
    "frameworks/base/0002-microg-signature-spoofing.patch",
    "frameworks/base/0003-pinned-gms-update.patch",
    # 2026-11-22: user-approved ("1-> yes"): WM Shell optional caption-provider hook
    # (caption app via MatonSystemUI; maximize = desktop immersive).
    "frameworks/base/0004-WM-Shell-add-optional-desktop-caption-provider-hook.patch",
    # 2026-09-30: small upstreamable fix for an obvious AOSP bug (Bluetooth HAL
    # missing `return` after UNABLE_TO_OPEN_INTERFACE); stops a crash loop with
    # no controller.
    "hardware/interfaces/0001-bluetooth-hci-return-when-opens-fail.patch",
    # 2026-10-12: user-approved ("we can add it to the bionic lists"): app
    # seccomp allowlist gains futex_waitv/futex2, rseq and robust lists, which
    # bionic merely never listed (no blocklist entry) and Linux apps need.
    "bionic/0001-seccomp-allow-futex2-futex_waitv-rseq-robust-lists-for-apps.patch",
    # 2026-10-23: small upstreamable fix for an obvious AOSP bug (user-approved):
    # Soong's Rust maps the sandybridge arch variant to target-cpu=sandybridge
    # (AVX) while C/C++ uses -march=corei7; makes Rust match (x86-64-v2 baseline).
    "build/soong/0001-rust-build-the-sandybridge-variant-for-corei7-x86-64.patch",
    "build/soong/0002-rust-build-the-x86-sandybridge-variant-for-corei7.patch",
    # 2026-12-01: covered by the 2026-11-25 pre-approval (AOSP patch only if it is
    # the sole way): webrtc_defaults put -mavx2 -mfma on every x86 TU, so plain
    # functions SIGILL on x86-64-v2; Soong cannot drop a defaults flag from the
    # device tree. AVX2 flags move to the three *_avx2 kernel targets.
    "external/webrtc/0001-x86-avx2-flags-only-on-avx2-kernels.patch",
}


def check_patches() -> None:
    root = DEVICE / "patches"
    if root.exists():
        for path in root.rglob("*"):
            if path.is_file() and str(path.relative_to(root)) not in APPROVED_PATCHES:
                error(path, "AOSP patches are disabled by the zero-patches rule; retire or move this file out of patches/ (or record a user-approved exception in APPROVED_PATCHES)")


def check_installed_fstabs() -> None:
    source = DEVICE / "fstab.pc_x86_64"
    variants = {"ssd": "f2fs", "hdd": "ext4"}

    def active_lines(path: Path) -> list[str]:
        return [line.strip() for line in path.read_text().splitlines()
                if line.strip() and not line.lstrip().startswith("#")]

    baseline = active_lines(source)
    baseline_data = [line for line in baseline if len(line.split()) > 1 and line.split()[1] == "/data"]
    if len(baseline_data) != 2:
        error(source, "expected exactly the f2fs and ext4 /data source entries")
        return
    for suffix, filesystem in variants.items():
        path = DEVICE / f"fstab.pc_x86_64.{suffix}"
        if not path.is_file():
            error(path, "missing installed filesystem-specific fstab")
            continue
        actual = active_lines(path)
        data = [line for line in actual if len(line.split()) > 1 and line.split()[1] == "/data"]
        if len(data) != 1 or data[0].split()[2] != filesystem:
            error(path, f"expected exactly one /data entry with filesystem {filesystem}")
            continue
        selected = next(line for line in baseline_data if line.split()[2] == filesystem)
        if data[0] != selected:
            error(path, "its /data entry differs from the canonical fstab entry")
        if [line for line in actual if line.split()[1] != "/data"] != [line for line in baseline if line.split()[1] != "/data"]:
            error(path, "non-/data entries differ from fstab.pc_x86_64")
        makefile = (DEVICE / "device.mk").read_text()
        if makefile.count(f"fstab.pc_x86_64.{suffix}") < 4:
            error("device.mk", f"does not copy fstab.pc_x86_64.{suffix} into both ramdisk and vendor")

def check_bpfmt() -> None:
    bp_files = files(DEVICE, ("Android.bp",), prune=GENERATED_DIRS)
    if not bp_files:
        return
    tool = AOSP / "out/host/linux-x86/bin/bpfmt"
    if not tool.is_file():
        tool = Path("bpfmt")
    try:
        result = subprocess.run([str(tool), "-l", *map(str, bp_files)], text=True, capture_output=True, check=False)
    except OSError as exc:
        error("Android.bp", f"cannot run bpfmt -l: {exc}")
        return
    if result.returncode:
        error("Android.bp", f"bpfmt -l failed (exit {result.returncode}): {result.stderr.strip()}")
    for line in result.stdout.splitlines():
        error(line, "Android.bp is not formatted; run bpfmt -w on this file")


def main() -> int:
    global LOCAL_MODULES
    LOCAL_MODULES = set()
    checks = (
        ("local module inventory", check_local_modules),
        ("product makefiles", check_product_makefiles),
        ("Android.bp declarations", check_android_bp),
        ("ODM bundle registry", check_bundle_registry),
        ("AOSP patch allowlist", check_patches),
        ("installed userdata fstabs", check_installed_fstabs),
        ("Android.bp formatting", check_bpfmt),
    )
    print(f"Preflight: {len(checks)} checks", flush=True)
    for index, (label, check) in enumerate(checks, 1):
        print(f"Preflight [{index}/{len(checks)}]: {label}...", flush=True)
        check()
    if ERRORS:
        print(f"Preflight failed with {len(ERRORS)} issue(s):", file=sys.stderr)
        for item in ERRORS:
            print(f"  FAIL: {item}", file=sys.stderr)
        return 1
    print("Preflight passed: device modules, prebuilts, ODM registry, patches, and Android.bp formatting are clean.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
