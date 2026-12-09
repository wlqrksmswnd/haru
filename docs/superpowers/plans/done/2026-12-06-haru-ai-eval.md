# 하루 AI 평가 세트 구현 계획 (2026-12-06)

설계: `docs/superpowers/specs/2026-12-06-haru-ai-eval-design.md`. 브랜치 `feat/ai-eval`.

## 파일

- `app/eval/fixture.ts`: 날짜, 앱 이름, 프로젝트와 한 줄 설명, AI 맥락.
- `app/eval/cases.ts`: `EvalCase { text, expect, layer, source? }`. `expect`는 `Action`(아래) 하나.
- `app/eval/harness.ts`: `runCase(case, { ai })` → `CaseResult { actual, handledBy, asked, correct, aiCalls[] }`, `summarize(results)`, `costOf(usage)`.
  - 가짜 도구는 받은 호출을 `Action`으로 남긴다: `launchApp{app}`, `openProject{project}`, `checkPort|killPort{port}`, `startServer…stopTests{project}`, `showClaude`, `addEvent{date,time}`, `showSchedule{day}`, `showMail`, `answer`(AI 답 카드), `nothing`.
  - 앱 켜기는 임시 폴더의 빈 `.lnk`로 진짜 `findShortcut`을 써서 없으면 `miss`.
  - 확인 카드(`yes` 버튼)가 뜨면 `handleAction('yes')`로 답하고 `asked: true`.
  - AI 클라이언트는 `messages.create`를 감싸 `usage`·시간을 모은다.
- `app/tests/eval/pipeline.test.ts`: 키 없는 모드(`npm test`). rule 문장은 맞아야, ai 문장은 틀린 실행이 없어야.
- `app/eval/live.eval.ts` + `app/vitest.eval.config.mts` + `npm run eval`: 실제 키로 전부 돌리고 요약 출력, `app/eval/results/`에 JSON.

## 단계

1. fixture·cases·harness 작성.
2. 키 없는 테스트 작성 → 실패하는 문장은 기대가 틀렸는지 규칙 버그인지 가린다(규칙 버그면 로드맵 `[추가]`로 남기고 그 문장의 layer를 고치지 않음 — 테스트는 `known`으로 표시).
3. live 설정과 스크립트, `.gitignore`에 `app/eval/results/`.
4. 사용자 키로 live 한 번 → 기준 점수를 로드맵 3단계 `[추가]`에 적는다.
5. CLAUDE.md 명령어·구조 갱신, test·typecheck·build, 커밋.
