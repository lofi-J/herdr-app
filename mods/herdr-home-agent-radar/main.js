// Agent Radar: a window over the layout that shows what every agent is doing, who started
// whom, and where it's stuck: on the person, or trying the same thing again and again.
// - Status and what is asked: Herdr, for every agent on every machine.
// - Sub-agents, loops and time: scan.py, from Claude Code's records here, while this is open.
// Three sizes (the buttons, or 1 2 3): small says where it's stuck, medium draws who started
// whom, large adds the time line. The window is as big as the content, so the size is set here.
import { View, PathBuilder, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, closeOverlay, exec, home, props, run, setShared, settings, shared, theme, window } from "herdr";
import { gather, lasted } from "./gather.js";
import { screen } from "./screen.js";
import { Sessions } from "./sessions.js";
import { show } from "./views.js";

const POLL = 2000, SIZE = "agent-radar.size", ME = "mods/herdr-home-agent-radar";
const SIZES = {
  s: { label: "작게: 병목과 세션 상태", width: 460, height: 560 },
  m: { label: "중간: 흐름도", width: 960, height: 700 },
  l: { label: "크게: 흐름도와 시간", width: 1360, height: 820, grows: true }, // halfway to filling the app's window
};
const CARD = 50, GAP = 8, WIRE = 64, NAMES = 460, INDENT = 26;
const RANGES = [2, 4, 8, 12, 20, 32].map(m => m * 60000); // quarters read well
// What the time line shows, each with its theme color, and what stands in where a theme lacks it.
const SPANS = [["think", "생각", "ansi4"], ["tool", "도구 실행", "radar_tool", "#966746"], ["agent", "서브에이전트 대기", "radar_subagent", "#c0a6e4"], ["wait", "내 응답 대기", "working"], ["block", "차단·반복 실패", "blocked"]];
// A node's state as its badge, its border and its dot show it.
const STATES = {
  wait: { label: "응답 대기", color: "working", edge: "" },
  loop: { label: "반복 실패", color: "blocked", edge: "" },
  work: { label: "실행 중", color: "ansi6", edge: "90" },
  unseen: { label: "Done", color: "done", edge: "90" },
  idle: { label: "Idle", color: "muted" },
  done: { label: "완료", color: "muted" },
};
const stop = (_e, cx) => cx.stop_propagation();
const clock = ms => { const d = new Date(ms); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };

let latest = {}; // what the last window found, so the next one starts with it

export default class AgentRadar extends View {
  init(_props, cx) {
    this.found = latest; this.error = null; this.read = false;
    this.sessions = new Sessions(cx);
    this.handle = cx.focus_handle();
    if (checking()) return;
    this.handle.focus(); // Escape closes it
    this.scan(cx);
    cx.timer.every(POLL, cx => { if (window()?.visible) this.scan(cx); });
  }

  scan(cx) {
    if (this.scanning) return;
    this.scanning = true;
    cx.spawn(async cx => {
      try {
        const r = await exec("python3", ["-I", `${appHome()}/${ME}/scan.py`, `${home()}/.claude`], { timeout: 10000 });
        if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").at(-1) || `python3: ${r.code}`);
        this.found = latest = JSON.parse(r.stdout); this.error = null;
      } catch (e) { this.error = String(e?.message ?? e); }
      finally { this.scanning = false; this.read = true; cx.notify(); } // times count up too
    });
  }

  onKey(e, cx) {
    if (e.keystroke !== e.key) return; // Chords belong to keys.json.
    const size = { 1: "s", 2: "m", 3: "l" }[e.key];
    if (e.key === "escape") { cx.stop_propagation(); closeOverlay(props().overlay); }
    else if (size) { cx.stop_propagation(); this.resize(size); }
  }

  // A window grows from its top left corner, off the screen if it was dragged to the side.
  // A new one opens in the middle.
  resize(size) {
    const order = Object.keys(SIZES), grows = order.indexOf(size) > order.indexOf(this.size);
    setShared(SIZE, size);
    if (grows) { closeOverlay(props().overlay); run("mod.open", { name: "herdr-home-agent-radar" }); }
  }

  // To the agent's terminal, and there to its sub-agent's (or its main) view; then this closes.
  open({ agent, sub, end }, cx) {
    if (this.opening) return;
    const close = () => { closeOverlay(props().overlay); run("pane.focus", { pane: agent.pane }); };
    run("pane.focus", { pane: agent.pane });
    // A question is asked over the main view: keys sent now would answer it.
    if (end || agent.status === "blocked" || agent.address.includes("/") || !agent.program?.key?.startsWith("claude")) return close();
    this.opening = true;
    cx.spawn(async cx => {
      try {
        const order = sub && this.found[agent.address].subs.filter(s => !s.end).findIndex(s => s.id === sub.id);
        await show(screen(agent.address, ms => cx.sleep(ms)), sub && { ...sub, order });
      } catch { /* its terminal is shown either way */ }
      close(); // last: closing ends this task
    });
  }

  // As designed, or what the app's window has room for.
  box(size) {
    const { width, height, grows } = SIZES[size];
    if (checking()) return { width, height };
    const room = globalThis.window.viewport_size(), zoom = Number(settings().zoom) || 1;
    const fit = (own, all) => Math.floor(Math.min(grows ? Math.max(own, (own + all - 64) / 2) : own, all - 32));
    return { width: fit(width, room.width / zoom), height: fit(height, room.height / zoom) };
  }

  render() {
    const t = theme(), size = SIZES[shared(SIZE)] ? shared(SIZE) : "m", { width, height } = this.box(size);
    this.size = size;
    const flow = gather(this.found, this.sessions);
    const button = (id, label, on, action, child) => h_flex().id(id).size(28).flex_none().items_center().justify_center().rounded(7).cursor_pointer()
      .text_color(on ? t.foreground : t.dim).when(on, el => el.bg(t.selected)).hover(s => s.bg(t.hover).text_color(t.foreground))
      .tooltip(label).accessibility_label(label).on_mouse_down("left", stop).on_click(action).child(child);
    const mark = { s: [8, 7], m: [12, 9], l: [16, 12] };

    return v_flex().id("radar").track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx)).w(width).h(height).overflow_hidden()
      .bg(t.popover).text_size(13).text_color(t.foreground)
      .child(h_flex().h(44).pl(16).pr(8).gap(8).flex_none().items_center().border_b(1).border_color(t.border)
        .child(svg(`${ME}/icon.svg`).size(15).text_color(t.dim))
        .child(div().font_semibold().child("Agent Radar"))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(`세션 ${flow.roots.length} · 서브에이전트 ${flow.subs}`))
        .children(Object.keys(SIZES).map((key, i) => button(`radar-size-${key}`, `${SIZES[key].label} (${i + 1})`, key === size, () => this.resize(key),
          div().w(mark[key][0]).h(mark[key][1]).rounded(2).border(1.5).border_color(key === size ? t.foreground : t.dim))))
        .child(div().w(1).h(16).mx(2).flex_none().bg(t.border))
        .child(button("radar-close", "닫기 (Esc)", false, () => closeOverlay(props().overlay), svg("mods/workspace-chrome/x.svg").size(14))))
      .child(v_flex().id("radar-body").flex_1().min_h(0).p(12).gap(10).overflow_y_scrollbar()
        .when(Boolean(this.error), el => el.child(div().flex_none().text_size(12).text_color(t.blocked).child(`Claude Code 기록을 읽지 못했습니다: ${this.error}`)))
        .children(this.necks(t, flow, size))
        .children(size === "l" ? this.timeline(t, flow, width) : flow.roots.map(root => this.session(t, root, size === "m")))
        .when(!flow.roots.length && this.read, el => el.child(div().px(2).text_color(t.dim).child("열려 있는 agent가 없습니다"))))
      // What the time line's colors mean; it stays while the list scrolls.
      .when(size === "l" && flow.roots.length > 0, el => el.child(h_flex().h(34).px(16).gap(16).flex_none().items_center().justify_end().border_t(1).border_color(t.border)
        .text_size(12).text_color(t.muted).children(SPANS.map(([, label, color, spare]) =>
          h_flex().gap(6).items_center().child(div().size(10).rounded(3).bg(t[color] ?? spare)).child(label)))));
  }

  icon(node, size, t) {
    const program = node.agent.program;
    if (!program?.icon) return div().size(size).flex_none();
    return program.tint ? svg(program.icon).size(size).flex_none().text_color(t.foreground) : image(program.icon).size(size).flex_none();
  }

  // ---- Where it's stuck -------------------------------------------------------------

  necks(t, { necks }, size) {
    if (!necks.length) return [];
    const more = size === "s" ? 1 : 3, rest = necks.length - 1 - more;
    return [this.neck(t, necks[0], size === "s"), ...necks.slice(1, 1 + more).map(n => this.neckRow(t, n, size === "s")),
      ...rest > 0 ? [div().flex_none().px(14).text_size(12).text_color(t.muted).child(`병목 ${rest}개 더 있음 (아래 표시 참고)`)] : []];
  }

  about(node) {
    return [node.model ?? node.agent.program?.name, node.sub?.kind].filter(Boolean).join(" · ");
  }

  belongs(node) {
    const { parent, root } = node;
    return parent ? `↳ ${parent.name}${parent.model ? ` (${parent.model})` : ""}의 서브에이전트 · ${root.space}` : `세션 · ${node.space}`;
  }

  neck(t, n, narrow) {
    const { node } = n, color = t[n.color];
    const facts = n.facts.map(([label, value]) => v_flex().min_w(0).flex_1()
      .child(div().text_size(11.5).text_color(t.muted).child(label)).child(div().min_w(0).truncate().child(value)));
    return v_flex().id("neck").flex_none().px(14).py(12).gap(9).rounded(10).bg(color + "17").border(1).border_color(color + "66").cursor_pointer()
      .hover(s => s.bg(color + "24")).on_mouse_down("left", stop).on_click((_e, cx) => this.open(node, cx))
      .child(h_flex().gap(11).items_center().child(this.icon(node, 26, t))
        .child(v_flex().flex_1().min_w(0)
          .child(h_flex().gap(8).items_center().child(div().min_w(0).truncate().text_size(15).font_semibold().child(node.name))
            .child(div().flex_none().text_size(12.5).text_color(t.muted).child(this.about(node))))
          .child(div().truncate().text_size(12).text_color(t.muted).child(this.belongs(node))))
        .child(v_flex().flex_none().items_end()
          .child(div().text_size(18).font_semibold().text_color(color).child(lasted(Date.now() - n.since)))
          .child(div().text_size(11.5).text_color(t.muted).child(`${clock(n.since)}부터`))))
      .child((narrow ? v_flex() : h_flex().items_start().gap(10)).child(div().flex_none().font_semibold().text_color(color).child(n.label))
        .child(v_flex().id("neck-why").flex_1().min_w(0).child(div().child(n.text))
          .when(Boolean(n.original) && n.known, el => el.tooltip(n.original))
          .when(Boolean(n.original) && !n.known, el => el.child(div().text_size(12).text_color(t.muted).child(n.original)))))
      .child(narrow
        ? v_flex().pt(9).gap(8).border_t(1).border_color(color + "33").child(h_flex().gap(16).children(facts.slice(0, 2))).child(h_flex().gap(16).children(facts.slice(2)))
        : h_flex().pt(9).gap(16).border_t(1).border_color(color + "33").children(facts));
  }

  neckRow(t, n, narrow) {
    const { node } = n, color = t[n.color];
    return h_flex().id(`neck-${node.key}`).flex_none().px(14).py(7).gap(10).items_center().rounded(10).bg(color + "12").border(1).border_color(color + "55").cursor_pointer()
      .hover(s => s.bg(color + "20")).on_mouse_down("left", stop).on_click((_e, cx) => this.open(node, cx))
      .child(this.icon(node, 18, t))
      .child(v_flex().flex_1().min_w(0)
        .child(h_flex().gap(8).items_center().child(div().min_w(0).truncate().child(node.name))
          .child(div().min_w(0).truncate().text_size(12).text_color(t.muted).child(narrow ? this.about(node) : [this.about(node), this.belongs(node)].join(" · "))))
        .child(div().truncate().text_size(12).text_color(t.muted).child(n.known || !n.original ? n.text : `${n.text}: ${n.original}`)))
      .child(div().flex_none().font_medium().text_color(color).child(`${n.label} ${lasted(Date.now() - n.since)}`));
  }

  // ---- Who started whom -------------------------------------------------------------

  badge(t, state) {
    const { label, color } = STATES[state], c = t[color];
    const sign = state === "work" ? svg("mods/workspace-chrome/spinner.svg").size(10).text_color(c).spin(900)
      : state === "done" ? svg("mods/workspace-chrome/check.svg").size(10).text_color(c)
      : state === "idle" ? div().size(7).rounded_full().border(1.5).border_color(c) : div().size(7).rounded_full().bg(c);
    return h_flex().h(19).px(7).gap(5).flex_none().items_center().rounded(6).bg(c + "26").text_size(11).font_semibold().text_color(c).child(sign).child(label);
  }

  card(t, node, dots) {
    const { state } = node, { color, edge } = STATES[state], strong = edge === "", now = Date.now();
    const detail = { wait: () => lasted(now - node.wait.since), loop: () => `${node.loop.attempts}회 · ${lasted(now - node.loop.since)}`,
      work: () => node.total ? `${node.ended}/${node.total} 완료` : lasted(now - node.start), done: () => "" }[state]?.() ?? (node.since ? lasted(now - node.since) : "");
    return h_flex().id(`node-${node.key}`).h(CARD).w_full().min_w(0).flex_none().pl(10).pr(8).gap(9).items_center().rounded(8).bg(t.raised)
      .border(strong ? 1.5 : 1).border_color(edge === undefined ? t.border : t[color] + edge).when(state === "done", el => el.opacity(0.6)).cursor_pointer().hover(s => s.bg(t.hover))
      .on_mouse_down("left", stop).on_click((_e, cx) => this.open(node, cx))
      .child(this.icon(node, 18, t))
      .child(v_flex().flex_1().min_w(0)
        .child(h_flex().gap(6).items_center().child(div().min_w(0).truncate().text_color(state === "idle" ? t.muted : t.foreground).child(node.name))
          .child(div().flex_none().text_size(12).text_color(t.dim).child(node.model ?? "")))
        .child(div().truncate().text_size(11.5).text_color(t.muted).child(node.doing)))
      .when(dots, el => el.child(h_flex().flex_none().gap(4).children(node.children.slice(0, 8).map(c =>
        div().size(8).rounded_full().bg(c.state === "done" ? t.input : t[STATES[c.state].color])))))
      .child(v_flex().flex_none().items_end().gap(1).child(this.badge(t, state))
        .when(Boolean(detail), el => el.child(div().text_size(11).line_height("15px").text_color(strong ? t[color] : t.dim).child(detail))));
  }

  session(t, root, graph) {
    return v_flex().flex_none().p(graph ? 10 : 0).gap(8).when(graph, el => el.rounded(10).border(1).border_color(t.border)
      .child(div().px(2).text_size(11.5).text_color(t.dim).child(root.space)))
      .child(graph ? this.branch(t, root) : this.card(t, root, true));
  }

  tall(node) {
    return Math.max(CARD, node.children.reduce((sum, c) => sum + this.tall(c) + GAP, -GAP));
  }

  // A node, the lines to those it started, and theirs.
  branch(t, node) {
    const height = this.tall(node), last = !node.children.length;
    const card = v_flex().h(height).justify_center().min_w(0).child(this.card(t, node, false));
    if (last) return h_flex().w_full().child(node.sub ? card.flex_1() : card.w(380));
    let top = 0;
    const wires = node.children.map(c => {
      const y = (top + this.tall(c) / 2) / height * 100, color = { loop: t.blocked, done: t.input }[c.state] ?? t.dim;
      top += this.tall(c) + GAP;
      let path = PathBuilder.stroke(c.state === "loop" ? 2.5 : 1.5);
      if (c.state === "done") path = path.dash_array([4, 4]);
      return globalThis.window.paint_path(path.move_to("0%", "50%").cubic_bezier_to("100%", `${y}%`, "50%", "50%", "50%", `${y}%`).build(), color)
        .absolute().top(0).left(0).size_full();
    });
    return h_flex().w_full().items_start()
      .child(card.w(node.sub ? 300 : 380).flex_none())
      .child(div().relative().w(WIRE).h(height).flex_none().children(wires))
      .child(v_flex().flex_1().min_w(0).gap(GAP).children(node.children.map(c => this.branch(t, c))));
  }

  // ---- And when ---------------------------------------------------------------------

  timeline(t, { roots, all, now }, width) {
    if (!roots.length) return [];
    const busy = all.filter(n => n.state !== "idle" && n.state !== "unseen"), past = busy.length ? now - Math.min(...busy.map(n => n.start)) : Infinity, range = RANGES.find(r => r >= past) ?? RANGES.at(-1), from = now - range;
    const lane = width - 24 - 22 - NAMES - 14 - 10; // the scrollbar's too
    // more: for each level over it, whether that one's line goes on below.
    const rows = (node, more) => [this.lane(t, node, more, { from, now, range, width: lane }),
      ...node.children.flatMap((c, i) => rows(c, [...more, i < node.children.length - 1]))];
    return [
      h_flex().flex_none().pl(11 + NAMES + 14).child(h_flex().w(lane).justify_between().text_size(11).text_color(t.dim)
        .children([1, 0.75, 0.5, 0.25, 0].map(f => div().child(f ? `${lasted(range * f).replace(/ 0초$/, "")} 전` : "지금")))),
      ...roots.map(root => v_flex().flex_none().px(10).py(8).gap(6).rounded(10).border(1).border_color(t.border)
        .child(div().px(2).text_size(11.5).text_color(t.dim).child(root.space)).children(rows(root, []))),
    ];
  }

  lane(t, node, more, { from, now, range, width }) {
    const x = ms => Math.max(0, Math.min(width, (ms - from) / range * width));
    const bar = (kind, a, b, min) => { const left = Math.min(x(a), width - min), [, , tint, spare] = SPANS.find(s => s[0] === kind); return div().absolute().top(0).h(18).left(left).w(Math.max(min, x(b) - left)).rounded(2).bg(t[tint] ?? spare); };
    const seen = node.spans.filter(s => (s[2] ?? now) > from).map(([k, a, b]) => [k, a, b ?? now]);
    // Those that say where it's stuck go on top, and never vanish.
    const over = k => k === "block" || k === "wait";
    const spans = [...seen.filter(s => !over(s[0]) && x(s[2]) - x(s[1]) >= 0.5), ...seen.filter(s => over(s[0]))];
    return h_flex().gap(14).items_center().flex_none()
      .child(h_flex().w(NAMES).flex_none().h(CARD)
        .children(more.map((goes, i) => {
          const own = i === more.length - 1, color = node.state === "loop" ? t.blocked : t.input;
          return div().w(INDENT).h(CARD).flex_none().relative()
            .when(goes, el => el.child(div().absolute().left(12).top(-6).w(1.5).h(CARD + 6).bg(t.input)))
            .when(own, el => el.child(div().absolute().left(12).top(-6).w(INDENT - 12).h(CARD / 2 + 6).border_l(1.5).border_b(1.5).rounded_bl(7).border_color(color)));
        }))
        .child(div().flex_1().min_w(0).child(this.card(t, node, false))))
      .child(seen.length ? div().relative().w(width).h(18).flex_none().rounded(4).overflow_hidden().bg(t.foreground + "0a")
        .when(Boolean(node.loop) && !node.end, el => el.child(div().absolute().top(0).h(18).left(x(node.loop.since)).w(width - x(node.loop.since)).bg(t.blocked + "38")))
        .children(spans.map(([k, a, b]) => bar(k, a, b, over(k) ? 4 : 1)))
        : div().w(width).flex_none().text_size(11.5).text_color(t.dim).child(node.agent.program?.key?.startsWith("claude") && !node.agent.address.includes("/") ? (node.state === "idle" || node.state === "unseen" ? "이 시간에는 활동 없음" : "아직 기록 없음") : "상태만 표시 (시간 기록 없음)"));
  }
}
