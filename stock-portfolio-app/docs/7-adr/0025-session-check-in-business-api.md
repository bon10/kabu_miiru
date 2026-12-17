# ADR 0025: 業務 API のハンドラでもログイン済みかを確かめる

## Status

Accepted (2026-12-16)

ADR 0014 の「判定は middleware だけが行う」を、業務 API について変更する。画面についての ADR 0014 の決定は変えない。

## Context

本アプリは、ログイン済みかどうかの判定を `src/middleware.ts` の `getToken` 1 か所に閉じている（ADR 0014）。業務 API（`/api/*` のうち `auth/` と `batch/` を除くもの）は自分では何も確かめず、middleware が未ログインのリクエストを 401 で止めることに頼っていた。画面は自分でデータを読まず、すべて業務 API を通している（クライアントコンポーネントの fetch と、サーバーコンポーネントの `forwardSessionCookie` 経由の fetch）。

2026-12-15、Next.js の公式ブログ（[December 2026 Security Release](https://nextjs.org/blog/december-2026-security-release)）で、方針が次のように変わった。

- middleware（Next.js 16 では Proxy と呼ぶ）のすり抜けは、今後は脆弱性として扱わず、バグとして通常のリリースで直す。セキュリティ情報（アドバイザリ）は出ない
- middleware は認可の境界ではない。認可の判定はデータに近い場所（Server Components・Server Actions・Route Handler・データアクセス層）で行うよう勧める

このため、すり抜けの不具合が Next.js に入っても、本アプリの所有者はセキュリティ情報で知ることができない。そして業務 API は middleware だけに守られているので、すり抜けられた時点で資産データ（保有銘柄・取引・配当）がそのまま返る。

## 検討した代替案

- **案A（採用）：業務 API の各ハンドラの先頭で、middleware と同じ `getToken` を使って確かめる**
  - 判定の関数も秘密鍵も middleware と同じなので、2 つの判定の結果が食い違わない
  - API は 401 を返すだけでリダイレクトしないので、ADR 0014 が問題にした `/login` と `/` の往復は起きない
  - 画面はデータを業務 API から得ているので、API を守れば画面に出るデータも守れる
- **案B：業務 API で `getServerSession` を使って確かめる**
  - NextAuth の標準的な書き方だが、middleware（`getToken`）と別の関数になる。ADR 0014 が避けた「2 つの判定の食い違い」がまた起きうる。食い違うと、画面は表示されるのに API だけが 401 を返す状態になる。不採用
- **案C：middleware だけに頼る今の作りのままにする**
  - 利用者は所有者 1 人で URL も公開していないため、すぐの被害は考えにくい
  - ただし守りが 1 枚だけのまま、そのすり抜けの知らせも来なくなる。資産データを扱うアプリとして受け入れにくい。不採用
- **案D：`withSession(handler)` のようにハンドラを包む関数で確かめる**
  - 書き忘れにくくなるが、全ハンドラの `export` の形が変わり差分が大きい。付け忘れは下記の検査テストで見つけられるため、案A の素朴な書き方を選んだ。不採用

## Decision

**業務 API の各ハンドラは、処理の最初に `checkApiSession(request)`（`src/lib/api-session.ts`）を呼び、401 が返ったらそのまま返す。**

```ts
export async function GET(request: NextRequest) {
  const unauthorized = await checkApiSession(request)
  if (unauthorized) return unauthorized
  // …
}
```

- `checkApiSession` は middleware と同じ `getToken`・同じ `NEXTAUTH_SECRET` で判定する
- 401 の本文は middleware と同じ（`createUnauthorizedResponse`）。呼び出し側の画面は、どちらで止められたかを区別しなくてよい
- 未ログインのリクエストがハンドラまで届いたら `console.error` で記録する。middleware が正しく動いていれば起きないことなので、記録が出たら middleware のすり抜けか matcher の除外設定の誤りを疑う
- 対象外：`/api/auth/*`（ログイン処理そのもの）と `/api/batch/*`（`X-API-Key` / `CRON_SECRET` で認証する。ADR 0011・0013）
- 付け忘れは `src/lib/api-session-coverage.test.ts` が見つける。業務 API の `route.ts` をすべて読み、各ハンドラの最初の文が `checkApiSession` の呼び出しでなければ失敗する。この検査が効くよう、ハンドラは `export async function GET(...)` の形で書く（`export const GET = ...` は検査で禁じている）

middleware はこれまでどおり残す。画面をログイン画面へ送ること、`/login` の出し分け、未ログインの `/api/*` を最初に止めることは、引き続き middleware が行う。

### 理由

- データを返す場所（業務 API）で確かめれば、middleware がすり抜けられてもデータは返らない。Next.js の勧めにも沿う
- ADR 0014 の目的は「判定の食い違いで無限リダイレクトが起きる構造をなくす」ことだった。同じ `getToken` を使い、API はリダイレクトしないので、この目的は損なわない

## 決定していないこと

- **画面（サーバーコンポーネント）での確認**。画面は自分でデータを読まないため、今は置かない。ADR 0014 の「サーバーコンポーネントで `getServerSession` を呼ばない」はそのまま有効。サーバーコンポーネントが Prisma を直接読むようになったら、そのときに決める
- **ログの送り先**。ADR 0014 と同じく Vercel のランタイムログに出すだけ
- **Next.js 16 への移行後の扱い**。16 では `middleware.ts` が `proxy.ts` に置き換わり、`middleware.ts` は非推奨になる（[Next.js 16](https://nextjs.org/blog/next-16)）。移行時に、判定の置き場所を変える必要があるかを確かめる

## Consequences

- 業務 API の 23 ファイル・36 ハンドラに確認を入れた。`request` を受け取っていなかった GET には引数を足し、`_request` は `request` に改めた
- 新しい業務 API を足すときは、先頭で `checkApiSession` を呼ぶ。呼ばないとテストが落ちる
- ログイン済みのリクエストでは、`getToken`（JWT の復号）が middleware とハンドラで 2 回走る。単一ユーザー運用で負荷は問題にならない
- サーバーコンポーネントから業務 API を呼ぶときは、これまでどおり `forwardSessionCookie()` でセッション Cookie を引き継ぐ。引き継がないと、middleware とハンドラの両方で 401 になる

### プレモーテム（この決定が誤っていた場合）

- `getToken` の判定そのものに不具合があれば、middleware とハンドラの両方が同時に誤る。2 か所で確かめても、同じ関数である以上この種の誤りは防げない
- 検査テストはソースの文字列で判定している。ハンドラの書き方を変える（ラッパーで包むなど）と、付け忘れを見逃すか、正しいのに落ちる。そのときはテストと本 ADR を一緒に見直す
- Next.js が Route Handler の呼び出し方を変え、`request` から Cookie を読めなくなると、ログイン済みでも 401 になる。Next.js を上げたら、ログイン後に画面のデータが出るかを確かめる

## 見直しトリガー

- サーバーコンポーネントや Server Actions が、業務 API を通さずに DB を読み書きするようになったとき
- `next-auth` を v5（Auth.js）へ上げたとき。`auth()` で判定をまとめられる（ADR 0014 と同じトリガー）
- Next.js 16 へ移行するとき（`middleware.ts` が `proxy.ts` に置き換わる）
- 「未ログインのリクエストが業務 API のハンドラまで届きました」のログが実際に出たとき

## 関連

- [ADR 0011 ログインは Google のみ・許可メールアドレス 1 件・JWT セッションで実装する](0011-single-user-google-login.md)（未認証の `/api/*` を 401 で返す判断の元）
- [ADR 0014 ログイン済みかどうかの判定は middleware だけが行う](0014-session-check-in-middleware-only.md)（本 ADR が業務 API について変更した決定）
- [Next.js: December 2026 Security Release](https://nextjs.org/blog/december-2026-security-release)（middleware のすり抜けの扱いの変更）
