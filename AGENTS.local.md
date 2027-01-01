# 이 컴퓨터의 Herdr 설정

- 주로 쓰는 레이아웃은 `jera`(표시 이름 Jera, `main`의 복제본)다. 여기에 쓰는 mod는
  `herdr-home-*` 이름으로 만든다. `.gitignore`가 이 이름만 추적한다.
- **기능이나 단축키를 추가하거나 바꾸면 단축키 목록에도 나오게 한다.** 목록은
  사이드바 설정 버튼 옆의 단축키 버튼(`mods/herdr-home-shortcuts`)이다.
  - 키는 `keys.json`의 `layout:jera`에 넣는다. 목록에 자동으로 나온다.
  - 설명은 그 기능이 있는 mod의 `shortcuts.json`에 한국어로 쓴다. mod가 직접
    처리하는 키(방향키 등)는 같은 파일의 `keys`에 적는다. 형식은
    `mods/herdr-home-shortcuts/main.js` 맨 위 주석에 있다.
- 앱 명령이 아닌 동작에 키를 붙일 때는 `mods/herdr-home-keys`에 명령을 추가한다.
- 오른쪽 패널에 기능을 더할 때는 `layouts/jera.json`의 `panel-body`에 블록을
  추가하고 `mods/herdr-home-tabs/panels.js`에 이름, 아이콘, 단축키 동작(`action`)을
  적는다. 오른쪽 위 패널 메뉴에 단축키와 함께 나온다. 탭 바에 버튼을 따로 늘리지 않는다.
- **Jera의 색은 `themes/jera-*.json`(candle, paper, black)에서 정한다.** mod에는 `#rrggbb`를 직접 쓰지 않고
  `theme()`의 이름을 쓴다. 앱에 없는 색은 `colors`에 새 이름으로 더하고(`radar_tool`,
  `beam` 등) mod에서는 그 이름이 없는 테마를 위해 `t.radar_tool ?? "#966746"`처럼 읽는다.
  - 새 색 이름은 모든 파일에 넣는다. 테마를 늘릴 때는 `themes/jera-candle.json`을 `themes/jera-<이름>.json`으로 복사해 고친다.
    테마 선택 창(명령 팔레트의 "테마 변경", `mods/herdr-home-theme`)에 저절로 나온다. 이 창은 지금 layout의
    테마(이름이 `<layout>`이거나 `<layout>-`로 시작)만 보여 준다.
  - `jera-paper`는 Herdr의 `paper`에 Jera의 색 이름을 더한 것이다.
  - 배경 그림은 `backgrounds/`에 모은다(남의 작품이라 git에 넣지 않는다). 명령 팔레트의 "배경 변경"
    (`mods/herdr-home-backdrop`)이 고른 그림을 `layouts/jera.json` 루트의 `background.image`에,
    비침 정도를 옵션 `backdrop`(settings.json)에 적는다.
  - 그림을 덮는 색은 테마의 `veil_<비침 %>`이고 `chrome`에 투명도를 붙인 값이다. `chrome`을 고치면 함께 고친다.
    이 색이 없는 테마(Herdr 기본)에서는 자홍색이 되므로 테마 변경이 그림을 끈다.
  - 그림이 켜지면 탭(`mods/herdr-home-tabs`)과 터미널 위쪽 줄(`mods/herdr-home-pane`, `sheet-pane`의 복제본)은
    `layoutOptions().backdrop`을 보고 배경을 칠하지 않는다. 테마의 `background`는 불투명하게 둔다.
  - 새 컴퓨터에서는 그림을 다시 받아 `backgrounds/`에 둔다: `candle.jpg` https://wallhaven.cc/w/qr57qq ,
    `book.jpg` https://wallhaven.cc/w/8g6gyk
- 터미널 글꼴은 `Sarasa Term K` Light(굵은 글씨는 SemiBold)다. 파일은 `fonts/`에 있고
  git에는 없다. 없으면 `font-sarasa-gothic`(Homebrew)의 ttc에서 두 굵기만 꺼내 넣는다.
  `Sarasa Mono K`는 `…`, `↓`가 두 칸이라 옆 글자와 붙는다.
- mod에서 터미널에 키를 보낼 때는 `terminal.send_key`를 쓴다. `hc keys`는 사용자 입력이
  3초쯤 멈출 때까지 기다린다.
