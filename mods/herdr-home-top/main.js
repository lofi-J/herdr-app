// The sidebar's top row: the logo and the layout's name (its "title"), over a line.
// Both follow the row's height, "sidebar-top" in layouts/jera.json: that one number sets all.
import { View, div, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, settings, theme, window } from "herdr";

const TOP = 14, BOTTOM = 14, LINE = 1;

export default class Top extends View {
  render() {
    const w = window(), lights = w?.platform === "macos" && !w.fullscreen; // the window buttons sit on this row
    const size = Math.max(16, (this.height ?? 53) - TOP - BOTTOM - LINE);
    return h_flex().id("top").size_full().pt(TOP).pb(BOTTOM).pl(lights ? 84 : 16).items_start().gap(size / 3).border_b(LINE).border_color(theme().border)
      .on_size_change((box, cx) => { this.height = box.height / (Number(settings().zoom) || 1); cx.notify(); })
      .child(image("mods/herdr-home-top/logo.png").size(size).rounded(Math.round(size / 5)).flex_none())
      .child(h_flex().h(size).flex_1().min_w(0).items_center().child(div().truncate().font_family("Didot").text_size(size * 0.69).text_color(theme().foreground).child(layout()?.title ?? "")));
  }
}
