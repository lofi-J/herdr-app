// The sidebar's top row: the logo and the layout's name (its "title"), over a line.
// Both follow the row's height, "sidebar-top" in layouts/jera.json: that one number sets all.
// While an agent works, a beam of light runs around the logo.
import { View, div, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, layout, settings, theme, window } from "herdr";

const TOP = 14, BOTTOM = 14, LINE = 1, ME = "mods/herdr-home-top";
// beam.py makes the beam's font and has the same numbers.
const STEPS = 112, HEADS = 3, TAILS = 12, BOX = 29 / 24; // BOX: the ring's size next to the logo's
const letters = first => Array.from({ length: STEPS }, (_, i) => String.fromCodePoint(first + i));
const LIGHT = Array.from({ length: HEADS + TAILS }, (_, i) => letters(0xe001 + i * STEPS));

export default class Top extends View {
  render() {
    const w = window(), lights = w?.platform === "macos" && !w.fullscreen; // the window buttons sit on this row
    const size = Math.max(16, (this.height ?? 53) - TOP - BOTTOM - LINE);
    return h_flex().id("top").size_full().pt(TOP).pb(BOTTOM).pl(lights ? 84 : 16).items_start().gap(size / 3).border_b(LINE).border_color(theme().border)
      .on_size_change((box, cx) => { this.height = box.height / (Number(settings().zoom) || 1); cx.notify(); })
      .child(this.logo(size))
      .child(h_flex().h(size).flex_1().min_w(0).items_center().child(div().truncate().font_family("Didot").text_size(size * 0.69).text_color(theme().foreground).child(layout()?.title ?? "")));
  }

  logo(size) {
    const t = theme(), picture = image(`${ME}/logo.png`).size(size).rounded(Math.round(size / 5)).flex_none();
    if (!agents().some(a => a.status === "working")) return picture;
    // The light is text: letters change 60 times a second, a turning svg only 30. Tails of
    // many lengths lie over each other, so it fades towards its end.
    const tail = (t.beam ?? t.ansi6).slice(0, 7), head = (t.beam_head ?? t.foreground).slice(0, 7);
    const box = size * BOX, out = (box - size) / 2;
    const layer = color => div().absolute().left(-out).top(-out).size(box).font_family("Herdr Home Beam")
      .text_size(box).line_height(`${box}px`).whitespace_nowrap().text_color(color);
    return div().relative().size(size).flex_none().child(picture)
      .child(layer(t.border).child("\ue000"))
      .children(LIGHT.map((list, i) => layer(i < HEADS ? head + "80" : tail + "30").frames(list, 16)).reverse());
  }
}
