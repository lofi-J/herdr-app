// Picks the picture behind the window, from the command palette. Moving shows each one at once;
// Enter keeps it, and closing any other way brings the old one back.
// Pictures are the files in backgrounds/. The chosen one's path goes into the layout file (the root's
// background), how much of it shows into settings.json (the layout's option "backdrop").
import { View, div, image } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { appHome, checking, closeOverlay, exec, layout, notify, pickFiles, props, readTextFile, shared, theme, writeTextFile } from "herdr";

const DIR = "backgrounds", THUMBS = DIR + "/.thumbs", WIDEST = 3200;
const IMAGE = /("image":\s*)"(backgrounds\/(?:[^"\\]|\\.)*)"/;
// A picture's name to compare by: sips stores Korean names taken apart (NFD), others don't.
const key = path => path.split("/").pop().normalize("NFC");
const SETTINGS = () => appHome() + "/settings.json";

// Changes a file the app may be writing too, so try again.
async function edit(path, change) {
  for (let tries = 0; ; tries++) {
    const old = await readTextFile(path), text = change(old ?? "");
    if (text === old) return;
    try { return await writeTextFile(path, text, old); }
    catch (e) { if (tries === 3) throw e; }
  }
}

export default class Backdrop extends View {
  init(_props, cx) {
    this.layout = shared("layout");
    this.file = `${appHome()}/layouts/${this.layout}.json`;
    this.levels = layout()?.options?.backdrop?.choices?.map(c => c.value).filter(v => v !== "none") ?? [];
    this.files = [];
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    if (checking()) return;
    this.handle.focus();
    // A picture takes seconds to load the first time, and appears only with the next drawing after that.
    this.redraws = 30;
    cx.timer.every(500, cx => { if (this.redraws > 0) { this.redraws--; cx.notify(); } });
    cx.spawn(async cx => {
      const text = await readTextFile(this.file), all = JSON.parse(await readTextFile(SETTINGS()) ?? "{}");
      const now = text?.match(IMAGE);
      const level = all.layouts?.[this.layout]?.backdrop;
      this.before = { path: now && JSON.parse(`"${now[2]}"`), level };
      this.level = this.levels.includes(level) ? level : this.levels[1];
      this.applied = this.wanted = { path: this.before.path, level };
      await this.load();
      this.at = this.levels.includes(level) ? Math.max(0, this.files.indexOf(this.before.path) + 1) : 0;
      this.scroll.scroll_to_item(this.at);
      cx.notify();
    });
  }

  // Why it can't be used here, if it can't.
  blocked(t) {
    if (!this.levels.length) return "이 layout은 배경 그림을 지원하지 않습니다. Jera에서 열어 주세요.";
    if (!t[`veil_${this.levels[0]}`]) return "이 테마는 배경 그림을 지원하지 않습니다. 테마 변경에서 Jera 테마를 고른 뒤 다시 열어 주세요.";
  }

  async load() {
    const find = async dir => (await exec("find", [dir, "-maxdepth", "1", "-type", "f"], { cwd: appHome() })).stdout
      .split("\n").filter(f => /\.(jpe?g|png|webp)$/i.test(f));
    this.files = (await find(DIR)).sort((a, b) => a.localeCompare(b));
    if (!this.files.length) return;
    // Small copies for the list: the pictures themselves take seconds to load.
    await exec("mkdir", ["-p", THUMBS], { cwd: appHome() });
    const thumbs = async () => { this.thumbs = new Map((await find(THUMBS)).map(f => [key(f), f])); };
    await thumbs();
    const missing = this.files.filter(f => !this.thumbs.has(key(f)));
    if (missing.length) { await exec("sips", ["-Z", "240", ...missing, "--out", THUMBS], { cwd: appHome() }); await thumbs(); }
    // An image is fitted inside its box, so filling a thumbnail takes the picture's proportions.
    const sizes = await exec("sips", ["-g", "pixelWidth", "-g", "pixelHeight", ...this.files], { cwd: appHome() });
    this.ratios = new Map([...sizes.stdout.matchAll(/^.*?(backgrounds\/.*)\n\s*pixelWidth: (\d+)\n\s*pixelHeight: (\d+)/gm)]
      .map(m => [key(m[1]), m[2] / m[3]]));
  }

  thumb(path) {
    const ratio = this.ratios?.get(key(path)) ?? 1.6;
    return image(this.thumbs?.get(key(path)) ?? path).flex_none().w(Math.max(74, 46 * ratio)).h(Math.max(46, 74 / ratio));
  }

  // 0 is no picture, then the files.
  go(at, cx) {
    if (!this.before || this.adding) return;
    const count = this.files.length + 1;
    this.at = (at + count) % count;
    this.scroll.scroll_to_item(this.at);
    this.show(cx);
  }

  strength(by, cx) {
    if (!this.before || !this.at) return;
    this.level = this.levels[Math.min(this.levels.length - 1, Math.max(0, this.levels.indexOf(this.level) + by))];
    this.show(cx);
  }

  show(cx) {
    this.wanted = this.at ? { path: this.files[this.at - 1], level: this.level } : { path: this.applied.path, level: "none" };
    cx.notify();
    if (!this.busy) cx.spawn(() => this.work = this.apply());
  }

  // One change at a time; when moving fast, only the latest counts.
  async apply() {
    this.busy = true;
    try {
      while (this.applied !== this.wanted && shared("layout") === this.layout) {
        const next = this.wanted;
        await this.write(next);
        this.applied = next;
      }
    } catch (e) { notify({ title: "배경을 바꾸지 못했습니다", body: String(e.message ?? e), level: "error" }); }
    this.busy = false;
  }

  async write({ path, level }) {
    if (path) await edit(this.file, text => text.replace(IMAGE, (_all, key) => key + JSON.stringify(path)));
    await edit(SETTINGS(), text => {
      const all = JSON.parse(text || "{}"), mine = (all.layouts ??= {})[this.layout] ??= {};
      if (mine.backdrop === level) return text;
      if (level) mine.backdrop = level; else delete mine.backdrop;
      return JSON.stringify(all, null, 2) + "\n";
    });
  }

  keep(cx) {
    if (!this.before || this.adding) return;
    cx.spawn(async () => {
      await this.work;
      if (this.applied !== this.wanted) await this.apply();
      if (this.applied !== this.wanted) return;
      this.kept = true;
      closeOverlay(props().overlay);
    });
  }

  // Copies the chosen files into backgrounds/, as JPEGs no wider than the window needs.
  add(cx) {
    if (!this.before || this.adding) return;
    this.adding = true;
    cx.notify();
    cx.spawn(async cx => {
      let last;
      try {
        for (const from of await pickFiles({ prompt: "추가", multiple: true }) ?? []) {
          const size = await exec("sips", ["-g", "pixelWidth", "-g", "pixelHeight", from]);
          const [w, h] = [...size.stdout.matchAll(/pixel\w+: (\d+)/g)].map(m => +m[1]);
          if (!w || !h) throw new Error(`그림이 아닙니다: ${from}`);
          const base = from.split("/").pop().replace(/\.[^.]*$/, "").normalize("NFC").replace(/[^\p{L}\p{N}_-]+/gu, "-") || "picture";
          let to = `${DIR}/${base}.jpg`;
          for (let n = 2; this.files.some(f => key(f) === key(to)); n++) to = `${DIR}/${base}-${n}.jpg`;
          await exec("mkdir", ["-p", DIR], { cwd: appHome() });
          const r = await exec("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "85",
            ...(Math.max(w, h) > WIDEST ? ["-Z", String(WIDEST)] : []), from, "--out", to], { cwd: appHome() });
          if (r.code) throw new Error(r.stderr.trim() || "그림을 복사하지 못했습니다");
          last = to;
          await this.load();
        }
      } catch (e) { notify({ title: "그림을 추가하지 못했습니다", body: String(e.message ?? e), level: "error" }); }
      this.adding = false;
      this.redraws = 30;
      if (last) this.go(this.files.findIndex(f => key(f) === key(last)) + 1, cx);
      this.handle.focus();
      cx.notify();
    });
  }

  async close() {
    if (this.kept || !this.before || (this.applied.path === this.before.path && this.applied.level === this.before.level && !this.busy)) return;
    this.wanted = this.applied; // ends apply()'s loop
    await this.work;
    await this.write(this.before);
  }

  render() {
    const t = theme(), blocked = this.blocked(t);
    const stop = (_e, cx) => cx.stop_propagation();
    const row = (path, i) => h_flex().id(`backdrop-${i}`).h(58).flex_none().px(8).gap(12).items_center().rounded(8).cursor_pointer()
      .bg(i === this.at ? t.selected : "#00000000").when(i !== this.at, el => el.hover(s => s.bg(t.hover)))
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => { if (i === this.at) this.keep(cx); else this.go(i, cx); })
      .child(div().w(74).h(46).flex_none().rounded(5).overflow_hidden().border_1().border_color(t.border).bg(t.chrome).flex().items_center().justify_center()
        .when(path, el => el.child(this.thumb(path))))
      .child(div().flex_1().min_w(0).truncate().text_color(i === this.at ? t.foreground : t.muted)
        .child(path ? path.slice(DIR.length + 1).replace(/\.[^.]*$/, "") : "없음"))
      .when(this.before && (this.levels.includes(this.before.level) ? path === this.before.path : !path),
        el => el.child(div().flex_none().text_size(11).text_color(t.dim).child("사용 중")));
    const step = (id, label, by) => h_flex().id(id).size(24).flex_none().items_center().justify_center().rounded(6).cursor_pointer()
      .text_color(t.muted).hover(s => s.bg(t.hover)).on_mouse_down("left", stop).on_click((_e, cx) => this.strength(by, cx)).child(label);
    return v_flex().id("backdrops").track_focus(this.handle).w(420).p(12).gap(8).bg(t.popover).text_size(13).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") closeOverlay(props().overlay);
        else if (blocked) return;
        else if (e.key === "up" || e.key === "down") this.go(this.at + (e.key === "up" ? -1 : 1), cx);
        else if (e.key === "left" || e.key === "right") this.strength(e.key === "left" ? -1 : 1, cx);
        else if (e.key === "enter") this.keep(cx);
        else return;
        cx.stop_propagation();
      })
      .child(div().px(10).pt(4).pb(2).text_size(15).font_semibold().child("배경"))
      .when(blocked, el => el.child(div().px(10).pb(8).text_color(t.muted).child(blocked ?? "")))
      .when(!blocked, el => el
        .child(v_flex().id("backdrop-list").max_h(420).overflow_y_scroll().track_scroll(this.scroll).gap(2)
          .children([null, ...this.files].map(row)))
        .child(h_flex().px(10).pt(4).items_center().justify_between()
          .child(h_flex().gap(6).items_center().text_color(t.muted).child("비침")
            .child(step("backdrop-less", "−", -1))
            .child(div().w(36).text_center().text_color(this.at ? t.foreground : t.dim).child(this.at ? `${this.level}%` : "—"))
            .child(step("backdrop-more", "+", 1)))
          .child(h_flex().id("backdrop-add").h(28).px(10).items_center().rounded(7).border_1().border_color(t.border).cursor_pointer()
            .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_mouse_down("left", stop).on_click((_e, cx) => this.add(cx)).child(this.adding ? "추가하는 중…" : "그림 추가…"))))
      .child(h_flex().px(10).pt(8).gap(14).border_t(1).border_color(t.border).text_size(11.5).text_color(t.dim)
        .children(blocked ? ["Esc  닫기"] : ["↑↓  미리 보기", "←→  비침", "Enter  적용", "Esc  되돌리기"]));
  }
}
