# board-json 配布・公開チェックリスト（03A2）

公開そのものは藤原さんの承認後。この文書と workflow は準備と検証だけを扱い、
このファイル自体は npm tarball に含まれない（`package.json` の `files` 対象外）。

## CI で自動検証されるもの（package-ci.yml）

- `test/verify-distribution.test.mjs` / `test/verify-pack.test.mjs`
- `node scripts/verify-distribution.mjs`
  （README / LICENSE / package.json の形、必須 export、秘密値らしき文字列）
- `node scripts/verify-pack.mjs --consumer`
  （`npm pack` の同梱ファイル allowlist、実 tarball を別 consumer に
  offline install して v1 / v2 / animation の import smoke）

## 公開前（手動確認）

- [ ] core CI・package CI・Pages build CI が緑（deploy は PR では skipped が正常）
- [ ] README の仕様と `src/index.mjs` の export が一致
- [ ] 秘密値・マジックリンク・実データが公開物に入っていない（例・デモは架空データのみ）
- [ ] バージョン番号と変更内容を決める（初回は承認済みの `board-json@1.0.0` / MIT）

## npm Trusted Publishing の準備（公開承認後、藤原さん本人の作業）

前提（2026-12-27 時点、npm 公式 docs で確認）:

- Trusted Publishing は npm CLI 11.5.1 以上・Node 22.14 以上・GitHub-hosted runner が必要。
  このリポジトリは Node 24 を使う。
- 新規に作る trusted publisher 設定は、既定で `npm stage publish` のみ許可され、
  直接 `npm publish` するかどうかは別途選ぶ。ここでは stage-only を前提にする
  （CI はステージまで、公開は本人が 2FA で承認）。
- trusted publisher 設定は、作成から 2 日以内に初回の publish（stage）を成功させないと
  失効する。設定は公開直前に行う。
- `board-json` はまだ npm registry に存在しない（2026-12-27 に `npm view` で 404 を確認）。
  パッケージ設定画面から trusted publisher を登録するには、通常パッケージが
  registry に存在している必要がある。初回公開の進め方（初回だけ手動 publish してから
  trusted publisher を登録するか、stage publish で初回を作れるか）は、公開承認の時点で
  npm の最新仕様を確認して決める。ここでは決め打ちしない。

設定値（パッケージが存在するようになったら、npmjs.com の package Settings →
Trusted Publisher → GitHub Actions）:

- Organization or user: `freddiefujiwara`
- Repository: `board-json`
- Workflow filename: `publish.yml`（ファイル名のみ、拡張子必須）
- Environment name: `npm-publish`（workflow 側の `environment:` と一致させる）
- Allowed actions: `npm stage publish` のみ（直接 publish は許可しない）

あわせて GitHub 側で environment `npm-publish` に required reviewer（藤原さん）を
付けると、workflow 実行自体にも承認が要る二重の関門になる。

## 公開手順（承認後のみ）

1. package 構成（#17）と本 03A2 を main へマージし、main の CI が緑なのを確認する。
2. 上記 trusted publisher を登録する（2 日以内の初回 stage とセットで）。
3. GitHub Actions から `publish.yml` を手動実行（workflow_dispatch）し、
   version 入力に package.json と同じ版を入れる。main 以外からは実行できない。
   workflow はテスト・配布検証・pack 検証を通してから
   `npm stage publish --access public` する。npm トークンは置かない
   （OIDC、provenance は自動）。
4. npmjs.com で staged version を内容確認し、2FA で承認して初めて公開される。
   問題があれば承認せず reject する。
5. 公開後 `npm view board-json` と、一時ディレクトリへの install＋import で実物確認する。
6. 動作確認できたら、package Settings → Publishing access を
   「Require two-factor authentication and disallow tokens」に寄せることを検討する。

## GitHub Pages

- [ ] main マージ後、Pages workflow の build/deploy 成功を確認
- [ ] https://freddiefujiwara.com/board-json/ で版（SHA）表示を確認
- [ ] `versions/<full-sha>/index.mjs` と manifest が取得でき、CORS/CSP を確認
- [ ] 旧 SHA 固定 URL が再デプロイ後も取得できるか確認

## 問題が出たら

- npm は公開直後なら deprecate／修正版で対応（unpublish に頼らない）
- Pages は直前の正常な main へ戻す PR を作り、再デプロイ後に実 URL で確認
