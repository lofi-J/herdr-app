// A lazy file browser for the focused pane's folder, with bounded read-only previews.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, Input, InputState, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window, props, run, nextCommand } from "herdr";
import { inside, match, names } from "./search.js";

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

function location() {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}
const key = () => JSON.stringify(location());
const under = (root, path) => `${root.endsWith("/") ? root : root + "/"}${path}`;
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const PER_FOLDER = 500, TOTAL = 5000, ROW = 28;

async function directory(path, on) {
  const windowsDirectory = async () => {
    // Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
    // Links keep directory attributes even when dangling; check their target.
    // Other reparse points (OneDrive's folders) have no LinkType and are folders.
    // PowerShell reads curly single quotes as quotes too, so they're doubled like '.
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows" && !settings()?.wsl) return windowsDirectory();
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

export default class Files extends View {
  init(_props, cx) {
    this.saved = new Map();
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
    this.handle = cx.focus_handle(); this.scroll = ScrollHandle.new(); this.cursor = null;
    // Searching: the query, what it found ({ rows, total }, null until the names are read) and the chosen one's path (with its line).
    this.query = ""; this.found = null; this.hit = null;
    this.contents = false; // whether it looks in the files instead of at their names
    this.searches = 0; // the newest one wins
    this.input = InputState.new({ placeholder: "파일 검색" });
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.input.on("change", (_e, cx) => this.search(cx));
    this.input.on("submit", (_e, cx) => {
      const rows = this.listed(), row = rows[this.cursorIndex(rows)];
      if (!this.query || !row) return;
      this.handle.focus(); // the preview takes the keyboard from the list
      this.activate(row, cx);
    });
    // pane.go (cmd-alt-arrows) hands the keyboard over with a "focus" command.
    cx.spawn(async cx => {
      for (;;) {
        if (await nextCommand() !== "focus") continue;
        (this.code ?? this.handle).focus();
        this.entering = true;
        cx.notify();
      }
    });
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
    // Losing the keyboard doesn't redraw a mod by itself; redraw only when it changed.
    cx.timer.every(150, cx => { if (this.handle.is_focused() !== this.keyboard) cx.notify(); });
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  current(context) {
    return this.context === context && key() === context.key;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? under(root, path) : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, { folders: this.folders, file: this.file, cursor: this.cursor });
        this.context.watch?.pending?.cancel();
      }
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, dirtyAt: 0 }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Set(); this.marks = {}; this.show(null); this.error = null; this.limited = false;
      this.loading = false; this.cursor = saved?.cursor ?? null;
      if (saved?.file) this.show(saved.file, cx);
      if (this.query) this.search(cx);
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: visiting || context.catchUp,
      allowInactive: visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt;
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        if (!this.current(context)) return;
        const marks = {};
        let covered = dirtyAtListing;
        if (top?.code === 0) {
          const root = top.stdout.trim();
          const scan = await repoStatus(root, on, request, cx, () => this.context === context);
          if (!scan || !this.current(context)) return;
          const { status, started, pollAt, watchAt } = scan;
          context.lastStatus = started;
          context.pollAt = pollAt;
          context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[under(root, entry.slice(3))] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        } else {
          context.watchAt = Date.now();
        }
        if (!this.current(context)) return;
        if (context.dirtyAt <= covered) context.dirtyAt = 0;
        this.marks = marks; this.error = null;
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  // `at`: the line found in it, { line, hit }, to select there.
  show(path, cx, at) {
    this.code?.release(); this.code = null; this.file = path; this.fileError = null;
    if (!path || !cx) return;
    const context = this.context, root = this.root, on = this.on;
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(under(root, path), { on });
        if (this.file !== path || !this.current(context)) return;
        if (text === null) { this.fileError = "This file is no longer available"; return; }
        if (text.includes("\0")) { this.fileError = "Binary file · no text preview"; return; }
        const t = theme(), ext = path.includes(".") ? path.split(".").pop() : "txt";
        const most = at ? 1100000 : 400000; // a line found can be at the end of the largest file searched
        this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: true,
          value: text.length > most ? text.slice(0, most) + "\n… (file truncated)" : text,
          syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
        if (at) {
          let start = 0;
          for (let i = 1; i < at.line && start >= 0; i++) start = text.indexOf("\n", start) + 1 || -1;
          const end = text.indexOf("\n", start), line = text.slice(start, end < 0 ? text.length : end);
          const column = at.hit ? Math.max(0, line.indexOf(at.hit)) : 0, code = this.code;
          // Once it's drawn, so that it scrolls there.
          if (start >= 0) cx.timer.after(60, () => { if (this.code === code) code.set_selected_range({ start: start + column, end: start + column + at.hit.length }); });
        }
        // Opened from the tree: the arrows now move through the text.
        if (this.handle.is_focused()) this.code.focus();
      } catch { if (this.file === path && this.current(context)) this.fileError = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { cx.notify(); }
    });
  }

  // Searches the names read before at once, and reads them again when they are older than 10 seconds.
  search(cx) {
    const query = this.input.value().trim(), context = this.context, known = context?.names;
    if (query !== this.query) { this.hit = null; this.scroll.scroll_to_item(0); }
    this.query = query; this.searchError = null;
    const ticket = ++this.searches;
    this.looking = false;
    if (this.contents) return this.searchInside(cx, ticket);
    this.found = query && known?.files ? match(known.files, query) : null;
    cx.notify();
    if (!query || !context?.cwd || known?.reading || Date.now() - (known?.at ?? 0) < 10000) return;
    const next = context.names = { files: known?.files, reading: true };
    cx.spawn(async cx => {
      try { next.files = await names(context.cwd, context.on); }
      catch (e) { if (this.context === context && !this.contents) this.searchError = String(e); }
      finally {
        next.reading = false; next.at = Date.now();
        if (this.context === context && this.query && !this.contents && next.files) this.found = match(next.files, this.query);
        cx.notify();
      }
    });
  }

  // What was found before stays until the answer is there.
  searchInside(cx, ticket) {
    const { query, context } = this;
    this.looking = query.length > 1 && Boolean(context?.cwd);
    if (!this.looking) this.found = null;
    cx.notify();
    if (!this.looking) return;
    cx.timer.after(200, cx => { // not for each letter
      if (ticket !== this.searches) return;
      cx.spawn(async cx => {
        let found = null, error = null;
        try { found = await inside(context.cwd, query, context.on); } catch (e) { error = e?.message ?? String(e); }
        if (ticket !== this.searches || this.context !== context) return;
        this.found = found; this.searchError = error; this.looking = false;
        cx.notify();
      });
    });
  }

  lookIn(contents, cx) {
    if (contents === this.contents) return;
    this.contents = contents; this.found = null; this.hit = null;
    this.search(cx);
  }

  clearSearch(cx) { this.searches++; this.looking = false; this.input.set_value(""); this.query = ""; this.found = null; this.hit = null; this.handle.focus(); cx.notify(); }

  listed() { return this.query ? this.found?.rows ?? [] : this.visible(); }

  // The tree's visible rows, top to bottom.
  visible(prefix = "", depth = 0, out = []) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      out.push({ path, parent: prefix, name: entry.name, dir: entry.dir, depth });
      if (entry.dir && this.folders.has(path)) this.visible(path, depth + 1, out);
    }
    return out;
  }

  // The cursor's row; if it is gone (deleted, folded away), its nearest visible parent.
  cursorIndex(rows) {
    if (this.query) return Math.max(rows.length ? 0 : -1, rows.findIndex(row => (row.key ?? row.path) === this.hit));
    for (let path = this.cursor; path; path = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : null) {
      const i = rows.findIndex(row => row.path === path);
      if (i >= 0) return i;
    }
    return -1;
  }

  activate(row, cx) {
    if (this.query) this.hit = row.key ?? row.path; else this.cursor = row.path;
    if (row.dir) this.toggle(row.path, cx);
    else { this.show(row.path, cx, row.line ? row : null); cx.notify(); }
  }

  back(cx) {
    this.show(null);
    this.handle.focus();
    const i = this.cursorIndex(this.listed());
    if (i >= 0) this.scroll.scroll_to_item(i);
    cx.notify();
  }

  onKey(e, cx) {
    if (e.keystroke !== e.key) return; // Chords belong to keys.json.
    if (this.file) {
      if (e.key === "escape" || (!this.code && (e.key === "left" || e.key === "backspace"))) { cx.stop_propagation(); this.back(cx); }
      return;
    }
    if (e.key === "escape" && (this.query || this.typing)) { cx.stop_propagation(); this.clearSearch(cx); return; }
    if (e.key === "tab" && (this.query || this.typing)) { cx.stop_propagation(); this.lookIn(!this.contents, cx); return; }
    if (this.typing && !["up", "down", "pageup", "pagedown"].includes(e.key)) return; // the rest edit the text
    if (e.key === "/") { cx.stop_propagation(); this.input.focus(); return; }
    if (e.key === "escape") {
      const pane = focused()?.pane;
      if (pane) { cx.stop_propagation(); run("pane.focus", { pane }); cx.notify(); }
      return;
    }
    const rows = this.listed(), at = this.cursorIndex(rows), row = rows[at], last = rows.length - 1;
    const page = Math.max(1, Math.floor(this.scroll.viewport_size().height / ROW) - 1);
    const go = i => {
      if (last < 0) return;
      const to = Math.max(0, Math.min(last, i));
      if (this.query) this.hit = rows[to].key ?? rows[to].path; else this.cursor = rows[to].path;
      this.scroll.scroll_to_item(to);
    };
    switch (e.key) {
      case "down": go(at + 1); break;
      case "up": go(at < 0 ? last : at - 1); break;
      case "pagedown": go(at + page); break;
      case "pageup": go(at - page); break;
      case "home": go(0); break;
      case "end": go(last); break;
      case "right":
        if (!row) go(0);
        else if (row.dir && !this.folders.has(row.path)) this.activate(row, cx);
        else if (row.dir && rows[at + 1]?.parent === row.path) go(at + 1);
        break;
      case "left":
        if (row?.dir && this.folders.has(row.path)) this.activate(row, cx);
        else if (row?.parent) go(rows.findIndex(r => r.path === row.parent));
        break;
      case "enter": case "space": if (row) this.activate(row, cx); break;
      default: return;
    }
    cx.stop_propagation();
    cx.notify();
  }

  rows(t) {
    const rows = this.listed(), keyboard = this.keyboard || (this.typing && Boolean(this.query));
    let at = this.cursorIndex(rows);
    // Arriving by key with nothing selected: start on the first row, once the files are listed.
    if (this.entering && rows.length) {
      this.entering = false;
      if (at < 0 && !this.query) { at = 0; this.cursor = rows[0].path; }
    }
    return rows.map((row, i) => {
      if (row.line) return this.lineRow(t, row, i === at, keyboard);
      const { path, dir, depth, name, folder } = row, open = this.folders.has(path), mark = this.marks[under(this.root, path)];
      return h_flex().id(`file-${path}`).h(ROW).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer()
        .border_1().border_color(i === at && keyboard ? t.accent : "#00000000")
        .when(i === at, el => el.bg(keyboard ? t.selected : t.raised))
        .when(i !== at, el => el.hover(s => s.bg(t.hover)))
        .on_click((_e, cx) => this.activate(row, cx))
        .child(dir ? svg(`mods/herdr-home-files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/herdr-home-files/${dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().min_w(0).truncate().when(!folder, el => el.flex_1()).child(name))
        .when(Boolean(folder), el => el.child(div().flex_1().min_w(40).truncate().text_size(11.5).text_color(t.dim).child(folder)))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark)));
    });
  }

  // A line found in a file; the first of each file with the file's name over it.
  lineRow(t, row, on, keyboard) {
    const { head, path, line, before, hit, after } = row, mark = this.marks[under(this.root, path)];
    return v_flex().id(`line-${row.key}`).flex_none().cursor_pointer().on_click((_e, cx) => this.activate(row, cx))
      .when(Boolean(head), el => el.child(h_flex().h(ROW).flex_none().mt(2).px(8).gap(7).items_center()
        .child(svg("mods/herdr-home-files/file.svg").size(14).flex_none().text_color(t.muted))
        .child(div().min_w(0).truncate().font_medium().child(head.name))
        .child(div().flex_1().min_w(40).truncate().text_size(11.5).text_color(t.dim).child(head.folder))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark)))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(`${head.count}`))))
      .child(h_flex().h(24).flex_none().px(8).gap(8).items_center().rounded(6).overflow_hidden().text_size(12)
        .border_1().border_color(on && keyboard ? t.accent : "#00000000")
        .when(on, el => el.bg(keyboard ? t.selected : t.raised)).when(!on, el => el.hover(s => s.bg(t.hover)))
        .child(div().w(34).flex_none().text_right().text_size(11).text_color(t.dim).child(`${line}`))
        .child(h_flex().flex_1().min_w(0).overflow_hidden().whitespace_nowrap().text_color(t.muted)
          .child(div().flex_none().child(before))
          .child(div().flex_none().rounded(3).bg(t.selection).text_color(t.foreground).child(hit))
          .child(div().flex_1().min_w(0).truncate().child(after))));
  }

  // What it looks at, and how much it found.
  searchTabs(t) {
    const { total, more } = this.found ?? {};
    const tab = (label, contents) => div().id(`files-look-${contents}`).px(8).py(2).rounded(5).cursor_pointer().text_color(this.contents === contents ? t.foreground : t.dim)
      .when(this.contents === contents, el => el.bg(t.selected)).when(this.contents !== contents, el => el.hover(s => s.bg(t.hover)))
      .tooltip(`${label} 검색 (Tab)`).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => this.lookIn(contents, cx)).child(label);
    return h_flex().flex_none().h(24).px(8).gap(3).items_center().text_size(11.5).child(tab("이름", false)).child(tab("내용", true)).child(div().flex_1())
      .child(div().flex_none().pr(4).text_color(t.dim).child(this.looking ? "찾는 중…" : total === undefined ? "" : this.contents ? `${total}${more ? "+" : ""}줄` : `${total}개`));
  }

  searchField(t) {
    return h_flex().flex_none().h(30).mx(8).mt(6).mb(2).px(9).gap(7).items_center().rounded(7).border(1).border_color(this.typing ? t.accent : t.input)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(svg("mods/workspace-chrome/search.svg").size(13).flex_none().text_color(t.dim))
      .child(Input.new(this.input).flex_1().text_size(12.5).text_color(t.foreground))
      .when(Boolean(this.query), el => el
        .child(div().id("files-search-clear").flex_none().p(3).rounded(5).cursor_pointer().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
          .accessibility_label("검색 지우기").tooltip("검색 지우기 (Esc)").on_click((_e, cx) => this.clearSearch(cx)).child(svg("mods/workspace-chrome/x.svg").size(11))))
      .when(!this.query && !this.typing, el => el.child(div().flex_none().px(5).rounded(4).border_1().border_color(t.border).text_size(10.5).text_color(t.dim).child("/")));
  }

  // Under the results: why there are none, or that there are more.
  searchNote(t) {
    const { rows, total, more } = this.found ?? {}, inside = this.contents;
    const text = this.searchError ? this.searchError
      : !this.found ? inside && this.query.length < 2 ? "두 글자 이상 입력하세요" : "찾는 중…"
      : !total ? inside ? "이 내용이 있는 파일이 없습니다" : "일치하는 파일이 없습니다"
      : total > rows.length ? `${total}${more ? "+" : ""}${inside ? "줄" : "개"} 중 ${rows.length}${inside ? "줄" : "개"}만 표시합니다. 검색어를 더 입력하세요.` : null;
    return text ? [div().p(8).text_size(12).text_color(t.dim).child(text)] : [];
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme();
    const font = this.code ? settings() : null;
    const bare = props()?.bare === true;
    this.keyboard = this.handle.is_focused();
    return v_flex().id("files").track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx)).size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, el => el.text_size(12.5))
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .when(Boolean(this.file), el => el.child(div().id("files-back").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => this.back(cx)).child("←")))
        .child((bare ? div().font_medium() : div().font_semibold()).child("Files"))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(bare ? 12.5 : 12).text_color(t.dim).child(this.file ?? this.root?.split(/[\\/]/).pop() ?? "")))
      .when(!this.file, el => el.child(this.searchField(t)))
      .when(!this.file && Boolean(this.query || this.typing), el => el.child(this.searchTabs(t)))
      .when(!this.file, el => el.child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).p(6)
        .on_mouse_down("left", (_e, cx) => { this.handle.focus(); cx.notify(); })
        .children(this.rows(t))
        .when(Boolean(this.query), el => el.children(this.searchNote(t)))
        .when(!this.query && (Boolean(this.error) || !this.entries.get("")?.length), el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
        .when(!this.query && this.limited, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")))))
      .when(Boolean(this.file), el => el.child(this.code
        ? Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0)
        : div().p(12).text_color(t.dim).child(this.fileError || "Loading file…")));
  }
}
