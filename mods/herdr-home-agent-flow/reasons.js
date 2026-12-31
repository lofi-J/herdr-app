// Why a call failed, in Korean. Claude Code's own words are nearly always the same few, so
// they have a translation; any other error gets a Korean category and stays as it was written.
// No Herdr imports, so node can run it.

export const LOOPS = {
  blocked: { label: "권한 차단", color: "blocked" },
  paused: { label: "auto mode 보류", color: "blocked" },
  unknown: { label: "auto mode 판정 실패", color: "blocked" },
  failing: { label: "같은 실패 반복", color: "blocked" },
  unfixed: { label: "고쳐도 같은 오류", color: "blocked" },
};

const KNOWN = [
  // Auto mode, permissions and guardrails.
  [/Auto mode paused this call because it needs a fact/, "판단에 필요한 정보가 부족해 실행이 보류됨"],
  [/Auto mode paused this call because it needs to see a file/, "관련 파일 내용을 먼저 확인해야 해서 실행이 보류됨"],
  [/Auto mode paused this call because it needs to see what a path holds/, "경로에 무엇이 있는지 먼저 확인해야 해서 실행이 보류됨"],
  [/Auto mode did not run this call because it comes after/, "앞선 작업이 확인을 기다리고 있어 함께 보류됨"],
  [/Auto mode paused this call/, "auto mode가 판단을 미뤄 실행이 보류됨"],
  [/auto mode classifier gave no verdict/, "auto mode가 일시적으로 판정하지 못함"],
  [/built-in Claude Code safety check.*removals/, "너무 많은 파일을 지울 수 있는 명령이라 안전장치가 차단함"],
  [/built-in Claude Code safety check/, "Claude Code 안전장치가 차단함"],
  [/browser-internal or unparseable URLs/, "브라우저 내부 페이지라 조작할 수 없음"],
  [/Couldn't determine which page/, "어느 페이지에서 할 작업인지 확인하지 못함"],
  [/Permission to use (\S+).* has been denied/, m => `권한 설정에서 ${m[1]} 사용이 거부됨`],
  // Claude Code's file tools.
  [/File does not exist/, "파일이 없음"],
  [/String to replace not found/, "바꿀 문구를 파일에서 찾지 못함"],
  [/Found \d+ matches of the string to replace/, "바꿀 문구가 파일에 여러 번 나와 특정하지 못함"],
  [/File has not been read yet/, "파일을 먼저 읽지 않아 수정하지 못함"],
  [/File has been (unexpectedly )?modified since/, "읽은 뒤에 파일이 바뀌어 수정하지 못함"],
  [/exceeds maximum allowed (tokens|size)/, "파일이 너무 커서 한 번에 읽지 못함"],
  // Shell and network.
  [/command not found: (\S+)/, m => `명령을 찾을 수 없음: ${m[1]}`],
  [/(\S+): command not found/, m => `명령을 찾을 수 없음: ${m[1]}`],
  [/ModuleNotFoundError: No module named '([^']+)'/, m => `Python 모듈이 없음: ${m[1]}`],
  [/Cannot find (?:module|package) '([^']+)'/, m => `모듈을 찾을 수 없음: ${m[1]}`],
  [/(\S+): No such file or directory/, m => `파일이나 폴더가 없음: ${m[1]}`],
  [/^(?:\(eval\):\d+: )?=+ not found$/, "명령 문법 오류"],
  [/^(?:\(eval\):\d+: )?(\S+) not found$/, m => `찾을 수 없음: ${m[1]}`],
  [/JSONDecodeError|is not valid JSON|in JSON at position/, "JSON 형식 오류"],
  [/connection was lost before its result/, "도구와 연결이 끊김"],
  [/ENOENT/, "파일이나 폴더가 없음"],
  [/parse error|syntax error near/, "명령 문법 오류"],
  [/no matches found: (.+)/, m => `조건에 맞는 파일이 없음: ${m[1]}`],
  [/EACCES|EPERM|Permission denied|Operation not permitted/, "파일이나 명령에 접근할 권한이 없음"],
  [/EADDRINUSE|address already in use/i, "포트를 이미 다른 프로그램이 쓰고 있음"],
  [/ECONNREFUSED|Connection refused/i, "서버에 연결할 수 없음 (연결 거부)"],
  [/ENOTFOUND|Could not resolve host/i, "서버 주소를 찾을 수 없음"],
  [/killed while Claude Code was shutting down/, "Claude Code가 종료되면서 명령이 중단됨"],
  [/timed out|ETIMEDOUT|timeout of/i, "시간 초과"],
  [/^Exit code (\d+)$/, m => `오류 메시지 없이 실패함 (종료 코드 ${m[1]})`],
];

// By what was run, when the error itself isn't known.
const KINDS = [
  [/\b(test|tests|vitest|jest|pytest|playwright|cypress|rspec)\b/i, "테스트 실패"],
  [/\b(tsc|typecheck|type-check|mypy|pyright)\b/i, "타입 검사 실패"],
  [/\b(lint|eslint|biome|ruff|prettier)\b/i, "린트 실패"],
  [/\b(build|compile|webpack|vite)\b/i, "빌드 실패"],
  [/\b(install|add|ci)\b/i, "설치 실패"],
  [/^git\b/i, "git 명령 실패"],
];

// { text, original }: original is null when text already is it (or there is nothing to add).
export function explain(loop) {
  const reason = loop.reason ?? "";
  for (const [re, korean] of KNOWN) {
    const m = re.exec(reason);
    if (m) return { text: typeof korean === "string" ? korean : korean(m), original: reason, known: true };
  }
  const kind = loop.kind === "blocked" ? "권한 검사에서 차단됨" : KINDS.find(([re]) => re.test(loop.what))?.[1] ?? "실행 실패";
  return { text: kind, original: reason || null, known: false };
}
