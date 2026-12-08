# 하루 Spotify 연결 준비

하루는 사용자가 직접 만든 Spotify 앱으로 연결한다(Authorization Code with PKCE라 Client Secret은 쓰지 않는다). 한 번만 하면 된다.

**먼저 알아 둘 것: Premium.** Spotify 개발자 문서는 Web API를 쓰려면 계정이 Spotify Premium이어야 한다고 적고 있다. 곡을 골라 트는 것(`아이유 좋은 날 틀어줘`)과 셔플·반복 켜기는 Premium이 필요하다. Premium이 아니면 하루가 "곡을 골라 틀려면 Spotify Premium이 필요해요. 재생·멈춤·다음 곡은 돼요"라고 말하고, 재생·멈춤·다음 곡은 지금처럼 미디어 키로, 셔플·반복은 Spotify 앱의 버튼을 눌러서 한다.

1. [Spotify 개발자 대시보드](https://developer.spotify.com/dashboard)에 Spotify 계정으로 로그인한다.
2. **Create app**을 누르고 채운다.
   - **App name**·**App description**: 아무거나(예: `Haru`, `내 음성 비서`). 로그인할 때 이 이름이 보인다.
   - **Redirect URIs**: 정확히 `http://127.0.0.1:47617/callback`을 넣고 **Add**.
     - 글자 하나까지 같아야 한다. `localhost`는 Spotify가 받지 않는다(반드시 `127.0.0.1`). 끝에 `/`를 붙이지 않는다. `https`가 아니라 `http`다(내 PC 안에서만 쓰는 주소라 괜찮다).
   - **Which API/SDKs are you planning to use?** 같은 칸이 나오면 **Web API**를 체크한다.
   - 개발자 약관(Developer Terms of Service)에 동의하고 **Save**.
3. 만든 앱의 화면(**Settings**)에서 **Client ID**를 복사한다. Client Secret은 필요 없다.
4. `%APPDATA%\Haru\config.json`(탐색기 주소창에 `%APPDATA%\Haru`)을 메모장으로 열어 `spotifyClientId`에 붙여 넣고 저장한다.
   ```json
   "spotifyClientId": "여기에 Client ID"
   ```
   Client ID는 비밀이 아니지만 하루 코드에는 들어 있지 않다. 사람마다 자기 앱을 만든다.
5. 하루를 다시 시작하고 트레이 메뉴 → **Spotify 연결**. 브라우저가 열리면 로그인하고 **동의**를 누른다.
   - 하루가 부탁하는 권한은 셋이다: 재생 상태 보기, 재생 조절, 지금 나오는 곡 보기.
6. 하루가 "Spotify에 연결했어요"라고 말하면 끝.

## 쓰는 법

- "아이유 좋은 날 틀어줘", "스포티파이에서 뉴진스 플레이리스트 틀어줘", "아이유 노래 틀어줘"
  - 말 안에 곡 이름이 있으면 그 곡을 튼다. 곡 이름이 하나도 안 맞으면 첫 곡을 틀지 않고 후보 카드(곡 3개 + 가수 노래 모음)를 보인다. "2번"처럼 고른다.
- "지금 나오는 노래 뭐야" — 지금 곡 카드
- "스포티파이 셔플 켜줘", "반복 꺼줘"
- 재생 중인 기기가 없으면 이 PC의 Spotify 앱에서 튼다. 앱이 꺼져 있으면 켜고 5초까지 기다린다. 그래도 안 나타나면 "Spotify 앱을 켜 주세요".

## 알아 둘 것

- 토큰은 Windows 암호화(DPAPI)로 `%APPDATA%\Haru\spotify-token.bin`에만 저장된다. 이 파일은 다른 사람에게 주지 않는다.
- "47617 포트가 바빠서 연결을 못 해요": 다른 프로그램이 이 포트를 쓰고 있다. 그 프로그램을 끄고 다시 **Spotify 연결**한다. 연결이 끝나면 하루는 포트를 바로 놓는다.
- 대시보드에서 만든 앱은 개인용(Personal)이라, 다른 Spotify 계정으로 쓰려면 대시보드의 **User Management**에 그 계정을 넣어야 한다(최대 5명). 자기 계정만 쓰면 할 일이 없다.
- 연결이 끊겼다고 하면(비밀번호 변경, 앱 권한 취소) 트레이에서 **Spotify 다시 연결**.
- 끊으려면 트레이 → **Spotify 연결 끊기**. Spotify에는 토큰 취소 주소가 없어서 하루는 토큰 파일만 지운다. 완전히 끊으려면 Spotify 계정 설정의 **앱 관리**(Manage apps)에서 이 앱을 제거한다.
