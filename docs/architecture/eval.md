# 하루 구조: AI 평가 세트

[목차](README.md)

**AI 평가 세트** (`app/eval/`, 설계 `specs/2026-12-06-haru-ai-eval-design.md`): `cases.ts`의 90문장을 `harness.ts`가 진짜 `Orchestrator`(규칙·`resolveProject`·`guessName`·AI 해석기)에 넣고, 실행 도구만 가짜로 두어 무엇을 했는지·누가 처리했는지(`learning.record`의 `by`)·확인 카드를 거쳤는지·AI 호출별 토큰·비용·시간을 모은다. 고정 환경은 `fixture.ts`(2026-12-07 월 10시, 지금 프로젝트 Haru, 앱은 임시 폴더의 빈 `.lnk`). 문장마다 `layer`: `rule`은 키 없이도 맞아야 하고 `ai`는 키 없을 때 규칙이 엉뚱한 일을 하면 안 된다(`tests/eval/pipeline.test.ts`, `npm test`에 들어감). `known`은 알려진 규칙 버그로, 고치면 테스트가 실패해 표시를 지우라고 알린다. 해석을 바꾸면 문장을 더하고 `npm run eval`로 기준 점수(로드맵 3단계 `[추가] AI 평가 세트`, 최근 값은 `plans/done/2026-12-06-haru-ai-improvements.md` "기록")와 비교한다. `EVAL_REPEAT=3`이면 세 번 돌려 평균·최저·최고와 흔들린 문장을 보여 준다. 문장마다 `learned`(미리 배운 표현), `rules`(기억), `macros`(묶음), `expectAll`(여러 실행)을 달 수 있다.

**녹음 평가** (`app/eval/voice.eval.ts`, `eval/voice/voiceBench.ts`, 3.6단계 ①): `voice/`에서 `.venv\Scripts\python -m haru_voice.train.export_bench`로 `data/bench`의 녹음을 받아쓴 뒤 `npm run eval:voice`. 기준 문장을 규칙이 읽은 명령과 견준다: 짧은 답(확인·선택)은 두 귀(`pickAnswer`)로, 다른 명령은 Whisper 글로, 규칙이 못 읽는 문장은 글자 오류율(CER)로. 빈 받아쓰기 수와 환각 글이 명령으로 읽힌 수도 센다. 목표(짧은 답 95% 이상, 빈 받아쓰기 3% 이하, 환각 실행 0)와 견줘 보여 주기만 하고 실패하지 않는다. 결과는 `eval/results/voice-YYYYMMDD-HHmm.json`. `transcripts.jsonl`이 없으면 건너뛴다.
