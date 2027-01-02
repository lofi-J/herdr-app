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

const LINES = 1000; // as many as are read

// Lines with the text, in files of up to 1 MB, whatever its case: { rows, total, more }. ripgrep where there is
// one, else grep. Not over a whole home folder: that reads everything the person has.
export async function inside(folder, text, on) {
  const script = `[ "$1" = "$HOME" ] || [ "$1" = / ] && exit 3
cd "$1" || exit 1
if command -v rg >/dev/null 2>&1; then
  rg -n --no-heading --color never --null -i -F --hidden --no-ignore --max-filesize 1M --max-count 50 --max-columns 600 --max-columns-preview ${SKIP.map(name => `-g '!**/${name}/**'`).join(" ")} -- "$2" . 2>/dev/null
else
  grep -rnIiF --null -m 50 ${SKIP.map(name => `--exclude-dir=${name}`).join(" ")} -- "$2" . 2>/dev/null
fi | head -n ${LINES}`;
  const r = await exec("sh", ["-c", script, "files", folder, text], { on, timeout: 20000 });
  if (r.code === 3) throw new Error("홈 폴더 전체에서는 내용을 검색하지 않습니다");
  if (r.code !== 0) throw new Error(r.stderr || "Cannot search this folder");
  const want = text.toLowerCase(), found = [];
  for (const out of r.stdout.split("\n")) {
    const nul = out.indexOf("\0"), colon = out.indexOf(":", nul);
    if (nul < 0 || colon < 0) continue;
    const path = out.slice(2, nul), line = Number(out.slice(nul + 1, colon)), whole = out.slice(colon + 1).replace(/\r$/, "").slice(0, 600);
    const at = whole.toLowerCase().indexOf(want), from = Math.max(whole.search(/\S|$/), at - 24); // some of what's before it, in a narrow panel
    found.push({ path, line, key: `${path}:${line}`, parent: "", dir: false,
      before: at < 0 ? whole.trim() : (from > whole.search(/\S|$/) ? "…" : "") + whole.slice(from, at),
      hit: at < 0 ? "" : whole.slice(at, at + text.length), after: at < 0 ? "" : whole.slice(at + text.length) });
  }
  found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line));
  const counts = new Map();
  for (const row of found) counts.set(row.path, (counts.get(row.path) ?? 0) + 1);
  const rows = found.slice(0, SHOWN);
  // The first row of each file has the file's name over it.
  rows.forEach((row, i) => { if (rows[i - 1]?.path !== row.path) row.head = { name: row.path.slice(row.path.lastIndexOf("/") + 1), folder: row.path.slice(0, Math.max(0, row.path.lastIndexOf("/"))), count: counts.get(row.path) }; });
  return { rows, total: found.length, more: found.length >= LINES };
}
