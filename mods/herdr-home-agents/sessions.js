// The same file as in mods/herdr-home-agent-radar (a mod can't import another's): change both.
// Each agent's session name and model, read from the agent's own files on its machine:
// - Claude Code: ~/.claude/sessions/<pid>.json (name, session id), and the model of the
//   last answer in that session's transcript.
// - Codex: the rollout file the process holds open, and session_index.jsonl for its name.
// Other agents have neither; the list falls back to the terminal title and program name.
// Only the name and the model leave the script, never the conversation.
import { agents, checking, exec, hc, window } from "herdr";

const SCRIPT = `
last_model() { tail -n 1 | cut -d'"' -f4; }
# A full id only: an Agent call in the answer can name a sub-agent's ("model":"haiku").
claude_model() { grep '"type":"assistant"' | grep -v '"isSidechain":true' | grep -o '"model":"[^"<]*claude-[^"<]*"' | last_model; }
codex_model() { grep '"type":"turn_context"' | grep -o '"model":"[^"<]*"' | last_model; }
for p; do
  meta=; model=
  f="$HOME/.claude/sessions/$p.json"
  if [ -f "$f" ]; then
    meta=$(cat "$f")
    id=$(printf %s "$meta" | sed -n 's/.*"sessionId" *: *"\\([^"]*\\)".*/\\1/p')
    log=$(ls "$HOME"/.claude/projects/*/"$id".jsonl 2>/dev/null | head -n 1)
    if [ -n "$id" ] && [ -n "$log" ]; then
      model=$(tail -c 1000000 "$log" | claude_model)
      [ -n "$model" ] || model=$(claude_model < "$log")
    fi
  elif [ -d "$HOME/.codex/sessions" ] && command -v lsof >/dev/null 2>&1; then
    log=$(lsof -g "$p" -Fn 2>/dev/null | sed -n 's/^n\\(.*rollout-.*\\.jsonl\\)$/\\1/p' | head -n 1)
    if [ -n "$log" ]; then
      id=$(basename "$log" .jsonl | grep -oE '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
      [ -n "$id" ] && meta=$(grep -F "$id" "$HOME/.codex/session_index.jsonl" 2>/dev/null | tail -n 1)
      model=$(tail -c 1000000 "$log" | codex_model)
      [ -n "$model" ] || model=$(codex_model < "$log")
    fi
  fi
  printf '%s\\0%s\\0%s\\0' "$p" "$meta" "$model"
done`;

// "claude-opus-5-6" → "Opus 5.6", "claude-haiku-4-5-20251001" → "Haiku 4.5", "gpt-6.1-sol" → "GPT-6.1-sol".
export function modelName(id) {
  if (!id) return null;
  const name = /claude-(.+)$/.exec(id)?.[1].replace(/\[.*$/, "").replace(/-v\d+(:\d+)?$/, "").replace(/[-@]\d{8}$/, "");
  if (!name) return id.replace(/^gpt/, "GPT");
  const parts = name.split("-"), family = parts.find(p => /^[a-z]+$/.test(p));
  if (!family) return name;
  const version = parts.filter(p => /^\d+$/.test(p)).join(".");
  return family[0].toUpperCase() + family.slice(1) + (version ? ` ${version}` : "");
}

const SETTLE = 400, WORKING_POLL = 15000;

export class Sessions {
  constructor(cx) {
    this.known = new Map(); // address -> { name, model }
    this.signature = ""; this.due = 0; this.reading = false;
    if (checking()) return;
    // A name or model only changes along with a title or status; the model of a long
    // first turn arrives while it works, so those are looked at again now and then.
    cx.timer.every(500, cx => {
      const list = agents(), now = Date.now();
      const signature = JSON.stringify(list.map(a => [a.address, a.app, a.status, a.title.replace(/^[^\p{L}\p{N}]+/u, "")]));
      if (signature !== this.signature) { this.signature = signature; this.due = now + SETTLE; }
      if (this.reading || !this.due || now < this.due || !window()?.visible) return;
      this.due = list.some(a => a.status === "working") ? now + WORKING_POLL : 0;
      this.read(list, cx);
    });
  }

  get(address) { return this.known.get(address) ?? {}; }

  read(list, cx) {
    this.reading = true;
    cx.spawn(async cx => {
      try {
        const machines = new Map(); // machine (null: here) -> pid -> address
        await Promise.all(list.map(async ({ address }) => {
          try {
            const r = await hc(["get", address, "--json"]);
            const pid = r.code === 0 ? JSON.parse(r.stdout).foreground?.pid : null;
            if (!pid) return;
            const on = address.includes("/") ? address.split("/")[0] : null;
            if (!machines.has(on)) machines.set(on, new Map());
            machines.get(on).set(String(pid), address);
          } catch {}
        }));
        const before = JSON.stringify([...this.known]);
        await Promise.all([...machines].map(async ([on, pids]) => {
          try {
            const r = await exec("sh", ["-c", SCRIPT, "sessions", ...pids.keys()], { on, timeout: 10000 });
            const fields = r.stdout.split("\0");
            for (let i = 0; i + 2 < fields.length; i += 3) {
              const address = pids.get(fields[i]), old = this.get(address);
              let meta = {};
              try { meta = JSON.parse(fields[i + 1] || "{}"); } catch {}
              const id = meta.sessionId ?? meta.id ?? null;
              const same = id && id === old.id;
              this.known.set(address, { id, name: meta.name || meta.thread_name || (same ? old.name : null), model: modelName(fields[i + 2]) ?? (same ? old.model : null) });
            }
          } catch {} // Unreachable machine or no sh: keep what is known.
        }));
        const live = new Set(list.map(a => a.address));
        for (const address of this.known.keys()) if (!live.has(address)) this.known.delete(address);
        if (JSON.stringify([...this.known]) !== before) cx.notify();
      } finally { this.reading = false; }
    });
  }
}
