// What the window shows, read with the Gitea CLI (`gt`, logged in by the person). Only reads.
// Nothing here knows a server: it's the one the repository's origin names.
import { appHome, exec } from "herdr";

const LIMIT = "50", TIMEOUT = 20000, AVATARS = "data/herdr-home-gitea/avatars";
const ROW = "number,title,state,author,assignees,labels,milestone,updated_at,comments";
// review_decision and mergeable cost a request for each PR: 17 seconds in a search of 50.
const FIELDS = {
  pr: { list: `${ROW},draft,mergeable,head,review_decision`, find: `${ROW},draft,head`, view: `${ROW},draft,head,base,body,created_at,reviewers` },
  issue: { list: ROW, find: ROW, view: `${ROW},body,created_at` },
};
const NOT_GITEA = /(^|\.)(github\.com|gitlab\.com|bitbucket\.org)$/i;

export const loginOf = a => typeof a === "string" ? a : a?.login ?? a?.username ?? "";

// A notice in place of the lists. none: nothing to show here; setup: gt needs something; error: it failed.
const notice = (kind, title, detail, hint) => ({ kind, title, detail, hint });
export function failure(reason, host) {
  const text = String(reason?.message ?? reason ?? "").split("\n").find(l => l.trim()) ?? "";
  if (/ENOENT|No such file|command not found|os error 2|cannot find/i.test(text))
    return notice("setup", "gt (Gitea CLI)가 없습니다", "https://gitea.com/gitea/cli 에서 설치하고 PATH에 넣은 뒤 새로고침하세요.", "gt --version");
  if (/no account for|not logged|401|unauthori[sz]ed|token/i.test(text))
    return notice("setup", "gt 로그인이 필요합니다", "터미널에서 로그인한 뒤 새로고침하세요.", `gt auth login${host ? ` --host ${host}` : ""}`);
  if (/403|forbidden/i.test(text))
    return notice("setup", "권한이 없습니다", "access token에 read:repository, read:issue 권한이 있는지 확인하세요.", text);
  return notice("error", "불러오지 못했습니다", text || "알 수 없는 오류");
}

// https://host/owner/repo of a remote, without credentials. Links use it: the API's own
// addresses can be the server's internal ones.
function webBase(remote) {
  let r = remote.trim();
  const ssh = /^[^@/]+@([^:/]+):(.+)$/.exec(r);
  if (ssh) r = `https://${ssh[1]}/${ssh[2]}`;
  r = r.replace(/^ssh:\/\/(?:[^@/]+@)?([^:/]+)(?::\d+)?\//, "https://$1/").replace(/\/\/[^@/]+@/, "//").replace(/\/$/, "").replace(/\.git$/, "");
  return /^https?:\/\//.test(r) ? r : null;
}

// The repository of a folder: { root, base, host, name }, or { notice, name }.
export async function locate(cwd) {
  const top = await exec("git", ["-C", cwd, "rev-parse", "--show-toplevel"]);
  if (top.code !== 0) return { name: cwd.split("/").at(-1), notice: notice("none", "git 저장소가 아닌 폴더입니다", "Gitea 저장소 안에 있는 터미널을 고른 뒤 다시 열어 주세요.") };
  const root = top.stdout.trim(), name = root.split("/").at(-1);
  const origin = await exec("git", ["-C", root, "remote", "get-url", "origin"]);
  if (origin.code !== 0) return { name, notice: notice("none", "원격 저장소가 없습니다", "이 저장소에는 origin이 없어 PR과 이슈를 찾을 수 없습니다.") };
  const base = webBase(origin.stdout), host = base?.split("/")[2] ?? null;
  if (host && NOT_GITEA.test(host.split(":")[0])) return { name: base.split("/").slice(-2).join("/"), notice: notice("none", "Gitea 저장소가 아닙니다", `origin이 ${host}를 가리킵니다. 이 창은 Gitea 저장소만 보여 줍니다.`) };
  return { root, base, host, name: base ? base.split("/").slice(-2).join("/") : name };
}

export const link = (repo, kind, number) => repo.base && `${repo.base}/${kind === "pr" ? "pulls" : "issues"}/${number}`;

// What the server still owes an answer. Now and then one never comes for half a minute while the
// same question asked again is answered at once: after LATE a second one goes out beside the first,
// and whichever comes first counts. They only read, so asking twice does no harm.
const LATE = 5000;
export class Requests {
  constructor() { this.waiting = new Set(); }

  run(ask) {
    return new Promise((resolve, reject) => {
      const r = { since: Date.now(), asked: 0, out: 0 };
      r.ask = () => {
        r.asked++; r.out++;
        ask().then(v => { this.waiting.delete(r); resolve(v); }, e => { if (--r.out === 0) { this.waiting.delete(r); reject(e); } });
      };
      this.waiting.add(r);
      r.ask();
    });
  }

  // Called every second, as a mod has no timer of its own here.
  tick() { for (const r of this.waiting) if (r.asked === 1 && Date.now() - r.since >= LATE) r.ask(); }

  // The longest wait: { seconds, again }, or null.
  get state() {
    const all = [...this.waiting];
    return all.length ? { seconds: Math.floor((Date.now() - Math.min(...all.map(r => r.since))) / 1000), again: all.some(r => r.asked > 1) } : null;
  }
}

const gt = (repo, args) => repo.requests.run(() => exec("gt", args, { cwd: repo.root, timeout: TIMEOUT }));
async function json(repo, args) {
  const r = await gt(repo, args);
  if (r.code !== 0) throw new Error(r.stderr || r.stdout);
  return { value: JSON.parse(r.stdout), more: /more results/i.test(r.stderr) };
}

// A page of the open ones, or with a text of every one that has it: { items, more }.
export async function list(repo, kind, text, page = 1, state = text ? "all" : "open") {
  const { value, more } = await json(repo, [kind, "list", "-L", LIMIT, "--page", String(page), "-s", state, "--json", FIELDS[kind][state === "open" ? "list" : "find"], ...text ? ["-S", text] : []]);
  return { items: value ?? [], more };
}

// A page of the closed ones, merged too. Asked for closed PRs the server takes 7 seconds, for all of them half a one.
export async function closed(repo, kind, page) {
  const { items, more } = await list(repo, kind, "", page, kind === "pr" ? "all" : "closed");
  return { items: items.filter(x => x.state !== "open"), more };
}

// All open issues, so that a milestone has all of its own, in pages at the same time: in one
// piece the server takes 2 seconds, and now and then 18. `first` gets the first page's.
export async function allIssues(repo, first) {
  const head = await list(repo, "issue"), items = new Map(head.items.map(x => [x.number, x]));
  if (head.more) first(head.items);
  for (let page = 2, more = head.more; more && page < 40; page += 4) {
    const pages = await Promise.all([0, 1, 2, 3].map(i => list(repo, "issue", "", page + i)));
    for (const x of pages.flatMap(p => p.items)) items.set(x.number, x); // one can move to the next page meanwhile
    more = pages.at(-1).more;
  }
  return { items: [...items.values()], more: false };
}

// Open milestones, the nearest due date first. Their counts include PRs.
export async function milestones(repo) {
  return (await json(repo, ["milestone", "list", "-L", "100", "--json", "id,title,description,open_issues,closed_issues,due_date"])).value ?? [];
}

// The one with this number, or null. PRs and issues share their numbers.
export async function byNumber(repo, number) {
  try {
    const { value } = await json(repo, ["api", `repos/{owner}/{repo}/issues/${number}`]);
    const kind = value.pull_request ? "pr" : "issue";
    return { kind, item: (await json(repo, [kind, "view", number, "--json", FIELDS[kind].find])).value };
  } catch (e) {
    if (/404|not found/i.test(String(e?.message ?? e))) return null;
    throw e;
  }
}

// All of one, given to `update` in parts as they arrive: { item }, { comments }, { checks } and a
// PR's { review, reviews }. Only the item has to come: a part that can't be read is null.
export async function detail(repo, kind, number, update) {
  const view = fields => json(repo, [kind, "view", String(number), "--json", fields]).then(r => r.value);
  const part = (promise, give) => promise.then(give, () => give(null));
  await Promise.all([
    view(FIELDS[kind].view).then(item => update({ item })),
    part(json(repo, ["api", `repos/{owner}/{repo}/issues/${number}/comments`]), r => update({ comments: r && (r.value ?? [])
      .map(c => ({ who: loginOf(c.user), at: c.created_at, body: c.body ?? "", picture: c.user?.avatar_url })) })),
    ...kind === "pr" ? [
      part(readChecks(repo, number), checks => update({ checks })),
      part(view("review_decision,reviews,mergeable"), r => update({ review: r ?? {}, reviews: (r?.reviews ?? [])
        .map(v => ({ who: loginOf(v.author ?? v.user), at: v.submitted_at ?? v.created_at, body: v.body ?? "", state: String(v.state ?? "").toLowerCase() })) })),
    ] : [],
  ]);
}

// gt ends with 1 or 8 when a check failed or still runs, and lists them all the same.
async function readChecks(repo, number) {
  try {
    const r = await gt(repo, ["pr", "checks", String(number), "--json", "name,state,description,url"]);
    if (r.stdout.trim()) return JSON.parse(r.stdout) ?? [];
    return r.code === 0 || /no checks/i.test(r.stderr) ? [] : null;
  } catch { return null; }
}

// People's pictures, downloaded once each: image() draws only files in this home. A failure
// leaves the person icon.
export class Avatars {
  constructor() { this.paths = {}; this.urls = {}; this.tried = new Set(); }

  path(login) { return this.paths[login]; }

  async fetch(repo, logins, urls = {}) {
    if (!repo.host) return;
    Object.assign(this.urls, urls);
    const wanted = [...new Set(logins)].filter(l => l && !this.tried.has(l));
    if (!wanted.length) return;
    wanted.forEach(l => this.tried.add(l));
    const dir = `${appHome()}/${AVATARS}`;
    await exec("mkdir", ["-p", dir]);
    await Promise.all(wanted.map(async login => {
      try {
        const name = `${repo.host}-${login}.png`.replace(/[^A-Za-z0-9._-]/g, "_");
        if ((await exec("test", ["-s", `${dir}/${name}`])).code !== 0) {
          const url = this.urls[login] ?? (await json(repo, ["api", `users/${encodeURIComponent(login)}`])).value.avatar_url;
          if (!/^https?:\/\//.test(url)) return;
          const got = await exec("curl", ["-fsSL", "--max-time", "10", "-o", `${dir}/${name}`, "--", `${url}${url.includes("?") ? "&" : "?"}size=64`]);
          if (got.code !== 0) return;
        }
        this.paths[login] = `${AVATARS}/${name}`;
      } catch { /* the icon stays */ }
    }));
  }
}
