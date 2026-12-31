// The keys the jera layout shares with lofi-j (keys.json "herdr-home-keys.<command>").
// Draws nothing: it sits in the layout's bottom margin, because commands reach
// only a mod that is shown. The actions are lofi-j-tabs' own.
import { View, div } from "gpui-kit";
import { spaces, panes, focused, run, openOverlay, layout, nextCommand, notify } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

export default class Keys extends View {
  init(_props, cx) {
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        if (command === "files") {
          if (this.togglePanel("files")) {
            await cx.sleep(80); // Commands reach only a shown mod: let the panel appear first.
            run("herdr-home-files.focus");
          } else {
            // Don't leave the keyboard in the hidden panel.
            const pane = focused()?.pane;
            if (pane) run("pane.focus", { pane });
          }
        }
        else if (command === "editor") this.openEditor();
        else if (command === "close-tab") this.closeTab(focused()?.tab ?? null);
        else if (command === "close") this.closeFocused();
        else if (command === "pane-next") this.focusPane((i, n) => (i + 1) % n);
        else if (command === "pane-prev") this.focusPane((i, n) => (i - 1 + n) % n);
        else if (/^pane-[1-9]$/.test(command)) { const want = Number(command.slice(5)) - 1; this.focusPane((_i, n) => (want < n ? want : -1)); }
      }
    });
  }

  // The split panes of the focused tab, in the app's pane order: pick(index of
  // the focused one, count) gives the one to focus (-1: none).
  focusPane(pick) {
    const tab = focused()?.tab;
    if (!tab) return;
    const list = panes().filter((p) => p.tab === tab);
    if (list.length < 2) return;
    const at = Math.max(0, list.findIndex((p) => p.focused));
    const next = pick(at, list.length);
    if (next >= 0 && next !== at) run("pane.focus", { pane: list[next].pane });
  }

  // cmd+w: a split tab loses only its focused pane; the last pane closes the
  // tab (closeTab). A pane running an agent asks first.
  closeFocused() {
    const f = focused();
    if (!f?.tab) return;
    const list = panes().filter((p) => p.tab === f.tab);
    if (list.length < 2) { this.closeTab(f.tab); return; }
    const pane = list.find((p) => p.pane === f.pane) ?? list.find((p) => p.focused);
    if (!pane) return;
    if (!(pane.status || pane.program?.agent)) { run("pane.close", { pane: pane.pane }); return; }
    const busy = pane.status === "working" || pane.status === "blocked";
    openOverlay({
      mod: "confirm", kind: "dialog", width: 440, height: 170,
      props: {
        title: busy ? "Close pane? An agent is still working" : "Close pane with an agent?",
        detail: `${pane.program?.name ?? pane.app ?? pane.title ?? "agent"} (${pane.status ?? "running"}). Closing ends the agent session.`,
        command: { name: "pane.close", args: { pane: pane.pane } },
      },
    });
  }

  // Closing a tab ends its terminals. A tab with an agent in it asks first
  // (Herdr's confirm dialog); a plain shell tab closes as before.
  closeTab(id) {
    if (!id) return;
    const agents = panes().filter((p) => p.tab === id && (p.status || p.program?.agent));
    if (!agents.length) { run("tab.close", { id }); return; }
    const space = spaces().find((s) => (s.tabs ?? []).some((x) => x.id === id));
    const tab = space?.tabs?.find((x) => x.id === id);
    const busy = agents.some((p) => p.status === "working" || p.status === "blocked");
    const last = (space?.tabs?.length ?? 0) <= 1;
    const names = agents.map((p) => `${p.program?.name ?? p.app ?? p.title ?? "agent"} (${p.status ?? "running"})`).join(", ");
    openOverlay({
      mod: "confirm", kind: "dialog", width: 440, height: 190,
      props: {
        title: busy ? "Close tab? An agent is still working" : "Close tab with an agent?",
        detail: `${tab?.name ? `"${tab.name}": ` : ""}${names}. Closing ends the agent session.${last ? " This is the space's last tab, so the space closes too." : ""}`,
        command: { name: "tab.close", args: { id, confirmed: true } },
      },
    });
  }

  // True when it opened the panel.
  togglePanel(id) {
    const root = layout(), panel = find(root, "panel"), stack = find(root, "panel-body");
    if (!panel) return false;
    if (!panel.hidden && stack?.active === id) { run("layout.hide", { id: "panel" }); return false; }
    run("layout.select", { stack: "panel-body", child: id });
    run("layout.show", { id: "panel" });
    return true;
  }

  // The text editor as a tab of its own, on an empty document (new ones save to
  // the Desktop). Files shows the folder of the terminal in view, else the space's.
  // It writes on this computer only, so not in another machine's space.
  openEditor() {
    const space = spaces().find((s) => s.active);
    if (!space) return;
    if (space.machine) { notify({ title: "Text editor", body: "Only works in a space on this computer", level: "warning" }); return; }
    const f = focused(), list = panes();
    const root = f?.cwd ?? list.find((p) => p.tab === f?.tab && p.terminal && p.cwd)?.cwd ?? space.folder;
    run("tab.new", { name: "Editor", space: space.id, mod: "lofi-j-editor", props: { blank: true, root, from: f?.tab ?? null, key: `${Date.now()}-${Math.random()}` } });
  }

  render() {
    return div().size_full();
  }
}
