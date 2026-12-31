// The same file as in mods/herdr-home-agent-radar (a mod can't import another's): change both.
// Shows one of Claude Code's own sub-agents, or its main conversation, in its terminal.
// They have no terminal of their own: Claude Code lists them under its prompt
//   ⏺ main                      ⏺ the one shown, ❯ where its list's pointer is
// ❯ ◯ Explore  what it does     (the text changes while it works)
// and names the one shown in the line over the prompt ("── probe alpha ──").
// Enter and Escape are sent only after reading the screen, and anything unexpected ends it:
// outside the list, Enter would send a draft and Escape would stop the sub-agent.
// No Herdr imports, so node can run it.

export function parse(text) {
  const lines = text.split("\n").map(l => l.trimEnd()).filter(Boolean);
  const rows = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^(❯| ) ([◯⏺]) +(.*)$/u.exec(lines[i]);
    if (!m) break;
    rows.unshift({ pointer: m[1] === "❯", shown: m[2] === "⏺", text: m[3], main: /^main\b/.test(m[3]) });
  }
  if (!rows[0]?.main) return null;
  const title = lines.map(l => /^─{2,}.*? (\S.*?) ─+$/u.exec(l)?.[1]).filter(Boolean).at(-1) ?? null;
  return { rows, title, shown: rows.findIndex(r => r.shown), pointer: rows.findIndex(r => r.pointer) };
}

const STEP = 8; // ms between looks

const same = (title, name) => {
  if (!title) return false;
  const cut = title.replace(/(…|\.\.\.)$/, "").trim();
  return title === name || (cut !== title && name.startsWith(cut));
};

// io: { read(): string, key(name), sleep(ms): Promise }, see screen.js.
// target: null for main, else a working sub-agent's { name, kind, order } (order: its
// place among those working, which the list keeps too). Resolves to whether it is shown.
export async function show(io, target) {
  const look = async () => parse(await io.read());
  // The screen follows a key a moment later.
  const until = async (test, ms = 1000) => {
    for (const end = Date.now() + ms; ;) {
      const s = await look();
      if (test(s)) return s;
      if (Date.now() > end) return null;
      await io.sleep(STEP);
    }
  };
  const open = async index => {
    let s = await look();
    const count = s?.rows.length;
    // All the way at once; again if it fell short (the first ones may move in a draft).
    for (let tries = 0; s && s.pointer !== index; tries++) {
      if (tries === 4 || s.rows.length !== count) return null;
      const by = index - s.pointer; // -1, outside the list: the first one enters it at main
      for (let i = 0; i < Math.abs(by); i++) await io.key(by > 0 ? "down" : "up");
      s = await until(n => n?.pointer === index, 300) ?? await look();
    }
    if (!s) return null;
    await io.key("enter");
    // With none left running the list goes once main is back.
    s = await until(n => n ? n.shown === index : index === 0);
    if (!s) return index === 0 && !(await look()) ? { shown: 0 } : null;
    // Back to the prompt: letters typed in the list are commands (x stops an agent).
    if (s.pointer >= 0) { await io.key("escape"); await until(n => !n || n.pointer < 0); }
    return look();
  };

  // Its tab may have only just come up.
  const s = await until(Boolean, target ? 1000 : 200);
  if (!s) return false;
  if (!target) return s.shown === 0 || (await open(0))?.shown === 0;
  if (s.shown > 0 && same(s.title, target.name)) return true;
  const all = s.rows.map((row, index) => ({ ...row, index })).filter(r => !r.main && r.index !== s.shown);
  const running = s.rows.map((row, index) => ({ ...row, index })).filter(r => !r.main && !/\bstopped ·/.test(r.text));
  // Best guess first; the line over the prompt says whether it was right.
  const rank = r => r.text.includes(target.name) ? 0 : running[target.order]?.index === r.index ? 1 : r.text.startsWith(target.kind) ? 2 : 3;
  const tries = all.filter(r => rank(r) < 3).sort((a, b) => rank(a) - rank(b));
  let moved = false;
  for (const { index } of tries) {
    const now = await open(index);
    if (!now) return false;
    moved = true;
    if (same(now.title, target.name)) return true;
  }
  if (moved) await open(s.shown);
  return false;
}
