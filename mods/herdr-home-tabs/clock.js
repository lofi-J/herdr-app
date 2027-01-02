// The time (HH:MM, 24 hours) in seven-segment digits with the unlit segments faint, as lofi-j-clock draws it.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";

// Lit segments of each digit: top, upper left, upper right, middle, lower left, lower right, bottom.
const LIT = ["1110111", "0010010", "1011101", "1011011", "0111010", "1101011", "1101111", "1010010", "1111111", "1111011"];
const W = 9, H = 15, B = 2, GAP = 3;
export const CLOCK = 4 * W + B + 4 * GAP; // its width

export function time() {
  const d = new Date();
  return [d.getHours(), d.getMinutes()].map(n => String(n).padStart(2, "0")).join(":");
}

function digit(n, color) {
  const half = (H - B) / 2, v = half - B, end = n === 1 ? B : 0; // a 1 has no bars at its ends: its uprights reach them
  const boxes = [[B, 0, W - 2 * B, B], [0, B, B, v], [W - B, B - end, B, v + end], [B, half, W - 2 * B, B],
    [0, half + B, B, v], [W - B, half + B, B, v + end], [B, H - B, W - 2 * B, B]];
  return div().relative().flex_none().w(W).h(H).children(boxes.map(([x, y, w, h], i) =>
    div().absolute().left(x).top(y).w(w).h(h).rounded(1).bg(color).opacity(LIT[n][i] === "1" ? 1 : 0.1)));
}

export function clock(text, color) {
  const dot = y => div().absolute().left(0).top(y).size(B).rounded(1).bg(color);
  return h_flex().id("clock").flex_none().w(CLOCK).gap(GAP).items_center()
    .children([...text].map(c => c === ":" ? div().relative().flex_none().w(B).h(H).child(dot(4)).child(dot(9)) : digit(Number(c), color)));
}
