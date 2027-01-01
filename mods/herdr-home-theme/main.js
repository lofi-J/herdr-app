// Picks the theme, from the command palette. Moving through the list shows each theme on
// the whole window; Enter keeps it, and closing any other way brings the old one back.
// The app keeps one theme for light and one for dark, and settings.json's "appearance" says
// which shows (absent: the system's). So a theme of the other kind changes that too.
// candle.jpg is the picture behind the Candle theme (AGENTS.local.md says where to get it).
import { View, div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { appHome, checking, closeOverlay, layout, notify, props, readTextFile, run, settings, shared, theme, themes, writeTextFile } from "herdr";

const HIDDEN = ["win98"]; // made for its own layout only
const OWN = "jera-";
const SWATCHES = ["chrome", "background", "accent", "ansi1", "ansi2", "ansi3", "ansi5", "ansi6"];
const FILE = () => appHome() + "/settings.json";

// The layout option "backdrop" has a picture for some themes, by the theme's name.
const pictures = () => layout()?.options?.backdrop?.choices?.map(c => c.value) ?? [];
const pictureOf = name => { const own = name.slice(OWN.length); return name.startsWith(OWN) && pictures().includes(own) ? own : undefined; };

const lookIn = (all, name) => ({ appearance: all.appearance, backdrop: all.layouts?.[name]?.backdrop });
// Writes both to settings.json, undefined taking one out. The app writes this file too, so try again.
async function setLook(name, look) {
  for (let tries = 0; ; tries++) {
    const text = await readTextFile(FILE()), all = JSON.parse(text ?? "{}"), now = lookIn(all, name);
    if (now.appearance === look.appearance && now.backdrop === look.backdrop) return;
    if (look.appearance) all.appearance = look.appearance; else delete all.appearance;
    if (look.backdrop) ((all.layouts ??= {})[name] ??= {}).backdrop = look.backdrop;
    else if (now.backdrop) {
      delete all.layouts[name].backdrop;
      if (!Object.keys(all.layouts[name]).length) delete all.layouts[name];
      if (!Object.keys(all.layouts).length) delete all.layouts;
    }
    try { return await writeTextFile(FILE(), JSON.stringify(all, null, 2) + "\n", text); }
    catch (e) { if (tries === 3) throw e; }
  }
}

export default class Theme extends View {
  init(_props, cx) {
    const s = settings();
    this.layout = shared("layout"); // app.theme changes the shown one, so never after a switch
    this.before = { name: s.dark ? s.theme_dark : s.theme_light, light: s.theme_light, dark: s.theme_dark, isDark: s.dark };
    this.wanted = this.applied = this.before.name;
    this.at = Math.max(0, this.list().findIndex(x => x.name === this.before.name));
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    if (checking()) return;
    this.handle.focus();
    this.ready = readTextFile(FILE()).then(text => { this.before.look = lookIn(JSON.parse(text ?? "{}"), this.layout); });
  }

  // Jera's own first, then by name.
  list() {
    const own = x => x.name.startsWith(OWN) ? 0 : 1;
    return themes().filter(x => !HIDDEN.includes(x.name)).sort((a, b) => own(a) - own(b) || a.name.localeCompare(b.name));
  }

  go(i, cx) {
    const list = this.list();
    this.at = (i + list.length) % list.length;
    this.wanted = list[this.at].name;
    this.scroll.scroll_to_item(this.at);
    cx.notify();
    if (!this.busy) cx.spawn(() => this.work = this.apply());
  }

  // One change at a time; when moving fast, only the latest counts.
  async apply() {
    this.busy = true;
    try {
      await this.ready;
      while (this.applied !== this.wanted && shared("layout") === this.layout) {
        const name = this.wanted, light = themes().find(x => x.name === name)?.light;
        run("app.theme", { name });
        // Back to the kind it opened with: what was set then, so that it still follows the system.
        await setLook(this.layout, name === this.before.name ? this.before.look : { backdrop: pictureOf(name),
          appearance: light === !this.before.isDark ? this.before.look.appearance : light ? "light" : "dark" });
        this.applied = name;
      }
    } catch (e) { notify({ title: "테마를 바꾸지 못했습니다", body: String(e.message ?? e), level: "error" }); }
    this.busy = false;
  }

  keep(cx) {
    cx.spawn(async () => {
      await this.work;
      if (this.applied !== this.wanted) await this.apply();
      if (this.applied !== this.wanted) return;
      this.kept = true;
      // The half that was only looked at goes back to what it was.
      const light = themes().find(x => x.name === this.wanted)?.light;
      const other = light ? this.before.dark : this.before.light;
      if (other) run("app.theme", { name: other });
      closeOverlay(props().overlay);
    });
  }

  async close() {
    if (this.kept || (this.applied === this.before.name && !this.busy)) return;
    if (shared("layout") === this.layout) for (const name of [this.before.light, this.before.dark]) if (name) run("app.theme", { name });
    await setLook(this.layout, this.before.look);
  }

  render() {
    const t = theme(), list = this.list();
    const row = (x, i) => h_flex().id(`theme-${x.name}`).h(38).flex_none().px(10).gap(12).items_center().rounded(8).cursor_pointer()
      .bg(i === this.at ? t.selected : "#00000000").when(i !== this.at, el => el.hover(s => s.bg(t.hover)))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { if (i === this.at) this.keep(cx); else this.go(i, cx); })
      .child(div().flex_1().min_w(0).truncate().text_color(i === this.at ? t.foreground : t.muted)
        .child(x.name.startsWith(OWN) ? x.name[OWN.length].toUpperCase() + x.name.slice(OWN.length + 1) : x.name))
      .when(x.name === this.before.name, el => el.child(div().flex_none().text_size(11).text_color(t.dim).child("사용 중")))
      .child(h_flex().flex_none().rounded(5).overflow_hidden().border_1().border_color(t.border)
        .children(SWATCHES.map(name => div().w(13).h(16).bg(x.colors[name]))));
    const own = list.filter(x => x.name.startsWith(OWN)).length;
    return v_flex().id("themes").track_focus(this.handle).w(420).p(12).gap(8).bg(t.popover).text_size(13).text_color(t.foreground)
      .on_key_down((e, cx) => {
        const move = { up: -1, down: 1 }[e.key];
        if (move) this.go(this.at + move, cx);
        else if (e.key === "enter") this.keep(cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.stop_propagation();
      })
      .child(div().px(10).pt(4).pb(2).text_size(15).font_semibold().child("테마"))
      .child(v_flex().id("theme-list").max_h(500).overflow_y_scroll().track_scroll(this.scroll).gap(2)
        .children(list.map((x, i) => row(x, i).when(i === own && own > 0, el => el.mt(8)))))
      .child(h_flex().px(10).pt(8).gap(14).border_t(1).border_color(t.border).text_size(11.5).text_color(t.dim)
        .children(["↑↓  미리 보기", "Enter  적용", "Esc  되돌리기"]));
  }
}
