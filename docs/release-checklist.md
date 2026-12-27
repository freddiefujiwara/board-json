# board-json 配布・公開チェックリスト

公開そのものは藤原さんの確認後。この文書は準備と検証だけを扱う。
package構成（package.json等）は別作業のため、ここでは触れない。

## 公開前

- [ ] `node scripts/verify-distribution.mjs` が OK（警告は内容を確認）
- [ ] `node --test test/verify-distribution.test.mjs` が合格
      （現行CIはテストファイルを列挙しているため、このテストはまだCI未配線。
      配線する場合はworkflow変更として別PRで扱う）
- [ ] core CI・Pages build CI が緑（deployはPRではskippedが正常）
- [ ] READMEの仕様と `src/index.mjs` のexportが一致
- [ ] 秘密値・マジックリンク・実データが公開物に入っていない
      （例・デモは架空データのみ）
- [ ] LICENSEの有無と内容を決める
- [ ] バージョン番号と変更内容（CHANGELOG等）を決める

## npm公開（承認後のみ）

- [ ] `npm pack --dry-run` で同梱ファイルを確認（不要ファイル・秘密値なし）
- [ ] Trusted Publishing（GitHub Actions）で公開し、トークンを置かない
- [ ] 公開後 `npm view` と一時ディレクトリへのinstall＋importで実物確認

## GitHub Pages

- [ ] mainマージ後、Pages workflowのbuild/deploy成功を確認
- [ ] https://freddiefujiwara.com/board-json/ で版（SHA）表示を確認
- [ ] `versions/<full-sha>/index.mjs` とmanifestが取得でき、CORS/CSPを確認
- [ ] 旧SHA固定URLが再デプロイ後も取得できるか確認

## 問題が出たら

- npmは公開直後ならdeprecate／修正版で対応（unpublishに頼らない）
- Pagesは直前の正常なmainへ戻すPRを作り、再デプロイ後に実URLで確認
