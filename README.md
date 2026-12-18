# したらば掲示板 サイトプラグイン（Siki）

Siki で [したらば掲示板](https://jbbs.shitaraba.net/) の板とスレッド、過去ログ倉庫を閲覧し、レスとスレッドを書き込むためのサイトプラグインです。

> **注意**: サイトプラグインは Siki 本体と同じ権限で動作します。このプラグインが通信する先は jbbs.shitaraba.net だけです。ファイル操作や子プロセスの起動はしません。

## 導入

Siki の「設定 › プラグイン › サイトプラグイン」の「登録一覧」から「したらば掲示板」を導入します。

以前の Siki に内蔵されていたしたらば掲示板の対応は、このプラグインに置き換わりました。内蔵の対応で保存したログは、そのまま開けます（板とスレッドのキー、レスの番号は内蔵と同じです）。

## 書き込むもの

書き込みは、利用者が Siki で書き込みの操作をしたときだけ行います。送る先と項目は次のとおりで、以前の内蔵の対応と同じです。

| 操作 | 送る先 | 送る項目 |
| --- | --- | --- |
| レス | `POST https://jbbs.shitaraba.net/bbs/write.cgi/<カテゴリ>/<番号>/<スレッド>/` | カテゴリ（`DIR`）、板の番号（`BBS`）、スレッド（`KEY`）、名前（`NAME`）、メール（`MAIL`）、本文（`MESSAGE`） |
| スレッドの作成 | `POST https://jbbs.shitaraba.net/bbs/write.cgi/<カテゴリ>/<番号>/` | カテゴリ（`DIR`）、板の番号（`BBS`）、題名（`SUBJECT`）、名前（`NAME`）、メール（`MAIL`）、本文（`MESSAGE`） |

- ASCII 以外の文字は、すべて数値文字参照（`&#…;`）にして EUC-JP のフォームで送ります。本文の `〜` と `～` は `&#12316;` にします。どちらも内蔵の対応と同じです。
- 「書きこみが終りました。」のページが返ったときに、書き込めたものとします。サイトがエラーの文（`ERROR!!` の後の文）を返したときは、その文を Siki のエラーとして表示します。それ以外の応答は「書き込めたか確かめられませんでした」として、応答の URL とページの題名をプラグインのログに残します。
- スレッドを作ったとき、サイトは新しいスレッドの URL を返しません。Siki がスレッドの一覧から題名で探して開きます。

## 対応する URL

| URL | 開くもの |
| --- | --- |
| `https://jbbs.shitaraba.net/<カテゴリ>/<番号>/` | 板のスレッドの一覧 |
| `https://jbbs.shitaraba.net/bbs/read.cgi/<カテゴリ>/<番号>/<スレッド>/` | スレッド |
| `https://jbbs.shitaraba.net/bbs/read.cgi/<カテゴリ>/<番号>/<スレッド>/<番号>` | スレッドの指定したレス（`<番号>-`、`<番号>-<番号>` も先頭のレス） |

`read_archive.cgi` と `bbs/subject.cgi` の URL、以前のドメイン `jbbs.shitaraba.com` と `jbbs.livedoor.jp` の URL も同じように開きます。板のキーは内蔵の対応と同じ `<カテゴリ>.<番号>`（`internet.20196` など）です。

## 動作

- 一覧は `subject.txt` を読みます。サイトは最初のスレッドを末尾にもう一度載せるので、一度だけ出します。
- 板名、名無しの名前、スレッドの上限は `bbs/api/setting.cgi` から読みます（上限がなければ 1001）。
- スレッドは `bbs/rawmode.cgi` を読みます。更新では、保存済みのレスの次の番号から（`<番号>-`）だけを読みます。新しいレスがなければ何も変えません。
- 削除されたレスは番号を空けたまま「削除」として表示します。
- 名前に付く slip（`名前 (ﾜｯﾁｮｲ xxxx-yyyy)`）は、Siki がニックネームと slip に分けます。slip で数えたり NG にしたりでき、本文中の slip はポップアップになります。
- 過去ログになったスレッド（サイトが `ERROR: STORAGE IN` を返すもの）は、`read_archive.cgi` のページから読みます。今の形のページと、古いスレッドの形のページの両方を読みます。
- 過去ログ倉庫は `bbs/storage.cgi` を 100 件ずつのページで出します。最初は 1 ページ目を表示し、ログの件数からすべてのページを選べるようにします（内蔵の対応と同じ）。

## 開発

Node.js 20 以降が必要です。

| コマンド | 内容 |
| --- | --- |
| `npm test` | `test/` の試験を実行します。サイトと同じ形の応答を試験の中で作り、ネットワークには接続しません。 |
| `npm run typecheck` | TypeScript の型を検査します。 |
| `npm run build` | `dist/index.js` を作ります。 |
| `npm run validate` | ビルドしたうえで、package.json と `dist/index.js` を Siki と同じ規則で検査します。 |
| `npm run pack` | 配布用の `release/shitaraba-<version>.siki-site.zip` を作り、SHA-256 を表示します。 |

`v1.0.0` のようなタグを push すると、GitHub Actions（`release.yml`）が zip を作って Release に添付します。新しい版は、登録一覧（[sikiapp/siki-site-plugins](https://github.com/sikiapp/siki-site-plugins)）の `index.json` の `versions` に追加します。書き込みの宣言（`siki.post`）を変えたときは、登録一覧の `post` も合わせます。

SDK は npm の [`@romtenma/siki-site-plugin-sdk`](https://www.npmjs.com/package/@romtenma/siki-site-plugin-sdk) を使います。プラグインが SDK から使うのは型だけで、`dist/index.js` には `src/index.ts` のコードだけが入ります。過去ログ倉庫（`getArchive`）と `siki.thread.slip` を扱える版の SDK が要ります。

## ライセンス

MIT
