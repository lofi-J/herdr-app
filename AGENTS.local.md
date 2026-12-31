# 이 컴퓨터의 Herdr 설정

- 주로 쓰는 레이아웃은 `herdr-home`(`main`의 복제본)이다. 여기에 쓰는 mod는
  `herdr-home-*` 이름으로 만든다. `.gitignore`가 이 이름만 추적한다.
- **기능이나 단축키를 추가하거나 바꾸면 단축키 목록에도 나오게 한다.** 목록은
  사이드바 설정 버튼 옆의 단축키 버튼(`mods/herdr-home-shortcuts`)이다.
  - 키는 `keys.json`의 `layout:herdr-home`에 넣는다. 목록에 자동으로 나온다.
  - 설명은 그 기능이 있는 mod의 `shortcuts.json`에 한국어로 쓴다. mod가 직접
    처리하는 키(방향키 등)는 같은 파일의 `keys`에 적는다. 형식은
    `mods/herdr-home-shortcuts/main.js` 맨 위 주석에 있다.
- 앱 명령이 아닌 동작에 키를 붙일 때는 `mods/herdr-home-keys`에 명령을 추가한다.
- 오른쪽 패널에 기능을 더할 때는 `layouts/herdr-home.json`의 `panel-body`에 블록을
  추가하고 `mods/herdr-home-tabs/panels.js`에 이름, 아이콘, 단축키 동작(`action`)을
  적는다. 오른쪽 위 패널 메뉴에 단축키와 함께 나온다. 탭 바에 버튼을 따로 늘리지 않는다.
- 터미널 글꼴은 `Sarasa Term K` Light(굵은 글씨는 SemiBold)다. 파일은 `fonts/`에 있고
  git에는 없다. 없으면 `font-sarasa-gothic`(Homebrew)의 ttc에서 두 굵기만 꺼내 넣는다.
  `Sarasa Mono K`는 `…`, `↓`가 두 칸이라 옆 글자와 붙는다.
- mod에서 터미널에 키를 보낼 때는 `terminal.send_key`를 쓴다. `hc keys`는 사용자 입력이
  3초쯤 멈출 때까지 기다린다.
