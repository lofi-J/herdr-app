// Gitea: a window over the layout with the pull requests and issues of the repository the
// person was in when it opened. The list is on the left, all of the chosen one on the right.
// Issues are grouped by milestone, unless turned off (M) or searching.
// It only reads; Enter opens the chosen one in the browser. gitea.js does the reading.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, Avatar, AvatarImage, Input, InputState, ScrollHandle, TextView } from "gpui-base";
import { checking, closeOverlay, exec, focused, home, props, setShared, settings, shared, spaces, theme, window } from "herdr";
import { allIssues, Avatars, byNumber, closed, detail, failure, link, list, locate, loginOf, milestones, Requests } from "./gitea.js";

const ME = "mods/herdr-home-gitea", REFRESH = 60000, WIDTH = 1360, HEIGHT = 820, LIST = 420, PAGE = 50, GROUPED = "gitea.grouped";
const KINDS = { issue: { label: "이슈", icon: `${ME}/icons/issue.svg` }, pr: { label: "PR", icon: `${ME}/icons/pull-request.svg` } }; // the tabs, in order
const CHECKS = { success: ["성공", "done"], failure: ["실패", "blocked"], error: ["오류", "blocked"], pending: ["진행 중", "working"], warning: ["경고", "working"] };
const REVIEWS = { approved: ["승인", "done"], changes_requested: ["수정 요청", "blocked"], request_changes: ["수정 요청", "blocked"], comment: ["리뷰", "dim"], commented: ["리뷰", "dim"] };
const WIDTHS = [0.82, 0.64, 0.9, 0.71, 0.86, 0.58, 0.78, 0.67]; // of the placeholder lines, uneven as titles are
let kept = {}; // root -> { lists, details, open }: what the last window read, so the next one starts with it
// A milestone's due date in words, and whether it's past. Its day is the server's, whatever the time zone here.
function due(iso) {
  const [y, m, d] = String(iso ?? "").slice(0, 10).split("-").map(Number);
  if (!y || y < 2000) return null;
  const now = new Date(), days = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  return { text: `${m}월 ${d}일 (${days < 0 ? `${-days}일 지남` : days ? `${days}일 남음` : "오늘"})`, past: days < 0 };
}
const stop = (_e, cx) => cx.stop_propagation();

function ago(iso) {
  const m = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
  if (!Number.isFinite(m)) return "";
  return m < 1 ? "방금" : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.floor(m / 60)}시간 전` : `${Math.floor(m / 1440)}일 전`;
}

// An item's state: its words and theme color.
function stateOf(kind, x) {
  if (x.state === "merged") return ["머지됨", "ansi5"];
  if (x.state === "closed") return ["닫힘", kind === "pr" ? "blocked" : "dim"];
  if (kind === "issue") return ["열림", "done"];
  if (x.draft) return ["초안", "dim"];
  if (x.mergeable === false) return ["충돌", "blocked"];
  return { approved: ["승인됨", "done"], changes_requested: ["수정 요청", "blocked"] }[String(x.review_decision ?? "").toLowerCase()] ?? (x.review_decision === undefined ? ["열림", "done"] : ["리뷰 대기", "working"]);
}

export default class Gitea extends View {
  init(_props, cx) {
    this.repo = null; this.notice = null; // what stands in place of the lists
    this.lists = { pr: { items: [] }, issue: { items: [] } }; // and read: true once it was
    this.kind = Object.keys(KINDS)[0]; this.chosen = {}; // kind -> an entry's key
    this.open = {}; // milestone id -> whether its issues show; the first one's do until folded
    this.details = {}; // "pr-12" -> { at: its updated_at, reading, error, and the parts detail() gives }
    this.query = ""; this.hits = null; this.searches = 0; // the newest search wins
    this.loading = false; this.at = 0;
    this.requests = new Requests();
    this.past = { pr: { items: [], page: 0, more: true }, issue: { items: [], page: 0, more: true } }; // closed ones, only when asked for
    this.flat = PAGE; // how many of the issues show when not grouped
    this.avatars = new Avatars();
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "번호나 제목으로 검색 (닫힌 것도 포함)" });
    this.input.on("focus", () => { this.typing = true; });
    this.input.on("blur", () => { this.typing = false; });
    this.input.on("change", (_e, cx) => this.search(cx));
    this.input.on("submit", () => this.handle.focus());
    if (checking()) return;
    const space = spaces().find(s => s.active);
    this.remote = Boolean(space?.machine);
    this.cwd = focused()?.cwd ?? space?.folder ?? home();
    this.handle.focus();
    this.load(cx);
    cx.timer.every(1000, cx => { this.requests.tick(); if (this.requests.state?.seconds) cx.notify(); });
    cx.timer.every(5000, cx => { if (window()?.visible && this.repo?.root && Date.now() - this.at > REFRESH) this.load(cx); });
  }

  // ---- Reading ------------------------------------------------------------------------

  load(cx, fresh = false) {
    if (this.loading) return;
    this.loading = true; cx.notify();
    if (fresh) {
      for (const d of Object.values(this.details)) d.at = null; // read again once shown
      for (const p of Object.values(this.past)) if (p.page) this.older(cx, p, 1);
    }
    cx.spawn(async cx => {
      try {
        if (this.remote) { this.notice = { kind: "none", title: "다른 컴퓨터의 space입니다", detail: "이 창은 이 컴퓨터에 있는 저장소만 보여 줍니다." }; return; }
        if (!this.repo?.root) this.repo = { ...await locate(this.cwd), requests: this.requests };
        if (this.repo.notice) { this.notice = this.repo.notice; return; }
        const old = kept[this.repo.root];
        if (old && old.lists !== this.lists) { Object.assign(this, old); this.settle(cx); cx.notify(); }
        else if (!old) kept[this.repo.root] = { lists: this.lists, details: this.details, open: this.open, past: this.past };
        await Promise.all(Object.keys(KINDS).map(async kind => {
          const show = found => { this.lists[kind] = { ...this.lists[kind], ...found, read: true }; this.notice = null; this.settle(cx); cx.notify(); };
          if (kind === "pr") { // as many pages as were asked for
            const pages = await Promise.all(Array.from({ length: this.lists.pr.pages ?? 1 }, (_, i) => list(this.repo, kind, "", i + 1)));
            return show({ items: pages.flatMap(p => p.items), more: pages.at(-1).more });
          }
          const groups = milestones(this.repo).catch(() => []);
          // The first page alone only where there's nothing yet.
          const found = await allIssues(this.repo, async items => { const g = await groups; if (!this.lists.issue.read) show({ items, milestones: g, more: true }); });
          show({ ...found, milestones: await groups });
        }));
      } catch (e) {
        // What was read before stays on a passing failure.
        const why = failure(e, this.repo?.host);
        if (this.lists.pr.items.length || this.lists.issue.items.length) this.stale = why.title; else this.notice = why;
        return;
      } finally { this.loading = false; this.at = Date.now(); cx.notify(); }
      this.stale = null;
      this.settle(cx);
      this.faces(cx, [...this.lists.pr.items, ...this.lists.issue.items].flatMap(x => [loginOf(x.author), ...(x.assignees ?? []).map(loginOf)]));
    });
  }

  refresh(cx) { this.load(cx, true); if (this.query) this.search(cx); }

  faces(cx, logins, urls) {
    cx.spawn(async cx => { await this.avatars.fetch(this.repo, logins, urls); cx.notify(); });
  }

  // ---- More -----------------------------------------------------------------------------

  // What the button under the list would bring: { label, go }, or null when there's no more.
  get next() {
    const kind = this.kind, lists = this.lists[kind], past = this.past[kind], name = KINDS[kind].label;
    if (this.query) {
      if (!this.hits?.more?.[kind]) return null;
      return { label: "검색 결과", go: cx => this.fetch(cx, async () => {
        const hits = this.hits, page = (hits.page[kind] ?? 1) + 1, found = await list(this.repo, kind, this.query, page);
        hits[kind] = this.join(hits[kind], found.items); hits.page[kind] = page; hits.more[kind] = found.more;
      }) };
    }
    if (!lists.read) return null;
    const left = kind === "issue" && !this.grouped ? lists.items.length - this.flat : 0;
    if (left > 0) return { label: `열린 이슈 ${left}개 남음`, go: cx => { this.flat += PAGE; cx.notify(); } };
    if (kind === "pr" && lists.more) return { label: "열린 PR", go: cx => this.fetch(cx, async () => {
      const page = (lists.pages ?? 1) + 1, found = await list(this.repo, kind, "", page);
      this.lists.pr = { ...this.lists.pr, items: this.join(this.lists.pr.items, found.items), more: found.more, pages: page };
    }) };
    return past.more ? { label: `닫힌 ${name}`, go: cx => this.fetch(cx, () => this.older(cx, past, past.page + 1)) } : null;
  }

  join(a, b) { return [...a, ...b.filter(x => !a.some(y => y.number === x.number))]; }

  // A page of the closed ones; the first replaces what was there.
  async older(cx, past, page) {
    const kind = past === this.past.pr ? "pr" : "issue";
    try {
      const found = await closed(this.repo, kind, page);
      Object.assign(past, { items: page === 1 ? found.items : this.join(past.items, found.items), page, more: found.more });
    } catch (e) { if (page > 1 || !past.page) throw e; } // a refresh that fails leaves what was read
    cx.notify();
  }

  fetch(cx, read) {
    if (this.adding) return;
    this.adding = true; this.addError = null; cx.notify();
    cx.spawn(async cx => {
      try { await read(); } catch (e) { this.addError = failure(e, this.repo.host).title; }
      finally { this.adding = false; cx.notify(); }
    });
  }

  // What the list has already shows at once; the server's answer, once the typing stops, adds the rest.
  search(cx) {
    const text = this.query = this.input.value().trim(), ticket = ++this.searches;
    this.hits = null; this.searchError = null; this.addError = null;
    this.settle(cx); cx.notify();
    if (!text || !this.repo?.root) return;
    cx.timer.after(350, cx => {
      if (ticket !== this.searches) return;
      cx.spawn(async cx => {
        let hits = { pr: [], issue: [], page: {}, more: {} }, error = null;
        try {
          const number = /^#?(\d+)$/.exec(text)?.[1];
          if (number) { const one = await byNumber(this.repo, number); if (one) hits[one.kind].push(one.item); }
          else { const [pr, issue] = await Promise.all([list(this.repo, "pr", text), list(this.repo, "issue", text)]); hits = { pr: pr.items, issue: issue.items, page: {}, more: { pr: pr.more, issue: issue.more } }; }
        } catch (e) { error = failure(e, this.repo.host).title; }
        if (ticket !== this.searches) return;
        this.hits = hits; this.searchError = error;
        // A match only in the other tab: go there.
        const other = this.kind === "pr" ? "issue" : "pr";
        if (!this.items().length && this.items(other).length) this.kind = other;
        this.settle(cx); cx.notify();
      });
    });
  }

  items(kind = this.kind) {
    if (!this.query) return this.lists[kind].items;
    const all = this.join(this.lists[kind].items, this.past[kind].items);
    const text = this.query.toLowerCase(), number = /^#?(\d+)$/.exec(text)?.[1];
    const own = all.filter(x => number ? String(x.number).startsWith(number) : x.title.toLowerCase().includes(text));
    const found = [...own, ...(this.hits?.[kind] ?? []).filter(x => !own.some(o => o.number === x.number))];
    return number ? found.sort((a, b) => (String(b.number) === number) - (String(a.number) === number)) : found;
  }

  get grouped() { return this.kind === "issue" && !this.query && shared(GROUPED) !== false; }

  // The open issues' milestones as { id, title, items, ... }, those without one last.
  groups() {
    const { items, milestones = [] } = this.lists.issue, groups = new Map(milestones.map(m => [m.id, { ...m, items: [] }])), none = { id: 0, title: "마일스톤 없음", items: [] };
    for (const x of items) {
      const m = x.milestone;
      if (m && !groups.has(m.id)) groups.set(m.id, { ...m, items: [] });
      (m ? groups.get(m.id) : none).items.push(x);
    }
    const past = { id: "closed", title: "닫힌 이슈", items: this.closed("issue"), open: this.open.closed ?? true };
    return [...groups.values(), none, past].filter(g => g.items.length).map((g, i) => ({ ...g, open: this.open[g.id] ?? g.open ?? i === 0 }));
  }

  // One can have been opened again since.
  closed(kind) { return this.past[kind].items.filter(x => !this.lists[kind].items.some(o => o.number === x.number)); }

  // What the list shows, top to bottom: { key, item, group } or a group's own { key, group }.
  entries() {
    if (this.grouped) return this.groups().flatMap(group => [{ key: `m${group.id}`, group }, ...group.open ? group.items.map(item => ({ key: item.number, item, group })) : []]);
    const items = this.items();
    return (this.query ? items : [...this.kind === "issue" ? items.slice(0, this.flat) : items, ...this.closed(this.kind)]).map(item => ({ key: item.number, item }));
  }

  current(entries = this.entries()) {
    return entries.find(e => e.key === this.chosen[this.kind]) ?? entries.find(e => e.item) ?? entries[0] ?? null;
  }

  fold(group, open, cx) {
    this.open[group.id] = open;
    this.choose(`m${group.id}`, cx);
  }

  group(cx) { setShared(GROUPED, shared(GROUPED) === false); this.settle(cx); cx.notify(); }

  // ---- Choosing -----------------------------------------------------------------------

  // After the list or the choice changed: keep the chosen row in view and read all of it.
  settle(cx) {
    const entries = this.entries(), entry = this.current(entries), item = entry?.item, kind = this.kind;
    const at = entries.indexOf(entry);
    if (entry) this.scroll.scroll_to_item(at === entries.length - 1 && this.next ? at + 1 : at); // the button with the last one
    if (!item) return;
    const key = `${kind}-${item.number}`, known = this.details[key];
    if (known && known.at === item.updated_at && !known.error) return;
    cx.timer.after(known ? 0 : 150, cx => { // not for each row passed on the way
      if (this.kind !== kind || this.current()?.key !== item.number || this.details[key]?.reading) return;
      const d = this.details[key] = { ...this.details[key], at: item.updated_at, reading: true, error: null };
      cx.spawn(async cx => {
        try {
          await detail(this.repo, kind, item.number, part => {
            Object.assign(d, part); cx.notify();
            const said = [...part.comments ?? [], ...part.reviews ?? []], x = part.item;
            this.faces(cx, [...x ? [x.author, ...x.assignees ?? [], ...x.reviewers ?? []].map(loginOf) : [], ...said.map(s => s.who)],
              Object.fromEntries(said.filter(s => s.picture).map(s => [s.who, s.picture])));
          });
        } catch (e) { d.error = failure(e, this.repo.host).title; }
        finally { d.reading = false; cx.notify(); }
      });
    });
  }

  choose(key, cx) { this.chosen[this.kind] = key; this.settle(cx); cx.notify(); }

  show(kind, cx) { this.kind = kind; this.settle(cx); cx.notify(); }

  browse(url) { if (/^https?:\/\//.test(url ?? "")) exec("open", [url]).catch(() => {}); }

  address({ item, group }) { return item ? link(this.repo, this.kind, item.number) : Number(group.id) > 0 && this.repo.base && `${this.repo.base}/milestone/${group.id}`; }

  onKey(e, cx) {
    if (e.keystroke === "cmd-r") { cx.stop_propagation(); return this.refresh(cx); }
    if (e.keystroke !== e.key) return; // Other chords belong to keys.json.
    const move = { up: -1, down: 1 }[e.key], entries = this.entries(), entry = this.current(entries), group = entry?.group;
    if (move) { const to = entries[entries.indexOf(entry) + move]; if (to) this.choose(to.key, cx); }
    else if (e.key === "tab") this.show(this.kind === "pr" ? "issue" : "pr", cx);
    else if (e.key === "escape" && (this.typing || this.query)) { this.input.set_value(""); this.search(cx); this.handle.focus(); }
    else if (e.key === "escape") closeOverlay(props().overlay);
    else if (this.typing) return;
    else if (e.key === "/") this.input.focus();
    else if (e.key === "enter") { if (entry) this.browse(this.address(entry)); }
    else if (e.key === "l") this.next?.go(cx);
    else if (e.key === "m" && this.kind === "issue" && !this.query) this.group(cx);
    else if (e.key === "left" && group) { if (entry.item) this.choose(`m${group.id}`, cx); else this.fold(group, false, cx); }
    else if (e.key === "right" && group && !entry.item) { if (group.open) this.choose(group.items[0].number, cx); else this.fold(group, true, cx); }
    else return;
    cx.stop_propagation();
  }

  // ---- Drawing ------------------------------------------------------------------------

  // As designed, halfway to filling the app's window, or what it has room for (as Agent Radar's large size).
  box() {
    if (checking()) return { width: WIDTH, height: HEIGHT };
    const room = globalThis.window.viewport_size(), zoom = Number(settings().zoom) || 1;
    const fit = (own, all) => Math.floor(Math.min(Math.max(own, (own + all - 64) / 2), all - 32));
    return { width: fit(WIDTH, room.width / zoom), height: fit(HEIGHT, room.height / zoom) };
  }

  button(t, id, label, action, child) {
    return h_flex().id(id).size(28).flex_none().items_center().justify_center().rounded(7).cursor_pointer().text_color(t.dim)
      .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(label).accessibility_label(label).on_mouse_down("left", stop).on_click(action).child(child);
  }

  render() {
    const t = theme(), { width, height } = this.box(), at = new Date(this.at);
    const wait = this.requests?.state;
    const status = wait ? wait.again ? `응답이 늦어 다시 요청했습니다… ${wait.seconds}초` : `Gitea 응답 대기 중…${wait.seconds ? ` ${wait.seconds}초` : ""}` : this.stale ? `${this.stale} (이전 내용 표시 중)` : this.at ? `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")} 기준` : "";
    return v_flex().id("gitea").track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx)).w(width).h(height).overflow_hidden()
      .bg(t.popover).text_size(13).text_color(t.foreground)
      .child(h_flex().h(44).pl(16).pr(8).gap(8).flex_none().items_center().border_b(1).border_color(t.border)
        .child(svg(KINDS.pr.icon).size(16).text_color(t.dim))
        .child(div().font_semibold().child("Gitea"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(this.repo?.name ?? ""))
        .child(div().flex_none().text_size(12).text_color(wait?.again ? t.working : !wait && this.stale ? t.blocked : t.dim).child(status))
        .child(this.button(t, "gitea-refresh", "새로고침 (⌘R)", (_e, cx) => this.refresh(cx),
          this.loading || wait ? svg("mods/workspace-chrome/spinner.svg").size(14).spin(900) : svg(`${ME}/icons/refresh.svg`).size(14)))
        .child(this.button(t, "gitea-close", "닫기 (Esc)", () => closeOverlay(props().overlay), svg("mods/workspace-chrome/x.svg").size(14))))
      .child(this.notice ? this.standIn(t) : h_flex().flex_1().min_h(0).items_stretch()
        .child(this.side(t)).child(this.detail(t)))
      .child(h_flex().h(32).px(16).gap(16).flex_none().items_center().border_t(1).border_color(t.border).text_size(11.5).text_color(t.dim)
        .children(this.notice ? ["⌘R  새로고침", "Esc  닫기"] : ["↑↓  이동", ...this.grouped ? ["←→  접기/펼치기"] : [], "Tab  이슈/PR", ...this.kind === "issue" ? ["M  마일스톤 묶기"] : [], "/  검색", "L  더 불러오기", "Enter  브라우저로 열기", "⌘R  새로고침", "Esc  닫기"]));
  }

  standIn(t) {
    const { kind, title, detail, hint } = this.notice, color = { none: t.dim, setup: t.working }[kind] ?? t.blocked;
    return v_flex().flex_1().min_h(0).items_center().justify_center().gap(8)
      .child(svg(`${ME}/icons/${{ none: "folder", setup: "key" }[kind] ?? "alert"}.svg`).size(28).text_color(color))
      .child(div().text_size(15).font_semibold().child(title))
      .child(div().text_color(t.muted).child(detail))
      .when(Boolean(hint), el => el.child(div().mt(4).px(10).py(4).rounded(6).bg(t.raised).font_family(settings().font_family ?? "monospace").text_size(12).child(hint)));
  }

  side(t) {
    const entries = this.entries(), current = this.current(entries), waiting = Boolean(this.query) && !this.hits;
    const tab = kind => {
      const on = kind === this.kind, n = this.items(kind).length;
      return h_flex().id(`gitea-tab-${kind}`).flex_1().h(30).gap(7).items_center().justify_center().rounded(7).cursor_pointer()
        .text_color(on ? t.foreground : t.muted).when(on, el => el.bg(t.selected)).when(!on, el => el.hover(s => s.bg(t.hover)))
        .on_mouse_down("left", stop).on_click((_e, cx) => this.show(kind, cx))
        .child(svg(KINDS[kind].icon).size(14)).child(div().when(on, el => el.font_semibold()).child(KINDS[kind].label))
        .child(div().text_size(12).text_color(t.dim).child(this.lists[kind].read ? `${n}${!this.query && this.lists[kind].more ? "+" : ""}` : ""));
    };
    const empty = this.query ? this.searchError ?? "검색 결과가 없습니다" : this.kind === "pr" ? "열린 PR이 없습니다" : "열린 이슈가 없습니다";
    return v_flex().w(LIST).flex_none().min_h(0).border_r(1).border_color(t.border)
      .child(v_flex().flex_none().p(10).gap(8)
        .child(h_flex().gap(4).children(Object.keys(KINDS).map(tab)))
        .child(h_flex().gap(6).items_center().child(h_flex().flex_1().min_w(0).h(32).px(10).gap(8).items_center().rounded(7).border(1).border_color(t.input).on_mouse_down("left", stop)
          .child(svg("mods/workspace-chrome/search.svg").size(13).flex_none().text_color(t.dim))
          .child(Input.new(this.input).flex_1().text_size(13).text_color(t.foreground))
          .when(waiting, el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.dim).spin(900))))
          .when(this.kind === "issue" && !this.query, el => el.child(this.button(t, "gitea-group", this.grouped ? "묶지 않고 보기 (M)" : "마일스톤별로 묶기 (M)", (_e, cx) => this.group(cx),
            svg("mods/workspace-chrome/layers.svg").size(14)).when(this.grouped, el => el.bg(t.selected).text_color(t.foreground))))))
      // Over the list: at its end it would be out of sight.
      .when(entries.length > 0 && (waiting || Boolean(this.lists[this.kind].more && this.loading)), el => el.child(this.busy(t, waiting ? "서버에서 더 찾는 중…" : "나머지를 불러오는 중…").px(20).pb(8).text_size(12)))
      .child(entries.length
        ? v_flex().id("gitea-list").flex_1().min_h(0).px(10).pb(10).gap(2).overflow_y_scrollbar().track_scroll(this.scroll).children(entries.map(e => e.item ? this.row(t, e.item, e === current, Boolean(e.group)) : this.head(t, e.group, e === current)))
          .children(this.more(t))
        : !this.lists[this.kind].read || waiting ? this.ghostRows(t) : v_flex().px(10).gap(8).child(div().px(10).py(12).text_color(t.dim).child(empty)).children(this.more(t)));
  }

  // The button under the list, for what it doesn't have yet.
  more(t) {
    const next = this.next;
    if (!next && !this.adding) return [];
    return [v_flex().flex_none().pt(8).gap(6)
      .when(Boolean(this.addError), el => el.child(div().px(10).text_size(12).text_color(t.blocked).child(this.addError)))
      .child(h_flex().id("gitea-more").h(36).gap(8).items_center().justify_center().rounded(8).border(1).border_color(t.input)
        .when(!this.adding, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => { this.handle.focus(); next.go(cx); })).on_mouse_down("left", stop)
        .children(this.adding ? [this.busy(t, "불러오는 중…")] : ["더 불러오기", div().text_size(12).text_color(t.dim).child(next.label)]))];
  }

  // ---- While reading: the shape of what comes, breathing ------------------------------

  ghosts(el) { return el.loop("opacity", { from: 0.3, to: 0.75, period: 1400 }); }

  ghost(t, width, height = 10) { return div().w(width).h(height).flex_none().rounded(4).bg(t.input); }

  ghostRows(t) {
    return this.ghosts(v_flex().id("gitea-ghost-rows").flex_1().min_h(0).px(10).gap(2).overflow_hidden().children(WIDTHS.map(w =>
      h_flex().h(55).px(10).gap(10).flex_none().items_center().child(div().size(8).flex_none().rounded_full().bg(t.input))
        .child(v_flex().gap(9).child(this.ghost(t, Math.round(w * 340), 11)).child(this.ghost(t, Math.round(w * 170), 9))))));
  }

  ghostText(t, id) {
    return this.ghosts(v_flex().id(id).flex_none().gap(13).children(WIDTHS.map(w => this.ghost(t, `${w * 100}%`, 11))));
  }

  ghostDetail(t) {
    return v_flex().flex_1().min_w(0).px(24).py(22).gap(26)
      .child(this.ghosts(v_flex().id("gitea-ghost-head").gap(14).child(this.ghost(t, 130, 20)).child(this.ghost(t, "55%", 20)).child(this.ghost(t, 260)).child(this.ghost(t, 320))))
      .child(this.ghostText(t, "gitea-ghost-text"));
  }

  busy(t, text) {
    return h_flex().flex_none().gap(8).items_center().text_color(t.dim).child(svg("mods/workspace-chrome/spinner.svg").size(13).flex_none().spin(900)).child(text);
  }

  progress(t, { open_issues: left, closed_issues: done }) {
    return left + done > 0 ? { text: `${Math.floor(done / (left + done) * 100)}%`, bar: div().h(4).flex_1().min_w(0).rounded_full().overflow_hidden().bg(t.input)
      .child(div().h(4).w(`${done / (left + done) * 100}%`).rounded_full().bg(t.done)) } : null;
  }

  head(t, group, on) {
    const when = due(group.due_date), progress = this.progress(t, group);
    return h_flex().id(`gitea-group-${group.id}`).flex_none().px(8).py(8).gap(8).items_start().rounded(8).cursor_pointer()
      .when(on, el => el.bg(t.selected)).when(!on, el => el.hover(s => s.bg(t.hover)))
      .on_mouse_down("left", stop).on_click((_e, cx) => { this.handle.focus(); this.fold(group, !group.open, cx); })
      .child(svg(`mods/workspace-chrome/chevron-${group.open ? "down" : "right"}.svg`).mt(3).size(13).flex_none().text_color(t.dim))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(h_flex().gap(8).items_center().child(div().flex_1().min_w(0).truncate().font_semibold().child(group.title))
          .child(div().flex_none().text_size(12).text_color(t.muted).child(`${group.items.length}`)))
        .when(Boolean(progress || when), el => el.child(h_flex().gap(8).items_center().text_size(11.5).text_color(t.dim)
          .when(Boolean(progress), el => el.child(progress.bar).child(div().w(30).flex_none().text_right().child(progress.text)))
          .when(Boolean(when), el => el.child(div().w(118).flex_none().text_right().text_color(when.past ? t.blocked : t.dim).child(when.text))))));
  }

  milestone(t, group) {
    const when = due(group.due_date), progress = this.progress(t, group), fact = (name, el) => h_flex().gap(12).items_center().child(div().w(64).flex_none().text_color(t.dim).child(name)).child(el);
    return v_flex().id(`gitea-milestone-${group.id}`).flex_1().min_w(0).min_h(0).px(24).py(18).gap(18).overflow_y_scrollbar().on_mouse_down("left", stop)
      .child(h_flex().flex_none().gap(10).items_center().child(h_flex().flex_1().min_w(0).child(this.title(group.title, this.address({ group }))))
        .when(Number(group.id) > 0, el => el.child(this.outside(t, this.address({ group })))))
      .child(v_flex().flex_none().gap(7)
        .when(Boolean(progress), el => el.child(fact("진행률", h_flex().flex_1().gap(10).items_center().child(h_flex().w(220).child(progress.bar)).child(`${progress.text} · ${group.closed_issues}개 완료, ${group.open_issues}개 남음 (PR 포함)`))))
        .when(Boolean(when), el => el.child(fact("마감", div().text_color(when.past ? t.blocked : t.foreground).child(when.text))))
        .child(fact(group.id === "closed" ? "불러온 이슈" : "열린 이슈", div().child(`${group.items.length}개`))))
      .when(Boolean(group.description?.trim()), el => el.child(v_flex().flex_none().pt(16).border_t(1).border_color(t.border).child(this.markdown(t, `gitea-milestone-text-${group.id}`, group.description))));
  }

  // As wide as its text, so that only the text is the link.
  title(text, url) {
    return div().id("gitea-title").min_w(0).whitespace_normal().text_size(19).line_height("27px").font_semibold().child(text)
      .when(Boolean(url), el => el.cursor_pointer().hover(s => s.underline()).on_click(() => this.browse(url)));
  }

  outside(t, url) {
    return h_flex().id("gitea-open").flex_none().h(28).px(10).gap(6).items_center().rounded(7).border(1).border_color(t.input).text_size(12).cursor_pointer()
      .hover(s => s.bg(t.hover)).on_click(() => this.browse(url)).child(svg(`${ME}/icons/external.svg`).size(12)).child("브라우저로 열기");
  }

  row(t, x, on, inside) {
    const [label, color] = stateOf(this.kind, x), people = (x.assignees ?? []).map(loginOf).filter(Boolean);
    return h_flex().id(`gitea-${this.kind}-${x.number}`).flex_none().pl(inside ? 29 : 10).pr(10).py(8).gap(10).items_start().rounded(8).cursor_pointer()
      .when(on, el => el.bg(t.selected)).when(!on, el => el.hover(s => s.bg(t.hover)))
      .on_mouse_down("left", stop).on_click((_e, cx) => { this.handle.focus(); this.choose(x.number, cx); })
      .child(div().id(`gitea-dot-${x.number}`).mt(6).size(8).flex_none().rounded_full().bg(t[color]).tooltip(label))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(7).child(div().flex_none().text_color(t.dim).child(`#${x.number}`)).child(div().flex_1().min_w(0).truncate().child(x.title)))
        .child(h_flex().gap(8).items_center().text_size(12).text_color(t.muted)
          .child(div().flex_none().text_color(t[color]).child(label))
          .child(h_flex().flex_1().min_w(0).gap(8).overflow_hidden().children(people.length ? people.map(p => this.person(t, p)) : [div().text_color(t.dim).child("담당자 없음")]))
          .child(div().flex_none().text_color(t.dim).child(ago(x.updated_at)))));
  }

  person(t, login, size = 15) {
    const path = this.avatars.path(login);
    return h_flex().flex_none().gap(5).items_center()
      .child(path ? Avatar.new().size(size).flex_none().rounded_full().overflow_hidden().image(AvatarImage.new(path).size_full().rounded_full())
        : h_flex().size(size).flex_none().rounded_full().bg(t.raised).items_center().justify_center().child(svg(`${ME}/icons/user.svg`).size(size - 4).text_color(t.muted)))
      .child(login);
  }

  badge(t, label, color) {
    return div().flex_none().px(8).py(2).rounded(6).bg(t[color] + "26").text_size(12).font_semibold().text_color(t[color]).child(label);
  }

  markdown(t, id, text) {
    return text.trim() ? TextView.markdown(id, text).selectable(true).raw_html(false).on_link_click(url => this.browse(url))
      : div().text_color(t.dim).child("내용이 없습니다");
  }

  detail(t) {
    const kind = this.kind, entry = this.current(), row = entry?.item;
    if (!entry) return !this.lists[kind].read || (this.query && !this.hits) ? this.ghostDetail(t) : div().flex_1();
    if (!row) return this.milestone(t, entry.group);
    const key = `${kind}-${row.number}`, read = this.details[key] ?? {}, x = { ...row, ...read.item, ...read.review };
    const said = [...read.comments ?? [], ...read.reviews ?? []].filter(s => s.body.trim() || s.state).sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
    const [label, color] = stateOf(kind, x);
    const people = list => h_flex().flex_wrap().gap(12).children(list.map(p => this.person(t, loginOf(p), 18)));
    const facts = [
      ["작성자", loginOf(x.author) && people([x.author])],
      ["담당자", x.assignees?.length && people(x.assignees)],
      ["리뷰어", x.reviewers?.length && people(x.reviewers)],
      ["브랜치", kind === "pr" && x.head && div().min_w(0).truncate().child(x.base ? `${x.head} → ${x.base}` : x.head)],
      ["마일스톤", x.milestone?.title && div().child(x.milestone.title)],
      ["라벨", x.labels?.length && h_flex().flex_wrap().gap(12).children(x.labels.map(l => h_flex().gap(5).items_center()
        .child(div().size(8).flex_none().rounded_full().bg(/^[0-9a-f]{6}$/i.test(l.color) ? `#${l.color}` : t.dim)).child(l.name)))],
    ].filter(([, el]) => el);
    const title = text => div().flex_none().text_size(12).font_semibold().text_color(t.muted).child(text);

    return v_flex().id(`gitea-detail-${key}`).flex_1().min_w(0).min_h(0).px(24).py(18).gap(18).overflow_y_scrollbar().on_mouse_down("left", stop)
      .child(v_flex().flex_none().gap(8)
        .child(h_flex().gap(10).items_center().child(this.badge(t, label, color))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(`#${x.number} · ${x.created_at ? `${ago(x.created_at)} 작성 · ` : ""}${ago(x.updated_at)} 업데이트`))
          .child(this.outside(t, link(this.repo, kind, x.number))))
        .child(h_flex().child(this.title(x.title, link(this.repo, kind, x.number)))))
      .child(v_flex().flex_none().gap(7).children(facts.map(([name, el]) =>
        h_flex().gap(12).items_start().child(div().w(64).flex_none().text_color(t.dim).child(name)).child(div().flex_1().min_w(0).child(el)))))
      .when(kind === "pr", el => el.child(this.checks(t, read.checks, title)))
      .when(!read.item, el => el.child(read.error ? div().flex_none().text_color(t.blocked).child(read.error) : this.ghostText(t, `gitea-ghost-${key}`)))
      .when(Boolean(read.item), el => el
        .child(v_flex().flex_none().pt(16).border_t(1).border_color(t.border).child(this.markdown(t, `gitea-body-${key}`, x.body ?? "")))
        .when(read.comments === undefined && !read.error, el => el.child(this.busy(t, "댓글을 불러오는 중…")))
        .when(read.comments === null, el => el.child(div().flex_none().text_color(t.blocked).child("댓글을 불러오지 못했습니다")))
        .when(said.length > 0, el => el.child(v_flex().flex_none().gap(10).child(title(`댓글 ${said.length}`))
          .children(said.map((s, i) => this.comment(t, s, `${key}-${i}`))))));
  }

  checks(t, checks, title) {
    if (!checks?.length) return v_flex().flex_none().gap(6).child(title("CI")).child(checks === undefined ? this.busy(t, "CI 결과를 확인하는 중…") : div().text_color(t.dim).child(checks ? "실행된 검사가 없습니다" : "CI 결과를 불러오지 못했습니다"));
    return v_flex().flex_none().gap(6).child(title(`CI ${checks.filter(c => c.state === "success").length}/${checks.length}`))
      .child(v_flex().rounded(8).border(1).border_color(t.border).children(checks.map((c, i) => {
        const [label, color] = CHECKS[c.state] ?? [c.state, "dim"];
        return h_flex().id(`gitea-check-${i}`).px(12).py(7).gap(10).items_center().when(i > 0, el => el.border_t(1).border_color(t.border))
          .cursor_pointer().hover(s => s.bg(t.hover)).on_click(() => this.browse(c.url))
          .child(div().size(8).flex_none().rounded_full().bg(t[color])).child(div().flex_1().min_w(0).truncate().child(c.name))
          .child(div().flex_none().text_size(12).text_color(t.dim).child(c.description ?? "")).child(div().flex_none().text_size(12).text_color(t[color]).child(label));
      })));
  }

  comment(t, s, key) {
    const review = s.state && (REVIEWS[s.state] ?? [s.state, "dim"]);
    return v_flex().flex_none().rounded(8).border(1).border_color(t.border)
      .child(h_flex().px(12).py(7).gap(10).items_center().bg(t.raised).rounded_t(8).text_size(12).child(this.person(t, s.who, 18))
        .when(Boolean(review), el => el.child(this.badge(t, review[0], review[1])))
        .child(div().flex_1()).child(div().text_color(t.dim).child(ago(s.at))))
      .when(Boolean(s.body.trim()), el => el.child(div().px(12).py(10).child(this.markdown(t, `gitea-said-${key}`, s.body))));
  }
}
