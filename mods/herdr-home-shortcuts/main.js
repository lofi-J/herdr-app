// Every shortcut of the shown layout in one dialog, the added ones first.
// Keys come live from keys.json. What they do comes from the shortcuts.json of
// each mods/herdr-home-*/ folder, so a new feature shows up by bringing its own:
//   { "title": "Files 패널", "order": 1,
//     "keys": [{ "keys": "up down", "does": "..." }],      keys the mod handles itself
//     "actions": { "<action in keys.json>": "..." },       "#" stands for a digit 1-9
//     "sections": { "mod:<name>": "<title>" } }            other keys.json sections to list
// With props { button: true } it is the button beside Settings.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { keys, commands, props, closeOverlay, theme, run, exec, appHome, shared } from "herdr";
import { LABELS } from "./labels.js";

const SYMBOL = { ctrl: "⌃", alt: "⌥", shift: "⇧", cmd: "⌘", up: "↑", down: "↓", left: "←", right: "→",
  escape: "Esc", enter: "Enter", space: "Space", tab: "Tab", backspace: "⌫", pageup: "PageUp", pagedown: "PageDown", home: "Home", end: "End" };
const ORDER = ["ctrl", "alt", "shift", "cmd"];

function pretty(chord) {
  const minus = chord.endsWith("--") || chord === "-";
  const parts = (minus ? chord.slice(0, -1) : chord).split("-").filter(Boolean);
  const key = minus ? "-" : parts.pop();
  return ORDER.filter(m => parts.includes(m)).map(m => SYMBOL[m]).join("") + (SYMBOL[key] ?? (key.length === 1 ? key.toUpperCase() : key.replace(/^f(\d+)$/, "F$1")));
}

// cmd-1 … cmd-9 running the same command with that digit become one row.
function rows(bindings, describe, rank) {
  const out = [], runs = new Map();
  for (const { keys: chord, action } of bindings) {
    const text = typeof action === "string" ? action : JSON.stringify(action);
    const digit = /^(.*-)([1-9])$/.exec(chord);
    if (digit && text.endsWith(digit[2])) {
      const generic = text.slice(0, -1) + "#", id = `${digit[1]} ${generic}`;
      const run = runs.get(id);
      if (run) { run.digits.push(digit[2]); continue; }
      const row = { digits: [digit[2]], prefix: digit[1], does: describe(generic, text), at: rank(generic) };
      runs.set(id, row); out.push(row);
    } else {
      const does = describe(text, text), same = out.find(row => row.does === does && row.caps);
      if (same) same.caps.push(pretty(chord));
      else out.push({ caps: [pretty(chord)], does, at: rank(text) });
    }
  }
  return out.sort((a, b) => a.at - b.at).map(row => row.caps ? row : { does: row.does, caps: [pretty(row.prefix + row.digits[0]) + (row.digits.length > 1 ? ` – ${row.digits.at(-1)}` : "")] });
}

export default class Shortcuts extends View {
  init(_props, cx) {
    this.button = props()?.button === true;
    if (this.button) return;
    this.found = []; this.filter = "";
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "기능이나 키로 찾기" });
    this.input.on("change", (_e, cx) => { this.filter = this.input.value().trim().toLowerCase(); cx.notify(); });
    this.input.focus();
    cx.spawn(async cx => {
      try {
        const r = await exec("sh", ["-c", 'for f in "$1"/mods/herdr-home-*/shortcuts.json; do [ -f "$f" ] || continue; printf "%s\\0" "$f"; cat "$f"; printf "\\0"; done', "shortcuts", appHome()]);
        const fields = r.stdout.split("\0");
        for (let i = 0; i + 1 < fields.length; i += 2) {
          const mod = fields[i].split("/").at(-2);
          try { this.found.push({ mod, ...JSON.parse(fields[i + 1]) }); }
          catch (e) { this.found.push({ mod, title: mod, error: `shortcuts.json을 읽을 수 없습니다: ${e.message ?? e}` }); }
        }
        this.found.sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.mod.localeCompare(b.mod));
      } catch (e) { this.found = [{ mod: "error", title: "설명", error: String(e) }]; }
      cx.notify();
    });
  }

  groups() {
    const all = keys(), here = `layout:${shared("layout")}`;
    const actions = Object.assign({}, LABELS, ...this.found.map(f => f.actions ?? {}));
    const about = new Map(commands().map(c => [c.name, c.about.split(/[.;(]/)[0].trim()]));
    const describe = (generic, exact) => actions[exact] ?? actions[generic] ?? about.get(exact.split(":")[0]) ?? exact;
    // Related actions sit together: the order they are described in.
    const order = Object.keys(actions), rank = action => { const i = order.indexOf(action); return i < 0 ? order.length : i; };
    const section = name => all.filter(k => k.section === name);
    const added = section(here), taken = new Set(added.map(k => k.keys));
    const groups = [{ title: "추가한 단축키", rows: rows(added, describe, rank) }];
    for (const f of this.found) if (f.keys?.length || f.error)
      groups.push({ title: f.title ?? f.mod, error: f.error, rows: (f.keys ?? []).map(k => ({ caps: k.keys.split(" ").map(pretty), does: k.does })) });
    for (const f of this.found) for (const [name, title] of Object.entries(f.sections ?? {}))
      groups.push({ title, rows: rows(section(name), describe, rank) });
    groups.push({ title: "기본 단축키", rows: rows(section("global").filter(k => !taken.has(k.keys)), describe, rank) });
    groups.push({ title: "터미널", rows: rows(section("terminal"), describe, rank) });
    const f = this.filter;
    return groups.map(g => !f || g.title.toLowerCase().includes(f) ? g
      : { ...g, rows: g.rows.filter(r => r.does.toLowerCase().includes(f) || r.caps.some(c => c.toLowerCase().includes(f))) })
      .filter(g => g.rows.length || g.error);
  }

  render() {
    const t = theme();
    if (this.button) return h_flex().size_full().items_center().border_t(1).border_color(t.border)
      .child(h_flex().id("shortcuts-open").size(26).flex_none().items_center().justify_center().rounded(7)
        .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip("단축키")
        .accessibility_label("단축키").on_click(() => run("mod.open", { name: "herdr-home-shortcuts" }))
        .child(svg("mods/herdr-home-shortcuts/keyboard.svg").size(15)));

    const close = () => closeOverlay(props().overlay), groups = this.groups();
    const cap = text => div().px(7).h(21).flex().items_center().flex_none().rounded(5).bg(t.raised).border_1().border_color(t.border)
      .text_size(11.5).text_color(t.foreground).child(text);
    return v_flex().id("shortcuts").track_focus(this.handle).size_full().min_h(0).p(18).gap(12).bg(t.popover).text_size(12.5).text_color(t.foreground)
      .on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); close(); } })
      .child(h_flex().flex_none().items_center().justify_between()
        .child(div().text_size(15).font_semibold().child("단축키"))
        .child(div().id("shortcuts-close").px(6).py(2).rounded(5).text_size(11).text_color(t.dim).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(close).child("Esc")))
      .child(Input.new(this.input).h(34).flex_none().px(10).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground))
      .child(v_flex().id("shortcuts-list").flex_1().min_h(0).overflow_y_scrollbar().gap(16).children(groups.map(g =>
        v_flex().flex_none().child(div().pb(4).text_size(11.5).font_medium().text_color(t.dim).child(g.title))
          .when(Boolean(g.error), el => el.child(div().py(4).text_color(t.blocked).child(g.error)))
          .children(g.rows.map(r => h_flex().min_h(31).flex_none().pr(12).gap(12).items_center().justify_between().border_b(1).border_color(t.border)
            .child(div().flex_1().min_w(0).child(r.does))
            .child(h_flex().flex_none().gap(4).children(r.caps.map(cap)))))))
        .when(!groups.length, el => el.child(div().py(8).text_color(t.dim).child("맞는 단축키가 없습니다"))));
  }
}
