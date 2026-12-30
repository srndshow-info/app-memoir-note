# MemoirNote

iPhone で過去の思い出ノートを毎日 1 件見返して書き足す PWA

Dev 共通ルール: `/Users/kakeru/Dev/_system/rules/dev.md`（Claude は作業指示書と点検、Codex は実装）。Codex は `/Users/kakeru/Dev/_system/rules/codex.md` も読む。
作業開始時に `README.md`・`_TODO.md`・`docs/decisions.md` を読む。

## このプロジェクトのルール

<!-- 両エージェントが必ず守る制約だけを書く。例: 公開範囲、使ってはいけないサービス、変えてはいけないデータ形式、課金の禁止 -->
- 依存の追加は、ブリーフに明記されたものだけ。

## 検証方法

<!-- 実装者がそのまま実行できる形で。ブリーフの「検証方法」の既定値になる -->
- テスト・確かめ方のコマンドは `README.md` の「開発と検証」（`node --test tests/`・`node --check`・`git diff --check`）
- 起動: `cd ~/Dev/4_アプリ && python3 -m http.server 8080 --bind 127.0.0.1` → `http://localhost:8080/MemoirNote/?demo=1`
- 確認する操作: 画面は Claude が 390×844・844×390 とダークモードで確かめる。実際のログイン・Drive・写真の変換・ホーム画面からの起動は本人の iPhone で確かめる
