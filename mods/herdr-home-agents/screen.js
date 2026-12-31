// The same file as in mods/herdr-home-agent-radar (a mod can't import another's): change both.
// A terminal's screen and keys through Herdr's own view of it, which must be showing.
// Not through `hc keys`: that one holds every key until nobody has typed for 3 seconds.
import { run, terminalRows } from "herdr";

const BOTTOM = 60; // Claude Code's list is at the end of the screen

export function screen(terminal, sleep) {
  const read = () => {
    const total = terminalRows(terminal, 0, 1)?.total;
    if (!total) return "";
    const from = Math.max(0, total - BOTTOM);
    return (terminalRows(terminal, from, total - from)?.rows ?? [])
      .map(row => row.cells.map(cell => cell.text || " ").join("")).join("\n");
  };
  return { read, sleep, key: keys => run("terminal.send_key", { keys, terminal }) };
}
