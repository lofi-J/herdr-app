"""What the Claude Code agents on this computer are doing, from their own records.

  <root>/sessions/<pid>.json                              the session a process has open
  <root>/projects/*/<session>.jsonl                       its log
  <root>/projects/*/<session>/subagents/agent-*.jsonl     its sub-agents' logs (*.meta.json: what each does)

Prints {terminal: {"model", "start", "loops", "pending", "spans", "subs", "ended"}} as JSON. Only names, commands and
the reason of a failure leave this script. Run by main.js while the window is open.

A span is [kind, start, end or null while it lasts], in ms: "think", "tool", "agent" (it waits
for a sub-agent it started), "wait" (a question to the person), "block" (denied, or one of a loop).
A loop's kind: "blocked" (permission or guardrail), "paused" (auto mode wants to know more
first), "unknown" (auto mode gave no verdict), "failing" (the same error again), "unfixed" (the same error after edits).
A loop is one thing tried again and again without success. Attempts are counted, not
calls: several calls in one answer are one attempt.
"""
import glob, json, os, re, subprocess, sys, time
from datetime import datetime

TAIL = 3_000_000   # bytes read from the end of a log
ATTEMPTS = 3       # this many without success is a loop
SPAN = 32 * 60_000 # how far back the spans go, ms
FINISHED = 6       # finished sub-agents listed, the latest
MOVED_ON = 8       # this many other attempts since: it went on to something else

# Not a failure of the call itself: a message came first, or the person said no.
ASKS = ("AskUserQuestion", "ExitPlanMode")
NOT_RUN = re.compile(r"This call has not run, because a message|^The user doesn't want to (proceed with this tool use|take this action)")
PERSON = {"user-rejected", "cancelled", "interrupted"}


def when(text):
    try:
        return int(datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp() * 1000)
    except (AttributeError, ValueError):
        return 0


def records(path):
    try:
        with open(path, "rb") as f:
            size = f.seek(0, 2)
            f.seek(max(0, size - TAIL))
            data = f.read()
    except OSError:
        return
    lines = data.split(b"\n")
    for line in lines[1:] if size > TAIL else lines:
        if b'"tool_use"' in line or b'"tool_result"' in line or b'"type":"user"' in line or b'"type":"assistant"' in line:
            try:
                yield json.loads(line)
            except ValueError:
                pass


def one_line(text, limit=200):
    text = re.sub(r"\s+", " ", str(text or "")).strip()
    return text if len(text) <= limit else text[: limit - 1] + "…"


RUNNERS = {"npm", "pnpm", "yarn", "bun", "npx", "git", "gh", "docker", "cargo", "go", "make", "uv", "python", "python3", "node", "brew", "kubectl"}


def command_name(command):
    """The part of a shell command that says what it is for: "pnpm test", "git push"."""
    command = re.sub(r"<<-?\s*'?\"?(\w+).*", "", command, flags=re.S)
    best = ""
    for part in re.split(r"&&|\|\||;|\n|\|", command):
        words = [w for w in part.split() if not re.match(r"^\w+=", w)]
        if not words or words[0] in ("cd", "set", "export", "sleep", "echo", "trap", "for", "do", "done", "if", "then", "fi", "tail", "head", "grep", "cat", "source", "mkdir"):
            continue
        name = os.path.basename(words[0])
        if name in RUNNERS:
            return " ".join([name] + [w for w in words[1:] if not w.startswith("-")][:2])
        best = best or name
    return best or one_line(command, 40)


def signature(tool, args):
    if tool == "Bash":
        return "Bash", command_name(args.get("command", ""))
    target = args.get("file_path") or args.get("url") or args.get("path") or ""
    return tool, os.path.basename(str(target)) or tool.split("__")[-1]


def reason(text, kind):
    """(what to show, what to compare): the same failure compares equal."""
    if kind:
        shown = re.sub(r"^.*?Reason: ", "", text, flags=re.S)
        shown = re.split(r"\s(?:If you have other tasks|No part of it ran)", shown)[0]
        return one_line(shown), kind
    lines = [l.strip() for l in re.sub(r"\x1b\[[0-9;]*m", "", text).split("\n") if l.strip()]
    telling = [l for l in lines if re.search(r"error|fail|✘|✗|×|not found|cannot|denied|exception", l, re.I) and not re.match(r"Exit code \d+$", l)]
    telling = telling or [l for l in lines if not re.match(r"Exit code \d+$", l)] or lines
    same = " ".join(telling[:6])
    # Times, addresses and line numbers change on every run; counts ("3 failed") are progress.
    same = re.sub(r"\d+(\.\d+)?\s?(ms|s|m)\b|0x[0-9a-f]+|:\d+(:\d+)?|\d{2}:\d{2}(:\d{2})?|/\S+/", "", same)
    return one_line(telling[0] if telling else ""), one_line(same, 400)


def person_wrote(record):
    if record.get("isMeta") or record.get("isSidechain"):
        return False
    content = (record.get("message") or {}).get("content")
    if isinstance(content, list):
        if any(isinstance(b, dict) and b.get("type") == "tool_result" for b in content):
            return False
        content = " ".join(b.get("text", "") for b in content if isinstance(b, dict))
    return isinstance(content, str) and bool(content.strip()) and not re.match(r"\s*(\[Request interrupted|<task-notification|<system-reminder|\[SYSTEM NOTIFICATION|Another Claude session)", content)


def interrupted(content):
    if isinstance(content, list):
        content = " ".join(b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text")
    return isinstance(content, str) and content.lstrip().startswith("[Request interrupted")


def read_log(path):
    """What the log says: model, loops, calls still open, spans, and the sub-agents it started."""
    calls, tries, spans, started = {}, {}, [], set()
    attempt, seen, model, asked, first, last = 0, None, None, 0, 0, 0
    since = None   # what it does now began here; None: its turn is over

    def settle(t):   # given up or solved: it was a loop all the same
        if len(t["at"]) >= ATTEMPTS:
            for span in t["spans"]:
                span[0] = "block"

    for r in records(path):
        message, at = r.get("message") or {}, when(r.get("timestamp"))
        content = message.get("content")
        first, last = first or at, at or last
        if r.get("type") == "user":
            if person_wrote(r):
                for t in tries.values():
                    settle(t)
                calls, tries, since, asked = {}, {}, at, at   # a new request: what came before is settled
                continue
            if interrupted(content):
                calls, since = {}, None
                continue
            if since is None and not r.get("isMeta"):
                since = at
        elif r.get("type") == "assistant":
            if not str(message.get("model") or "<").startswith("<"):
                model = message["model"]
            if since is not None and at > since:
                spans.append(["think", since, at])
            since = None if message.get("stop_reason") in ("end_turn", "stop_sequence") else at
        if not isinstance(content, list):
            continue
        for b in content:
            if not isinstance(b, dict):
                continue
            if b.get("type") == "tool_use":
                if message.get("id") != seen:
                    seen, attempt = message.get("id"), attempt + 1
                tool = b.get("name", "")
                span = ["agent" if tool in ("Agent", "Task") else "wait" if tool in ASKS else "tool", at, None]
                spans.append(span)
                started.add(b["id"])
                calls[b["id"]] = (tool, b.get("input") or {}, at, attempt, span)
            elif b.get("type") == "tool_result" and b.get("tool_use_id") in calls:
                tool, args, start, n, span = calls.pop(b["tool_use_id"])
                span[2] = since = at
                name, kind = signature(tool, args), r.get("toolDenialKind")
                if not b.get("is_error"):
                    if name in tries:
                        settle(tries.pop(name))
                    if tool in ("Edit", "Write", "NotebookEdit"):
                        for t in tries.values():
                            t["edits"] += 1
                    continue
                text = b.get("content")
                if isinstance(text, list):
                    text = " ".join(x.get("text", "") for x in text if isinstance(x, dict))
                text = str(text or "")
                if kind in PERSON or NOT_RUN.search(text):
                    continue
                if kind:
                    span[0] = "block"
                shown, same = reason(text, kind)
                old = tries.get(name)
                if not old or old["same"] != same:
                    if old:
                        settle(old)
                    old = tries[name] = {"same": same, "at": set(), "calls": 0, "since": start, "edits": 0, "retried": False, "spans": []}
                if old["edits"]:
                    old["retried"] = True
                old["at"].add(n)
                old["calls"] += 1
                old["spans"].append(span)
                denied = "unknown" if kind == "automode-unavailable" else "paused" if "This is not a denial" in text else "blocked"
                old.update(reason=shown, blocked=kind and denied, last=at)
    for t in tries.values():
        settle(t)
    loops = [{"tool": tool, "what": what, "kind": t["blocked"] if t["blocked"] else "unfixed" if t["retried"] else "failing",
              "attempts": len(t["at"]), "calls": t["calls"], "since": t["since"], "last": t["last"], "reason": t["reason"]}
             for (tool, what), t in tries.items() if len(t["at"]) >= ATTEMPTS and attempt - max(t["at"]) < MOVED_ON]
    open_calls = {id(c[4]) for c in calls.values()}
    spans = [s for s in spans if s[2] is not None or id(s) in open_calls]
    if since is not None and not calls:
        spans.append(["think", since, None])
    return {"model": model, "start": asked or first, "first": first, "last": last, "started": started, "spans": recent(spans),
            "loops": sorted(loops, key=lambda l: -l["attempts"]),
            "pending": [{"tool": tool, "what": describe(tool, args), "since": start} for tool, args, start, _, _ in calls.values()]}


def recent(spans):
    """The last SPAN of them, neighbours of a kind joined."""
    out, cut = [], time.time() * 1000 - SPAN
    for kind, start, end in spans:
        if end is not None and (end < cut or end <= start and kind != "block"):
            continue
        if out and out[-1][0] == kind and kind != "block" and out[-1][2] is not None and start - out[-1][2] < 200:
            out[-1][2] = end if end is None else max(end, out[-1][2])
        else:
            out.append([kind, start, end])
    return out


def describe(tool, args):
    if tool == "AskUserQuestion":
        return one_line(" / ".join(q.get("question", "") for q in args.get("questions", []) if isinstance(q, dict)))
    if tool == "ExitPlanMode":
        return ""
    return one_line(args.get("description") or args.get("command") or args.get("file_path") or args.get("query") or args.get("url") or args.get("pattern") or "", 120)


def load(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def subagents(folder, started, main):
    """(those working and the latest finished ones of this request, how many of it finished)"""
    working, ended = [], []
    for path in glob.glob(folder + "/agent-*.meta.json"):
        meta, log = load(path), path.replace(".meta.json", ".jsonl")
        if not isinstance(meta, dict):
            continue
        try:
            stat = os.stat(path)
            changed = max(stat.st_mtime, os.stat(log).st_mtime if os.path.exists(log) else 0) * 1000
        except OSError:
            continue
        sub = {"id": os.path.basename(path)[6:-10], "name": one_line(meta.get("description") or meta.get("name") or meta.get("agentType"), 120),
               "kind": meta.get("agentType") or "", "start": int(getattr(stat, "st_birthtime", stat.st_ctime) * 1000),
               "model": meta.get("pickedEffortModel"), "log": log, "call": meta.get("toolUseId"), "changed": changed}
        if meta.get("finished") or meta.get("stoppedByUser"):
            if sub["start"] >= main["start"] - 1000:
                ended.append({**sub, "end": True, "stopped": bool(meta.get("stoppedByUser"))})
        elif changed >= started - 1000:   # else unfinished, but from before this process
            working.append(sub)
    shown = working + sorted(ended, key=lambda s: s["changed"])[-FINISHED:]
    owner = {}
    for sub in shown:
        read = read_log(sub.pop("log"))
        sub.update({k: read[k] for k in ("loops", "pending", "spans")}, model=read["model"] or sub["model"],
                   start=min(sub["start"], read["first"] or sub["start"]))   # its file is written anew when it ends
        if sub.pop("changed") and sub.get("end"):
            sub.update(end=read["last"], loops=[], pending=[], spans=[s for s in sub["spans"] if s[2] is not None])
        owner.update((call, sub["id"]) for call in read["started"])
    for sub in shown:   # the one that started it; None: the session itself
        sub["parent"] = owner.get(sub.pop("call"))
    return sorted(shown, key=lambda s: s["start"]), len(ended)


def scan(root):
    sessions = {}
    for path in glob.glob(root + "/sessions/*.json"):
        pid, session = os.path.basename(path)[:-5], load(path)
        if pid.isdigit() and isinstance(session, dict) and session.get("sessionId"):
            sessions[pid] = session
    if not sessions:
        return {}
    # The process says which terminal it is in, so nothing is guessed.
    ps = subprocess.run(["ps", "eww", "-o", "pid=,command=", "-p", ",".join(sessions)], capture_output=True, text=True, errors="replace").stdout
    out = {}
    for line in ps.split("\n"):
        pid, terminal = line.split(None, 1)[0] if line.strip() else "", re.findall(r"\sHC_TERMINAL_ID=(\S+)", line)
        if pid not in sessions or not terminal:
            continue
        session = sessions[pid]
        logs = glob.glob(f"{root}/projects/*/{session['sessionId']}.jsonl")
        if not logs:
            continue
        main = read_log(logs[0])
        subs, ended = subagents(logs[0][:-6] + "/subagents", session.get("startedAt") or 0, main)
        out[terminal[-1]] = {k: main[k] for k in ("model", "start", "loops", "pending", "spans")} | {"subs": subs, "ended": ended}
    return out


if __name__ == "__main__":
    print(json.dumps(scan(sys.argv[1]), ensure_ascii=False))
