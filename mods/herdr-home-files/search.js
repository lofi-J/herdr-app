// Finding files by name: every file under a folder, and the ones a query matches.
import { exec } from "herdr";

const SKIP = [".git", "node_modules", ".next", ".turbo", ".cache", ".venv", "__pycache__", "Library", ".Trash"]; // never searched
const MOST = 50000;
export const SHOWN = 200;

// Paths relative to the folder. Git-ignored files are in it, as they are in the tree.
export async function names(folder, on) {
  const skip = SKIP.map(name => `-name ${name}`).join(" -o ");
  const r = await exec("sh", ["-c", `cd "$1" && find . -maxdepth 12 \\( ${skip} \\) -prune -o ! -type d -print 2>/dev/null | head -n ${MOST}`, "files", folder], { on, timeout: 15000 });
  if (r.code !== 0) throw new Error(r.stderr || "Cannot search this folder");
  // macOS can give Hangul in pieces (NFD); `find` is what a query is compared with.
  return r.stdout.split("\n").filter(Boolean).map(line => {
    const path = line.slice(2), find = path.normalize("NFC").toLowerCase();
    return { path, find, name: find.slice(find.lastIndexOf("/") + 1) };
  });
}

// Every word must be somewhere in the path. Best first: the name itself, its start, in the name, only in the folders.
export function match(files, query) {
  const words = query.normalize("NFC").toLowerCase().split(/\s+/).filter(Boolean);
  const rank = ({ name }) => name === words[0] || name.replace(/\.[^.]+$/, "") === words[0] ? 0 : name.startsWith(words[0]) ? 1 : words.every(w => name.includes(w)) ? 2 : 3;
  const found = files.filter(f => words.every(w => f.find.includes(w))).map(f => ({ ...f, rank: rank(f) }))
    .sort((a, b) => a.rank - b.rank || a.path.length - b.path.length || (a.path < b.path ? -1 : 1));
  const rows = found.slice(0, SHOWN).map(({ path }) => {
    const cut = path.lastIndexOf("/");
    return { path, parent: "", folder: cut < 0 ? "" : path.slice(0, cut), name: path.slice(cut + 1), dir: false, depth: 0 };
  });
  return { rows, total: found.length };
}
