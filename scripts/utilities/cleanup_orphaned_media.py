# AttendSure Scripts - Orphaned Uploaded Media Cleanup Utility
# File: D:\AttendSure\scripts\utilities\cleanup_orphaned_media.py

r"""
AttendSure - Orphaned Uploaded Media Scanner & Cleanup Utility

Finds uploaded files inside `backend/media/` that are no longer referenced by any
student portrait, teacher portrait, school letterhead logo, or exit pass attachment.

Examples:
  # Preview orphaned files without deleting anything (default safe mode):
  .\backend\venv\Scripts\python.exe scripts\utilities\cleanup_orphaned_media.py --dry-run

  # Delete confirmed orphaned files:
  .\backend\venv\Scripts\python.exe scripts\utilities\cleanup_orphaned_media.py --delete
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from _bootstrap import setup_django

setup_django()

from django.conf import settings
from common.media_cleanup import (
    collect_referenced_media_paths,
    is_protected_media_path,
)


def _format_bytes(num_bytes: int) -> str:
    size = float(num_bytes)
    for unit in ("B", "KB", "MB", "GB"):
        if size < 1024.0 or unit == "GB":
            return f"{size:.1f} {unit}" if unit != "B" else f"{int(size)} B"
        size /= 1024.0
    return f"{num_bytes} B"


def scan_orphaned_media(
    *,
    media_root: Path | None = None,
    subdir: str | None = None,
    delete: bool = False,
) -> dict:
    root = (media_root or Path(settings.MEDIA_ROOT)).resolve()
    scan_root = root
    if subdir:
        clean_sub = subdir.strip().strip("/\\")
        candidate_sub = (root / clean_sub).resolve()
        if not candidate_sub.is_relative_to(root):
            raise ValueError("Subdirectory must stay strictly inside MEDIA_ROOT.")
        scan_root = candidate_sub

    referenced = collect_referenced_media_paths()
    scanned_count = 0
    protected_count = 0
    referenced_count = 0
    orphaned_files: list[tuple[Path, str, int]] = []

    if scan_root.exists() and scan_root.is_dir():
        for dirpath, _dirnames, filenames in os.walk(scan_root, followlinks=False):
            current_dir = Path(dirpath)
            for filename in sorted(filenames):
                full_path = current_dir / filename
                if full_path.is_symlink():
                    protected_count += 1
                    continue
                try:
                    resolved = full_path.resolve()
                except OSError:
                    protected_count += 1
                    continue
                if resolved == root or not resolved.is_relative_to(root) or not resolved.is_file():
                    protected_count += 1
                    continue

                rel_posix = resolved.relative_to(root).as_posix()
                scanned_count += 1

                if is_protected_media_path(rel_posix):
                    protected_count += 1
                    continue
                if rel_posix in referenced:
                    referenced_count += 1
                    continue

                try:
                    size_bytes = resolved.stat().st_size
                except OSError:
                    size_bytes = 0
                orphaned_files.append((resolved, rel_posix, size_bytes))

    deleted_count = 0
    deleted_bytes = 0
    errors: list[str] = []

    if delete:
        for resolved, rel_posix, size_bytes in orphaned_files:
            try:
                os.unlink(resolved)
                deleted_count += 1
                deleted_bytes += size_bytes
            except OSError as exc:
                errors.append(f"{rel_posix}: {exc}")

    return {
        "media_root": str(root),
        "scanned_count": scanned_count,
        "referenced_count": referenced_count,
        "protected_count": protected_count,
        "orphaned_count": len(orphaned_files),
        "orphaned_bytes": sum(item[2] for item in orphaned_files),
        "orphaned_paths": [item[1] for item in orphaned_files],
        "deleted_count": deleted_count,
        "deleted_bytes": deleted_bytes,
        "errors": errors,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Find and optionally remove orphaned uploaded files in backend/media/."
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--dry-run",
        action="store_true",
        help="List orphaned files without deleting anything (default).",
    )
    mode.add_argument(
        "--delete",
        action="store_true",
        help="Permanently delete confirmed orphaned files inside MEDIA_ROOT.",
    )
    parser.add_argument(
        "--subdir",
        default=None,
        help="Optional subfolder inside backend/media/ to scan (for example: students, teachers, school_logos, exit_passes).",
    )
    args = parser.parse_args(argv)

    do_delete = bool(args.delete)
    summary = scan_orphaned_media(subdir=args.subdir, delete=do_delete)

    mode_label = "DELETE" if do_delete else "DRY-RUN"
    print("=" * 72)
    print(f"ATTENDSURE ORPHANED MEDIA CLEANUP ({mode_label})")
    print("=" * 72)
    print(f"Media root       : {summary['media_root']}")
    print(f"Files scanned    : {summary['scanned_count']}")
    print(f"Active DB files  : {summary['referenced_count']}")
    print(f"Protected files  : {summary['protected_count']}")
    print(f"Orphaned files   : {summary['orphaned_count']} ({_format_bytes(summary['orphaned_bytes'])})")

    if summary["orphaned_paths"]:
        print("-" * 72)
        for rel_path in summary["orphaned_paths"][:50]:
            prefix = "[DELETED]" if do_delete else "[ORPHAN] "
            print(f"  {prefix} {rel_path}")
        extra = len(summary["orphaned_paths"]) - 50
        if extra > 0:
            print(f"  ... and {extra} more orphaned file(s).")

    if do_delete:
        print("-" * 72)
        print(
            f"Deleted {summary['deleted_count']} file(s), freed {_format_bytes(summary['deleted_bytes'])}."
        )
    else:
        print("-" * 72)
        print("Dry-run complete. Re-run with --delete to remove the orphaned files above.")

    if summary["errors"]:
        print("Errors encountered:")
        for err in summary["errors"]:
            print(f"  - {err}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
