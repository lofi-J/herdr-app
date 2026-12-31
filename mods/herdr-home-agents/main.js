// The sidebar's Agents list: sheet-side's, with each row as "<session name> · <model>".
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, checking, openOverlay, run, theme } from "herdr";
import { AgentList, groupedBySpace } from "./agents.js";
import { Sessions } from "./sessions.js";

export default class Agents extends View {
  init(_props, cx) {
    this.sessions = new Sessions(cx);
    this.agents = new AgentList(cx, !checking(), this.sessions);
  }

  render() {
    const t = theme(), list = agents(), grouped = groupedBySpace();
    // Grouped by space, no "Needs you" group says how many need you, so the heading does.
    const needs = grouped ? list.filter(a => a.status === "blocked").length : 0;
    return v_flex().size_full().min_h(0).text_size(13).text_color(t.foreground)
      .child(h_flex().h(30).mx(8).mt(6).flex_none().px(8).items_center().justify_between().text_size(11.5).font_medium().text_color(t.dim)
        .child(h_flex().gap(6).items_center().child("Agents")
          .when(list.length > 0, el => el.child(div().opacity(0.8).child(String(list.length))))
          .when(needs > 0, el => el.child(div().text_color(t.blocked).child(`${needs} ${needs === 1 ? "needs" : "need"} you`))))
        .child(h_flex().flex_none().gap(2).child(h_flex().id("agents-radar").size(26).flex_none().items_center().justify_center().rounded(7)
          .hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip("Agent Radar (⇧⌘F)").accessibility_label("Agent Radar")
          .on_click(() => run("mod.open", { name: "herdr-home-agent-radar" }))
          .child(svg("mods/herdr-home-agent-radar/icon.svg").size(15)))
        .child(h_flex().id("agents-sort").size(26).flex_none().items_center().justify_center().rounded(7)
          .hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip(`Sort agents: ${grouped ? "Grouped by space" : "Priority"}`)
          .on_click(() => openOverlay({ mod: "agents", kind: "popup", width: 200, height: 140, props: { sortMenu: true } }))
          .child(svg(`mods/workspace-chrome/${grouped ? "layers" : "clock"}.svg`).size(15)))))
      .when(!list.length, el => el.child(div().px(16).text_size(12).line_height("18px").text_color(t.dim)
        .tooltip("Older versions and agents inside tmux may not report it.")
        .child("Agents show up here once they report their status.")))
      .child(v_flex().id("agents-list").flex_1().min_h(0).px(8).overflow_y_scrollbar().mode("hover").children(this.agents.rows(t, false)));
  }
}
