# CLAUDE.md — ci-actions

複数のリポジトリの CI が共有する composite action 集。使い方と入出力は `README.md`、CI の手順は `.github/workflows/ci.yml` が正本。

## 変えるときに守ること

- 呼び出し側はコミット SHA で固定する。`main` に入れた変更は、呼び出し側が SHA を上げるまで届かない。
- 入力・出力・必要な権限の変更は、SHA を上げた呼び出し側を壊しうる。`README.md` の一覧も同じ PR で直す。
- 外部の action もコミット SHA で固定する。

## 公開リポジトリなので書かないもの

コード・テスト・コミット・ブランチ名・PR のすべてが公開される。push した後に消しても、公開された前提で扱う。

- 秘密情報、実在の AWS アカウント ID・ARN・メールアドレス・Webhook URL（テストには架空の値を使う）
- 顧客名、社内の運用手順、非公開リポジトリの中身

## 検証

リポジトリのルートで実行し、すべて exit 0 になること。bash は 5 系を使う（3.2 ではテストが落ちる）。最後の行は PyYAML が要る。

```bash
actionlint
git ls-files '*.sh' -z | xargs -0 shellcheck -S warning
git ls-files -z '*.test.sh' | xargs -0 -n1 bash
git ls-files -z '*.test.mjs' | xargs -0 node --test
python3 -c 'import glob, yaml; assert all(yaml.safe_load(open(f))["runs"]["using"] == "composite" for f in glob.glob("*/action.yml"))'
```

## 進め方

- 動作を変えるときは、テストを先に書いて失敗を確かめる。テストを通すために期待値を弱めない。
- `main` へは PR で入れ、CI の成功を確かめる。
- 状態は記憶や推測でなく、実物（コード・GitHub・AWS など）の現在値で確かめる。完了は、実行したコマンドと exit code を添えて報告する。
- 検査や hook を `--no-verify` などで迂回せず、原因を直す。
- リリース・デプロイ・AWS への書き込みと、自分が作っていないブランチや worktree の削除は、ユーザーの了承を得てから行う。
