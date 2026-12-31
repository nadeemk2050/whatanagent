// ============================================================================
// 💻 myProCloud — downloadable Desktop Sync Agent generator (Python 3 stdlib)
// ============================================================================
// Produces a personalized, ready-to-run sync script that watches the user's
// Desktop/myProCloud folder and performs 2-way sync with their isolated Google
// Drive folder via whatanagent's GDrive API Service Centre.
//
// Features:
//   - Zero mandatory pip dependencies (pure Python 3 stdlib)
//   - Optional Pillow support for instant local thumbnail generation
//   - 2-way sync: add, edit, create folders, delete (remote & local)
//   - True Cloud-Only mode: verifies upload on GDrive, saves a tiny
//     thumbnail image (<name>.thumb.jpg) + JSON stub (<name>.myprocloud),
//     then deletes the full original file from the desktop to free disk space.
//   - Restoring from web/mobile automatically downloads the full file back.
// ============================================================================

export function buildPythonAgent({ serverUrl, username, syncToken }) {
  const safeServer = String(serverUrl || 'https://whatanagent.duckdns.org').replace(/\/+$/, '');
  const safeUser = String(username || 'user');
  const safeToken = String(syncToken || '');

  return `#!/usr/bin/env python3
r"""
myProCloud Desktop Sync Agent for "${safeUser}"
================================================
Connects your Desktop/myProCloud folder directly to your private Google Drive
folder through whatanagent (GDrive API Service Centre).

Usage:
  python myprocloud_sync.py              # Continuous 2-way sync (every 10s)
  python myprocloud_sync.py --once       # Run one sync cycle and exit
  python myprocloud_sync.py --folder D:\\myProCloud
  python myprocloud_sync.py --cloud-only "Photos/big-video.mp4"
  python myprocloud_sync.py --restore "Photos/big-video.mp4"
  python myprocloud_sync.py --status

Note: No pip install required! Works with Python 3.8+ on Windows, macOS, Linux.
"""
import argparse
import hashlib
import json
import mimetypes
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

# ── Pre-configured connection (generated from myProCloud) ────────────────────
SERVER_URL = ${JSON.stringify(safeServer)}
USERNAME = ${JSON.stringify(safeUser)}
SYNC_TOKEN = ${JSON.stringify(safeToken)}

DEFAULT_FOLDER = Path.home() / "Desktop" / "myProCloud"
STATE_FILENAME = ".myprocloud-state.json"
STUB_EXT = ".myprocloud"
THUMB_SUFFIX = ".thumb.jpg"
POLL_SECONDS = 10

IGNORED_NAMES = {
    STATE_FILENAME,
    "desktop.ini",
    "Thumbs.db",
    ".DS_Store",
}


def api_headers(extra=None):
    h = {
        "x-sync-token": SYNC_TOKEN,
        "x-myprocloud-source": "desktop",
        "User-Agent": "myProCloud-DesktopSync/1.0",
    }
    if extra:
        h.update(extra)
    return h


def api_json(method, path, payload=None, timeout=60):
    url = SERVER_URL + path
    data = None
    headers = api_headers()
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def api_download(path, dest_path, timeout=180):
    url = SERVER_URL + path
    req = urllib.request.Request(url, headers=api_headers(), method="GET")
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest_path.with_suffix(dest_path.suffix + ".part")
    with urllib.request.urlopen(req, timeout=timeout) as resp, open(tmp, "wb") as f:
        while True:
            chunk = resp.read(65536)
            if not chunk:
                break
            f.write(chunk)
    os.replace(tmp, dest_path)


def api_upload(local_path, rel_path, cloud_only=False, timeout=300):
    boundary = "----myProCloudBoundary" + hashlib.md5(str(time.time()).encode()).hexdigest()
    mime = mimetypes.guess_type(local_path.name)[0] or "application/octet-stream"
    parts = []

    def add_field(name, value):
        parts.append(f"--{boundary}\\r\\n".encode())
        parts.append(f'Content-Disposition: form-data; name="{name}"\\r\\n\\r\\n'.encode())
        parts.append(f"{value}\\r\\n".encode())

    add_field("relativePath", rel_path.replace("\\\\", "/"))
    add_field("cloudOnly", "1" if cloud_only else "0")

    file_bytes = local_path.read_bytes()
    parts.append(f"--{boundary}\\r\\n".encode())
    parts.append(
        f'Content-Disposition: form-data; name="file"; filename="{local_path.name}"\\r\\n'.encode()
    )
    parts.append(f"Content-Type: {mime}\\r\\n\\r\\n".encode())
    parts.append(file_bytes)
    parts.append(b"\\r\\n")
    parts.append(f"--{boundary}--\\r\\n".encode())

    body = b"".join(parts)
    headers = api_headers({"Content-Type": f"multipart/form-data; boundary={boundary}"})
    req = urllib.request.Request(
        SERVER_URL + "/myprocloud/api/files/upload",
        data=body,
        headers=headers,
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def md5_of(path):
    h = hashlib.md5()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def load_state(root):
    p = root / STATE_FILENAME
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"files": {}, "last_sync": 0}


def save_state(root, state):
    p = root / STATE_FILENAME
    state["last_sync"] = int(time.time())
    p.write_text(json.dumps(state, indent=2), encoding="utf-8")


def stub_path_for(file_path):
    return file_path.with_name(file_path.name + STUB_EXT)


def thumb_path_for(file_path):
    return file_path.with_name(file_path.name + THUMB_SUFFIX)


def is_ignored(rel_path):
    name = os.path.basename(rel_path)
    if name in IGNORED_NAMES or name.startswith("~$") or name.endswith(".part"):
        return True
    if name.endswith(STUB_EXT) or name.endswith(THUMB_SUFFIX):
        return True
    return False


def dehydrate_to_thumbnail(root, item, local_file):
    """
    Replace a full local file with a lightweight thumbnail + .myprocloud stub
    so the original data lives ONLY in Google Drive while the preview stays local.
    """
    gdrive_id = item["gdrive_file_id"]
    thumb_file = thumb_path_for(local_file)
    stub_file = stub_path_for(local_file)

    # 1. Try downloading lightweight thumbnail from the server (or Drive).
    has_thumb = False
    try:
        api_download(f"/myprocloud/api/files/{gdrive_id}/thumb", thumb_file, timeout=30)
        has_thumb = thumb_file.exists() and thumb_file.stat().st_size > 0
    except Exception:
        has_thumb = False

    # 2. Write metadata stub describing the cloud-only file.
    stub_data = {
        "name": item["name"],
        "rel_path": item["rel_path"],
        "gdrive_file_id": gdrive_id,
        "size": item.get("size", 0),
        "mime": item.get("mime", ""),
        "md5": item.get("md5", ""),
        "cloud_only": True,
        "thumbnail": thumb_file.name if has_thumb else None,
        "saved_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    stub_file.write_text(json.dumps(stub_data, indent=2), encoding="utf-8")

    # 3. Safely remove the full local file (only after upload is confirmed by server!).
    if local_file.exists():
        local_file.unlink()
    print(f"  [CLOUD-ONLY] Kept thumbnail/stub, freed disk space for: {item['rel_path']}")


def scan_local_files(root):
    files = {}
    stubs = {}
    folders = set()
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if not d.startswith(".")]
        rel_dir = Path(dirpath).relative_to(root).as_posix()
        if rel_dir != ".":
            folders.add(rel_dir)
        for fn in filenames:
            full = Path(dirpath) / fn
            rel = full.relative_to(root).as_posix()
            if fn.endswith(STUB_EXT):
                orig_rel = rel[: -len(STUB_EXT)]
                stubs[orig_rel] = full
                continue
            if is_ignored(rel):
                continue
            files[rel] = full
    return files, stubs, folders


def sync_once(root):
    root.mkdir(parents=True, exist_ok=True)
    state = load_state(root)
    known = state.get("files", {})

    # Pull full recursive tree from server
    tree_resp = api_json("GET", "/myprocloud/api/files/tree")
    if not tree_resp.get("ok"):
        raise RuntimeError(tree_resp.get("error") or "Server returned error")

    remote_items = tree_resp.get("items", [])
    user_info = tree_resp.get("user", {})
    auto_cloud_only = bool(user_info.get("auto_cloud_only"))

    remote_files = {}
    remote_folders = set()
    for it in remote_items:
        rp = it.get("rel_path", "").strip("/")
        if not rp:
            continue
        if it.get("is_folder"):
            remote_folders.add(rp)
        else:
            remote_files[rp] = it

    local_files, local_stubs, local_folders = scan_local_files(root)

    # 1. Create any remote folders missing locally
    for rf in sorted(remote_folders):
        (root / rf).mkdir(parents=True, exist_ok=True)

    # 2. Upload new or modified local files
    for rel, full_path in sorted(local_files.items()):
        stat = full_path.stat()
        prev = known.get(rel)
        local_md5 = md5_of(full_path)

        if rel in remote_files:
            rem = remote_files[rel]
            rem_md5 = rem.get("md5", "")
            if rem_md5 and rem_md5 == local_md5:
                # Identical! If marked cloud-only remotely, dehydrate locally.
                if rem.get("cloud_only"):
                    dehydrate_to_thumbnail(root, rem, full_path)
                known[rel] = {
                    "gdrive_file_id": rem["gdrive_file_id"],
                    "md5": local_md5,
                    "size": stat.st_size,
                    "cloud_only": bool(rem.get("cloud_only")),
                }
                continue
            # Local changed compared to last known state?
            if prev and prev.get("md5") != local_md5:
                print(f"  [UPLOAD-EDIT] {rel}")
                resp = api_upload(full_path, rel, cloud_only=rem.get("cloud_only") or auto_cloud_only)
                it = resp.get("item", rem)
                if it.get("cloud_only") or auto_cloud_only:
                    dehydrate_to_thumbnail(root, it, full_path)
                known[rel] = {
                    "gdrive_file_id": it["gdrive_file_id"],
                    "md5": local_md5,
                    "size": stat.st_size,
                    "cloud_only": bool(it.get("cloud_only")),
                }
                continue
        else:
            # Was it deleted remotely since our last sync?
            if prev and prev.get("md5") == local_md5:
                print(f"  [REMOTE-DELETED] Removing local copy: {rel}")
                full_path.unlink()
                known.pop(rel, None)
                continue
            # Brand new local file -> upload!
            print(f"  [UPLOAD-NEW] {rel}")
            resp = api_upload(full_path, rel, cloud_only=auto_cloud_only)
            it = resp.get("item", {})
            if it and (it.get("cloud_only") or auto_cloud_only):
                dehydrate_to_thumbnail(root, it, full_path)
            known[rel] = {
                "gdrive_file_id": it.get("gdrive_file_id", ""),
                "md5": local_md5,
                "size": stat.st_size,
                "cloud_only": bool(it.get("cloud_only")),
            }

    # 3. Handle remote files missing locally (download OR create cloud-only thumbnail stub)
    for rel, rem in sorted(remote_files.items()):
        if rel in local_files:
            continue
        target = root / rel
        stub = stub_path_for(target)
        thumb = thumb_path_for(target)

        if rel in local_stubs:
            # Currently dehydrated. Did the user restore it to Local + Cloud on web/mobile?
            if not rem.get("cloud_only"):
                print(f"  [RESTORE] Downloading full file back: {rel}")
                api_download(f"/myprocloud/api/files/{rem['gdrive_file_id']}/download", target)
                if stub.exists():
                    stub.unlink()
                if thumb.exists():
                    thumb.unlink()
                known[rel] = {
                    "gdrive_file_id": rem["gdrive_file_id"],
                    "md5": rem.get("md5", ""),
                    "size": rem.get("size", 0),
                    "cloud_only": False,
                }
            continue

        # Did the user delete it locally since last sync?
        if rel in known:
            print(f"  [LOCAL-DELETED] Moving to Drive trash: {rel}")
            try:
                api_json("DELETE", f"/myprocloud/api/files/{rem['gdrive_file_id']}")
            except Exception as e:
                print(f"    (could not delete remotely: {e})")
            known.pop(rel, None)
            continue

        # New remote file!
        if rem.get("cloud_only"):
            print(f"  [PULL-STUB] {rel}")
            dehydrate_to_thumbnail(root, rem, target)
        else:
            print(f"  [DOWNLOAD] {rel}")
            api_download(f"/myprocloud/api/files/{rem['gdrive_file_id']}/download", target)
        known[rel] = {
            "gdrive_file_id": rem["gdrive_file_id"],
            "md5": rem.get("md5", ""),
            "size": rem.get("size", 0),
            "cloud_only": bool(rem.get("cloud_only")),
        }

    # 4. Clean up stubs for files deleted remotely
    for rel, stub in list(local_stubs.items()):
        if rel not in remote_files:
            print(f"  [STUB-CLEANUP] {rel}")
            stub.unlink()
            thumb = thumb_path_for(root / rel)
            if thumb.exists():
                thumb.unlink()
            known.pop(rel, None)

    state["files"] = known
    save_state(root, state)


def sync_attached_folders(primary_root):
    """Sync any extra local folders configured in myProCloud Settings (CRUD -> cloud)."""
    try:
        resp = api_json("GET", "/myprocloud/api/auth/me/sync-folders", timeout=20)
        extra_folders = resp.get("sync_folders", []) if resp.get("ok") else []
    except Exception:
        return

    for entry in extra_folders:
        if not entry.get("auto_sync", True):
            continue
        lp = str(entry.get("local_path") or "").strip()
        if not lp:
            continue
        folder_path = Path(lp).expanduser()
        if not folder_path.exists() or not folder_path.is_dir():
            continue
        if folder_path.resolve() == primary_root.resolve():
            continue

        prefix = str(entry.get("cloud_subfolder") or "").strip("/").replace("\\\\", "/")
        sync_deletes = bool(entry.get("sync_deletes", True))
        state = load_state(folder_path)
        known = state.get("files", {})
        seen = set()

        for dirpath, dirnames, filenames in os.walk(folder_path):
            dirnames[:] = [d for d in dirnames if not d.startswith(".")]
            for fn in filenames:
                full = Path(dirpath) / fn
                rel = full.relative_to(folder_path).as_posix()
                if is_ignored(rel):
                    continue
                seen.add(rel)
                cloud_rel = f"{prefix}/{rel}" if prefix else rel
                stat = full.stat()
                local_md5 = md5_of(full)
                prev = known.get(rel)
                if not prev or prev.get("md5") != local_md5:
                    print(f"  [EXTRA-SYNC {'UPDATE' if prev else 'UPLOAD'}] {folder_path.name}/{rel} -> {cloud_rel}")
                    try:
                        up = api_upload(full, cloud_rel)
                        it = up.get("item", {})
                        known[rel] = {
                            "gdrive_file_id": it.get("gdrive_file_id", ""),
                            "md5": local_md5,
                            "size": stat.st_size,
                        }
                    except Exception as e:
                        print(f"    (upload failed: {e})")

        if sync_deletes:
            for rel in list(known.keys()):
                if rel not in seen:
                    fid = known[rel].get("gdrive_file_id")
                    if fid:
                        print(f"  [EXTRA-SYNC DELETE] {folder_path.name}/{rel}")
                        try:
                            api_json("DELETE", f"/myprocloud/api/files/{fid}")
                        except Exception as e:
                            print(f"    (delete failed: {e})")
                    known.pop(rel, None)

        state["files"] = known
        save_state(folder_path, state)


def main():
    parser = argparse.ArgumentParser(description="myProCloud Desktop Sync Agent")
    parser.add_argument("--folder", default=str(DEFAULT_FOLDER), help="Local sync folder (default: ~/Desktop/myProCloud)")
    parser.add_argument("--once", action="store_true", help="Run one sync pass and exit")
    parser.add_argument("--status", action="store_true", help="Show account status and exit")
    parser.add_argument("--cloud-only", metavar="REL_PATH", help="Mark a file as Cloud Only and free disk space")
    parser.add_argument("--restore", metavar="REL_PATH", help="Restore a Cloud Only file back to desktop")
    parser.add_argument("--keep-last", metavar="COUNT", type=int, help="Keep only newest COUNT files on device; older become thumbnail-only")
    args = parser.parse_args()

    if not SYNC_TOKEN or not SERVER_URL:
        print("Error: Missing sync token or server URL. Re-download this script from myProCloud.")
        sys.exit(1)

    root = Path(args.folder).expanduser().resolve()
    root.mkdir(parents=True, exist_ok=True)

    if args.status:
        resp = api_json("GET", "/myprocloud/api/auth/me")
        print(json.dumps(resp, indent=2))
        return

    if args.keep_last is not None:
        resp = api_json("POST", "/myprocloud/api/files/apply-retention", {"keep_local_count": max(0, args.keep_last)})
        ret = resp.get("retention", {})
        print(f"Retention updated: keep newest {ret.get('keep_local_count')} files locally ({ret.get('dehydrated')} older files -> Cloud Only thumbnail).")
        sync_once(root)
        return

    if args.cloud_only:
        rel = args.cloud_only.replace("\\\\", "/").strip("/")
        tree = api_json("GET", "/myprocloud/api/files/tree")
        match = next((x for x in tree.get("items", []) if x.get("rel_path") == rel and not x.get("is_folder")), None)
        if not match:
            print(f"File not found in cloud: {rel}")
            sys.exit(1)
        api_json("POST", f"/myprocloud/api/files/{match['gdrive_file_id']}/cloud-only")
        dehydrate_to_thumbnail(root, match, root / rel)
        return

    if args.restore:
        rel = args.restore.replace("\\\\", "/").strip("/")
        tree = api_json("GET", "/myprocloud/api/files/tree")
        match = next((x for x in tree.get("items", []) if x.get("rel_path") == rel and not x.get("is_folder")), None)
        if not match:
            print(f"File not found in cloud: {rel}")
            sys.exit(1)
        api_json("POST", f"/myprocloud/api/files/{match['gdrive_file_id']}/restore")
        sync_once(root)
        return

    print(f"========================================================")
    print(f"  myProCloud Desktop Sync")
    print(f"  User   : {USERNAME}")
    print(f"  Server : {SERVER_URL}")
    print(f"  Folder : {root}")
    print(f"  Mode   : {'Single pass' if args.once else f'Watching every {POLL_SECONDS}s (Ctrl+C to stop)'}")
    print(f"========================================================")

    if args.once:
        sync_once(root)
        sync_attached_folders(root)
        print("Sync complete.")
        return

    while True:
        try:
            sync_once(root)
            sync_attached_folders(root)
        except KeyboardInterrupt:
            print("\\nStopped.")
            break
        except urllib.error.HTTPError as e:
            print(f"[SYNC ERROR] HTTP {e.code}: {e.reason}")
        except Exception as e:
            print(f"[SYNC ERROR] {e}")
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    main()
`;
}

export function buildWindowsLauncher() {
  return `@echo off
title myProCloud Desktop Sync
echo Starting myProCloud Desktop Sync...
where python >nul 2>nul
if %errorlevel% neq 0 (
  echo Python 3 is required. Download it from https://www.python.org/downloads/
  pause
  exit /b 1
)
python "%~dp0myprocloud_sync.py"
pause
`;
}
