// The sidebar's top row: sheet-side's search field without its fold button
// (the sidebar only opens and closes, with cmd-b).
import { View, div, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { keys, run, theme, window } from "herdr";

export default class Top extends View {
  render() {
    const t = theme(), w = window();
    // With the macOS window buttons on this row, sheet-side draws the field under them, over Spaces.
    if (w?.platform === "macos" && !w.fullscreen) return div().size_full();
    const chord = keys().find(k => k.section === "global" && k.action === "app.palette")?.keys;
    const hint = chord?.replace("ctrl-", "⌃").replace("alt-", "⌥").replace("shift-", "⇧").replace("cmd-", "⌘")
      .replace("⌘⇧", "⇧⌘").replace(/.$/, key => key.toUpperCase());
    return h_flex().size_full().pt(11).px(10).items_center()
      .child(h_flex().id("top-search").h(28).flex_1().min_w(0).items_center().px(9).gap(8).rounded(7)
        .bg(t.hover).text_color(t.dim).hover(s => s.bg(t.selected).text_color(t.foreground)).cursor_pointer()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("app.palette"))
        .child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none())
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).child("Search or run"))
        .when(Boolean(hint), el => el.child(div().flex_none().text_size(11).child(hint))));
  }
}
