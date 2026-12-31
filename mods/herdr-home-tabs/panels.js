// The right panel's features, for the menu at the top right. The menu lists every
// child of the layout's "panel-body" stack, in order: to add a feature, add its block
// there and describe it here by the block's id (without this it shows its id).
// `action` is its action in keys.json: the menu shows the key bound to it.
export const PANELS = {
  files: { title: "Files", icon: "mods/workspace-chrome/files.svg", action: "herdr-home-keys.files" },
};
export const describe = id => ({ title: id, icon: "mods/workspace-chrome/square.svg", ...PANELS[id] });

// Files can be turned off in Herdr's welcome screen; anything else always shows.
export const available = (body, enabled) => (body?.children ?? []).map(child => child.id)
  .filter(id => id !== "files" || enabled.includes(id));
