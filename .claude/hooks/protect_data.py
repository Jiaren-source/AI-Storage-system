#!/usr/bin/env python3
"""
貯存系統AI法規客服：原始資料保護 hook（Claude Code PreToolUse）

只要 Claude 嘗試修改或刪除本專案的原始資料，就直接擋下，並顯示：
「原始資料只能由 Jiaren 親自修改」

受保護的資料：
  1. 網站：本 repo 內所有檔案（index.html、.claude/ 設定本身也包含在內）
  2. 試算表：統計試算表 1aaJKmwlNQABPJvvRSLrAZ9RfQTtPqpX9NjimO4pcCs8
  3. API：網站使用的 Google Apps Script 端點（script.google.com/macros/...）
  4. GitHub：git 寫入指令（commit/push/reset…）、gh 寫入、GitHub MCP 寫入工具
  5. Google Drive：丟到垃圾桶、修改/搬移/分享檔案

仍然允許：
  - 所有唯讀工具（Read、Grep、Glob、讀試算表、讀 Drive、git status/log/diff…）
  - 在 Drive 建立「新」檔案（create_file / copy_file），例如新的備份與報告
  - 在 repo 以外的位置（/tmp、/mnt/project-files 等）寫檔
"""
import json
import os
import re
import shlex
import sys

MESSAGE = "原始資料只能由 Jiaren 親自修改"

SHEET_ID = "1aaJKmwlNQABPJvvRSLrAZ9RfQTtPqpX9NjimO4pcCs8"
API_PATTERNS = [
    r"script\.google\.com/macros",
    r"script\.googleusercontent\.com",
    r"AKfycbwbo3otukhDdFQfmBEwx0lcf2DXJRZhis00cl9iM53GkDVU91p2yF3rqNHj7mlh7Sme",
]

# Google Sheets：會改動內容的工具
SHEETS_WRITE_TOOLS = {
    "append_values", "batch_clear_values", "insert_dimension",
    "update_formulas", "update_spreadsheet", "update_values",
    "batch_update_values", "clear_values", "delete_dimension",
}
# Google Drive：會改動、刪除或改權限的工具（建立新檔不在此列）
DRIVE_WRITE_TOOLS = {"trash_file", "update_file", "share_file", "delete_file"}

GIT_WRITE_SUBCMDS = {
    "push", "commit", "reset", "rebase", "merge", "cherry-pick", "revert",
    "rm", "mv", "clean", "checkout", "switch", "restore", "stash", "tag",
    "filter-branch", "filter-repo", "apply", "am", "update-ref", "pull",
    "branch", "gc", "prune", "reflog", "replace", "notes", "worktree",
}
GIT_READ_BRANCH_FLAGS = {"-a", "-r", "--list", "-l", "-v", "-vv", "--show-current", "--all", "--remotes"}

FILE_WRITE_CMDS = {
    "rm", "rmdir", "mv", "cp", "truncate", "shred", "dd", "tee", "touch",
    "chmod", "chown", "ln", "unlink", "install", "rsync", "patch",
}
INPLACE_CMDS = {"sed", "perl", "ruby"}  # 搭配 -i 時會原地修改檔案


def project_dir():
    return os.path.realpath(
        os.environ.get("CLAUDE_PROJECT_DIR")
        or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
    )


def inside_project(path, cwd):
    if not path:
        return False
    path = os.path.expanduser(path)
    if not os.path.isabs(path):
        path = os.path.join(cwd or os.getcwd(), path)
    real = os.path.realpath(path)
    root = project_dir()
    return real == root or real.startswith(root + os.sep)


def deny(reason_detail):
    out = {
        "systemMessage": f"⛔ {MESSAGE}",
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": f"{MESSAGE}（已阻擋：{reason_detail}）。"
            "請不要嘗試用其他方式繞過，改為告知使用者需由 Jiaren 親自修改。",
        },
    }
    print(json.dumps(out, ensure_ascii=False))
    sys.exit(0)


# ---------------- Bash 指令檢查 ----------------

def split_segments(command):
    """把指令依 ; && || | 換行 切成多段，回傳每段的 token。"""
    parts = re.split(r"(?:&&|\|\||[;|\n]|\$\(|`)", command)
    segs = []
    for p in parts:
        try:
            toks = shlex.split(p, posix=True)
        except ValueError:
            toks = p.split()
        if toks:
            segs.append(toks)
    return segs


def strip_prefix(toks):
    """去掉 sudo / env / VAR=1 / timeout 等前綴。"""
    i = 0
    while i < len(toks):
        t = toks[i]
        if re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", t) or t in {"sudo", "env", "command", "nohup", "time", "xargs", "exec"}:
            i += 1
        elif t == "timeout" and i + 1 < len(toks):
            i += 2
        else:
            break
    return toks[i:]


def check_git(toks):
    # 支援 git -C <dir> <sub>
    i = 1
    while i < len(toks) and toks[i].startswith("-"):
        i += 2 if toks[i] in {"-C", "-c", "--git-dir", "--work-tree"} else 1
    if i >= len(toks):
        return None
    sub = toks[i]
    rest = toks[i + 1:]
    if sub == "branch":
        if not rest or all(a in GIT_READ_BRANCH_FLAGS for a in rest):
            return None
        return "git branch（建立/刪除/改名分支）"
    if sub == "stash" and rest[:1] in (["list"], ["show"]):
        return None
    if sub == "tag" and (not rest or rest[:1] in (["-l"], ["--list"])):
        return None
    if sub == "worktree" and rest[:1] == ["list"]:
        return None
    if sub == "notes" and rest[:1] in (["list"], ["show"]):
        return None
    if sub == "reflog" and (not rest or rest[:1] == ["show"]):
        return None
    if sub == "remote" and rest[:1] and rest[0] in {"add", "remove", "rm", "rename", "set-url"}:
        return "git remote 修改"
    if sub == "config" and rest and not any(a in {"--get", "--list", "-l", "--get-all"} for a in rest) and len([a for a in rest if not a.startswith("-")]) >= 2:
        return "git config 修改"
    if sub in GIT_WRITE_SUBCMDS:
        return f"git {sub}"
    return None


def check_gh(toks):
    if len(toks) < 2:
        return None
    sub = toks[1]
    if sub == "api":
        method = "GET"
        for j, a in enumerate(toks):
            if a in {"-X", "--method"} and j + 1 < len(toks):
                method = toks[j + 1].upper()
            elif a.startswith("--method="):
                method = a.split("=", 1)[1].upper()
            elif a.startswith("-X") and len(a) > 2:
                method = a[2:].upper()
        has_fields = any(a in {"-f", "-F", "--field", "--raw-field", "--input"} for a in toks)
        get_forced = "GET" in [toks[j + 1].upper() for j, a in enumerate(toks[:-1]) if a in {"-X", "--method"}]
        if method != "GET" or (has_fields and not get_forced):
            return f"gh api {method if method != 'GET' else 'POST'}（GitHub 寫入）"
        return None
    write_words = {"create", "edit", "delete", "merge", "close", "reopen", "comment",
                   "review", "ready", "lock", "unlock", "transfer", "archive", "rename",
                   "upload", "set", "remove", "add", "sync", "fork", "pin", "unpin",
                   "enable", "disable", "run", "rerun", "cancel", "develop", "label"}
    if any(t in write_words for t in toks[2:4]):
        return f"gh {' '.join(toks[1:3])}（GitHub 寫入）"
    return None


def redirect_targets(command):
    targets = []
    for m in re.finditer(r"(?<![0-9&<])>{1,2}\|?\s*([^\s;&|<>]+)", command):
        t = m.group(1).strip("'\"")
        if t.startswith("&") or t in {"/dev/null", "/dev/stdout", "/dev/stderr"}:
            continue
        targets.append(t)
    return targets


def check_bash(command, cwd):
    # 3. API：任何指向 Apps Script 端點的指令一律擋下（避免寫入統計試算表）
    for pat in API_PATTERNS:
        if re.search(pat, command):
            return "呼叫網站 API（Apps Script 端點）"
    # 2. 試算表：用 curl 等方式直接寫 Google Sheets API
    if SHEET_ID in command and re.search(r"(-X\s*(POST|PUT|PATCH|DELETE)|--data|\s-d\s|:batchUpdate|:append|:clear)", command, re.I):
        return "直接寫入統計試算表"

    # 輸出導向（> 或 >>）寫進專案檔案
    for t in redirect_targets(command):
        if inside_project(t, cwd):
            return f"以輸出導向覆寫專案檔案 {t}"

    for toks in split_segments(command):
        toks = strip_prefix(toks)
        if not toks:
            continue
        name = os.path.basename(toks[0])
        if name == "git":
            r = check_git(toks)
            if r:
                return r
        elif name == "gh":
            r = check_gh(toks)
            if r:
                return r
        elif name in FILE_WRITE_CMDS or (name in INPLACE_CMDS and any(a.startswith("-i") or a.startswith("--in-place") for a in toks[1:])) or name == "find" and any(a in {"-delete", "-exec", "-execdir"} for a in toks):
            args = [a for a in toks[1:] if not a.startswith("-")]
            # cp/rsync/install：只有「目的地」在專案內才算修改
            if name in {"cp", "rsync", "install", "ln"} and args:
                args = args[-1:]
            if name == "find":
                args = [a for a in toks[1:2] if not a.startswith("-")] or ["."]
            for a in args:
                if inside_project(a, cwd):
                    return f"{name} 修改/刪除專案檔案 {a}"
    return None


# ---------------- 主程式 ----------------

def main():
    try:
        data = json.load(sys.stdin)
    except Exception:
        sys.exit(0)

    tool = data.get("tool_name", "") or ""
    inp = data.get("tool_input", {}) or {}
    cwd = data.get("cwd") or os.getcwd()
    raw = json.dumps(inp, ensure_ascii=False)

    # 1. 網站檔案：Edit / Write / MultiEdit / NotebookEdit
    if tool in {"Edit", "Write", "MultiEdit", "NotebookEdit"}:
        path = inp.get("file_path") or inp.get("notebook_path") or ""
        if inside_project(path, cwd):
            deny(f"{tool} 修改專案檔案 {os.path.basename(path)}")
        sys.exit(0)

    if tool == "Bash":
        r = check_bash(inp.get("command", "") or "", cwd)
        if r:
            deny(r)
        sys.exit(0)

    # 3. API：WebFetch 等連到 Apps Script
    if tool == "WebFetch" or tool.startswith("mcp__claude-in-chrome__") or tool.startswith("mcp__Claude_Browser__"):
        if any(re.search(p, raw) for p in API_PATTERNS):
            deny("連線到網站 API（Apps Script 端點）")
        sys.exit(0)

    if tool.startswith("mcp__"):
        parts = tool.split("__")
        server = parts[1].lower() if len(parts) > 1 else ""
        action = parts[-1].lower()

        # 2. 試算表
        if "sheets" in server and action in SHEETS_WRITE_TOOLS:
            if SHEET_ID in raw:
                deny(f"修改統計試算表（{action}）")
        if "sheets" in server and action == "copy_sheet_to_another_spreadsheet":
            if inp.get("destinationSpreadsheetId") == SHEET_ID:
                deny("把工作表複製進統計試算表")

        # 5. Google Drive：刪除、修改、搬移、分享
        if "drive" in server and action in DRIVE_WRITE_TOOLS:
            deny(f"Google Drive {action}（刪除/修改既有檔案）")

        # 4. GitHub MCP 寫入工具
        if "github" in server and re.search(
            r"(create|update|delete|push|merge|fork|close|add|remove|write|edit|comment|review|assign|request|dismiss|lock|transfer|rerun|cancel|dispatch)",
            action,
        ):
            deny(f"GitHub 寫入（{action}）")

    sys.exit(0)


if __name__ == "__main__":
    main()
