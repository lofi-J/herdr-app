// Herdr's agents and scan.py's findings as one tree per session, and its bottlenecks.
// A node: { key, agent, sub, name, model, doing, state, start, end, spans, loop, wait, children }
// state: "wait" (for the person), "loop", "work", "done" (a finished sub-agent), or for a
// session with nothing to do "unseen" (it finished, not looked at yet) and "idle".
import { agents, terminals } from "herdr";
import { LOOPS, explain } from "./reasons.js";
import { modelName } from "./sessions.js";

const NOTHING = { model: null, start: 0, loops: [], pending: [], spans: [], subs: [], ended: 0 };
const short = (text, max = 200) => text.length > max ? `${text.slice(0, max - 1)}…` : text;
const toolName = tool => tool.split("__").at(-1);
const doing = pending => pending.length ? [toolName(pending.at(-1).tool), pending.at(-1).what].filter(Boolean).join(" · ") : "생각 중";

export function lasted(ms) {
  const s = Math.max(0, Math.floor(ms / 1000)), m = Math.floor(s / 60);
  if (m >= 1440) return `${Math.floor(m / 1440)}일 ${Math.floor(m % 1440 / 60)}시간`;
  return m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : m ? `${m}분 ${s % 60}초` : `${s}초`;
}

export function gather(found, sessions) {
  const now = Date.now(), reports = new Map(terminals().map(k => [k.address, k.report])), roots = [];
  for (const agent of agents()) {
    const own = found[agent.address] ?? NOTHING, known = sessions.get(agent.address);
    const running = own.subs.filter(s => !s.end);
    const active = agent.status === "working" || agent.status === "blocked", rests = !active && !running.length;
    const report = reports.get(agent.address);
    const root = {
      key: agent.address, agent, sub: null, model: modelName(own.model) ?? known.model ?? null, space: agent.space_name,
      name: known.name || agent.title.replace(/^[^\p{L}\p{N}]+/u, "") || agent.program?.name || agent.address,
      start: own.start || agent.since || now, end: null, spans: own.spans, loop: active ? own.loops[0] ?? null : null, wait: null, children: [],
      total: rests ? 0 : running.length + own.ended, ended: own.ended, since: agent.since,
    };
    const waitsForSubs = running.length > 0 && own.pending.every(p => p.tool === "Agent" || p.tool === "Task");
    root.doing = waitsForSubs ? `서브에이전트 ${running.length}개를 기다리는 중` : own.pending.length ? doing(own.pending) : short(report?.msg ?? "", 120) || doing([]);
    root.waitsForSubs = waitsForSubs;
    if (agent.status === "blocked") {
      // As the agent itself reported it: a permission isn't in the records before it's answered.
      const text = report?.msg?.trim() || own.pending.find(p => p.tool === "AskUserQuestion")?.what || "";
      const approval = report?.kind === "permission", m = /^approve ([^:]+): ([\s\S]*)$/.exec(text);
      root.wait = { since: agent.since ?? now, approval, tool: approval ? m?.[1] ?? null : null,
        text: short(approval ? m?.[2] ?? text.replace(/^approve /, "") : text.replace(/^answer: /, "")) || "터미널에서 확인해 주세요" };
      root.doing = `${approval ? "승인" : "질문"}: ${root.wait.text}`;
      // What it was doing until then ends where the wait began.
      root.spans = own.spans.filter(s => s[1] < root.wait.since).map(([k, a, b]) => [k === "wait" ? "think" : k, a, Math.min(b ?? now, root.wait.since)]);
      root.spans.push(["wait", root.wait.since, null]);
    } else if (agent.status !== "working") root.spans = own.spans.filter(s => s[2] !== null);
    root.state = root.wait ? "wait" : root.loop ? "loop" : !rests ? "work" : agent.status === "done" ? "unseen" : "idle";
    if (rests) root.doing = root.state === "unseen" ? "작업 완료, 아직 확인하지 않음" : "다음 요청을 기다리는 중";

    // As in the sidebar: what a resting session's sub-agents did is over.
    const subs = rests ? [] : own.subs;
    const nodes = new Map(subs.map(sub => [sub.id, {
      key: `${agent.address}-${sub.id}`, agent, sub, name: sub.name, model: modelName(sub.model), start: sub.start, end: sub.end || null, spans: sub.spans,
      loop: sub.loops[0] ?? null, wait: null, children: [], state: sub.end ? "done" : sub.loops.length ? "loop" : "work",
      doing: sub.end ? `${sub.stopped ? "중단됨" : "완료"} · ${lasted(sub.end - sub.start)}` : doing(sub.pending),
    }]));
    for (const sub of subs) {
      const parent = nodes.get(sub.parent), node = nodes.get(sub.id);
      node.parent = parent && parent !== node ? parent : root;
      node.parent.children.push(node);
    }
    roots.push(root);
  }
  const all = [];
  const walk = (node, root) => { node.root = root; all.push(node); node.children.forEach(c => walk(c, root)); };
  roots.forEach(r => walk(r, r));

  // Who waits for the person stands still until answered, so they come first; then what goes round.
  const necks = [
    ...all.filter(n => n.wait).sort((a, b) => a.wait.since - b.wait.since),
    ...all.filter(n => n.loop && !n.wait).sort((a, b) => b.loop.attempts - a.loop.attempts || a.loop.since - b.loop.since),
  ].map(node => describe(node, now));
  const weight = r => Math.min(...necks.map((n, i) => n.node.root === r ? i : Infinity), Infinity);
  const rest = r => ["unseen", "idle"].indexOf(r.state); // -1: at work
  roots.sort((a, b) => weight(a) === weight(b) ? rest(a) - rest(b) || (rest(a) < 0 ? 0 : (b.since ?? 0) - (a.since ?? 0)) : weight(a) - weight(b));
  return { roots, all, necks, subs: all.length - roots.length, now };
}

function describe(node, now) {
  const running = node.children.filter(c => c.state !== "done").length;
  if (node.wait) return {
    node, color: "working", since: node.wait.since, label: node.wait.approval ? "내 승인 대기" : "내 답변 대기", text: node.wait.text, original: null, known: true,
    facts: [
      ["요청", node.wait.approval ? `${node.wait.tool ?? "작업"} 실행 승인` : "질문에 답변"],
      ["작업 시작", `${lasted(now - node.start)} 전`],
      ["서브에이전트", node.total ? `${node.ended}/${node.total} 완료` : "없음"],
      ["영향", running ? `세션 멈춤, 서브에이전트 ${running}개는 진행 중` : "답할 때까지 세션이 멈춤"],
    ],
  };
  const { loop } = node, why = explain(loop);
  return {
    node, color: LOOPS[loop.kind].color, since: loop.since, label: LOOPS[loop.kind].label, ...why,
    facts: [
      ["막힌 작업", [toolName(loop.tool), loop.what].filter((x, i, l) => x && l.indexOf(x) === i).join(" · ")],
      ["시도", `${loop.attempts}회, 성공 0회`],
      ["마지막 시도", `${lasted(now - loop.last)} 전`],
      ["영향", !node.sub ? (running ? `서브에이전트 ${running}개는 진행 중` : "이 세션의 작업이 늦어짐")
        : node.parent.sub || node.root.waitsForSubs ? "부모가 기다리는 중" : "부모는 다른 작업 중"],
    ],
  };
}
