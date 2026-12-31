# Quiet Log

친구 5~7명이 함께 쓰는 모임·여행 기록장 (정적 웹앱 + Supabase 무료 티어).

- **사이트**: https://1228ksh-spec.github.io/quiet-log/
- **백엔드**: Supabase 프로젝트 `quiet-log` (`trfuisdwiegeklfsdvfc`, Seoul 리전 아님 — 기본 리전)
- **초대코드**: Supabase `workspace_settings.invite_code`에서 설정/변경 가능

## 가입 방법

1. 사이트에 접속 → **회원가입** 탭
2. 관리자에게 받은 초대코드, 이메일, 비밀번호(6자 이상), 이름, 생일(MM-DD) 입력
3. 이메일 확인 없이 바로 입장 (Supabase Auth `Confirm email = OFF`)
4. **처음 가입한 사람이 자동으로 관리자(`role = 'admin'`)** — 공지/모임 이름 수정, 전체 삭제 가능

## 탭 구성

| 탭 | 내용 |
| --- | --- |
| 모임 · 참석 | 참석/미정/불참 RSVP, D-Day, 카톡 요약 복사, 정산 완료 체크(한 명이 토글), 댓글 |
| 캘린더 | 멤버별 필터, 모임·여행(기간) 표시, 생일 🎂 하이라이트 |
| 여행 아카이브 | 다녀온 여행 기록 + 사진(Storage 업로드) + 정산 완료 체크 + 댓글 |
| 게시판 | 카테고리(여행/일정/장소 조율, 자유), 투표, 카톡 요약 복사, 댓글 (삭제는 확인 시트 후 진행) |
| 버킷리스트 | 투표(하트), 달성 체크, 댓글 |

읽지 않은 새 글은 탭에 `NEW` 배지로 표시됩니다 (`tab_reads` 테이블 기준).

## Supabase 구성

- 스키마/RLS: [`supabase/01_schema.sql`](supabase/01_schema.sql)
- Storage 버킷/정책: [`supabase/02_storage.sql`](supabase/02_storage.sql) (public 버킷 `quiet-log-photos`)
- 정산 체크 마이그레이션: [`supabase/03_settle_done.sql`](supabase/03_settle_done.sql)
- 관리자 멤버 삭제 RPC: [`supabase/04_admin_remove_member.sql`](supabase/04_admin_remove_member.sql)
- 협동 레이드 공유 저장소(v1.1.0 초안): [`supabase/23_v110_raid_state.sql`](supabase/23_v110_raid_state.sql) — `raid_state`(월별 보스) · `raid_player_state`(유저별) + 원자적 RPC(`raid_apply_hit` · `raid_summon_next` · `raid_sync_player` · `raid_patch_state` · `raid_state_ensure`)

### 테이블

- `profiles` (id → auth.users, name, birthday_mmdd, role)
- `workspace_settings` (id=1: group_name, notice_text, invite_code)
- `meetups`, `trips`, `board_posts`, `bucket_items` — 작성자/관리자만 삭제, 멤버는 읽기·쓰기·수정
- `tab_reads` (user_id, tab, last_seen) — NEW 배지용

### 접근 규칙

- 로그인(authenticated) + `profiles` 행이 있는 멤버만 모든 데이터 조회/작성/수정
- `workspace_settings` 수정과 `profiles` 삭제는 관리자만
- `join_workspace(invite, name, birthday)` RPC(SECURITY DEFINER)로 초대코드가 맞을 때만 프로필 생성
- `admin_remove_member(user_id)` RPC(SECURITY DEFINER)로 관리자가 잘못 가입한 멤버를 삭제(프로필·읽음 기록·auth 계정)
- 사진은 `quiet-log-photos/{user_id}/...jpg` 로 업로드, 공개 URL로 읽기 (SELECT 정책 없음 → 파일 목록 조회 불가)
- `public` 스키마 테이블은 `authenticated` 에게만 GRANT, `anon` 은 접근 불가 (`supabase/03_settle_done.sql` 하단 참고)

## 배포

GitHub Pages — `main` 브랜치 `/ (root)` 에서 정적 호스팅. `index.html` + `app.js` 만으로 동작하며 Supabase JS v2 를 CDN 에서 불러옵니다.
