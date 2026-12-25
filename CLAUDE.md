# CLAUDE.md — ci-actions

複数のリポジトリの CI が共有する composite action 集。使い方と入出力は `README.md`、CI の環境の用意は `.github/workflows/ci.yml`、検査の中身は `package.json` が正本。

## 変えるときに守ること

- 呼び出し側はコミット SHA で固定する。`main` に入れた変更は、呼び出し側が SHA を上げるまで届かない。
- 入力・出力・必要な権限の変更は、SHA を上げた呼び出し側を壊しうる。`README.md` の一覧も同じ PR で直す。
- 外部の action もコミット SHA で固定する。

## 公開リポジトリなので書かないもの

コード・テスト・コミット・ブランチ名・PR のすべてが公開される。push した後に消しても、公開された前提で扱う。

- 秘密情報、実在の AWS アカウント ID・ARN・メールアドレス・Webhook URL（テストには架空の値を使う）
- 顧客名、社内の運用手順、非公開リポジトリの中身

## 検証

リポジトリのルートで実行し、exit 0 になること。中身は `package.json` の scripts が正本で、CI も同じものを呼ぶ。

```bash
npm run check
```

`actionlint`・`shellcheck`・`node`・PyYAML 入りの `python3` が要る。依存パッケージは無いので `npm install` はしない。テストは PATH の `bash` が 5 系である必要がある（3.2 では落ちる。macOS で `/bin` が先なら `PATH="/opt/homebrew/bin:$PATH" npm run check`）。検査の対象は git が追跡しているファイルなので、新しいファイルは `git add` してから流す。

## 進め方

- 動作を変えるときは、テストを先に書いて失敗を確かめる。テストを通すために期待値を弱めない。
- `main` へは PR で入れ、CI の成功を確かめる。
- 状態は記憶や推測でなく、実物（コード・GitHub・AWS など）の現在値で確かめる。完了は、実行したコマンドと exit code を添えて報告する。
- 検査や hook を `--no-verify` などで迂回せず、原因を直す。
- リリース・デプロイ・AWS への書き込みと、自分が作っていないブランチや worktree の削除は、ユーザーの了承を得てから行う。
