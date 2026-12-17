# CLAUDE.md

このファイルは、このリポジトリのコードを扱う際にClaude Code (claude.ai/code)へのガイダンスを提供します。

## プロジェクト概要

Next.js 15とApp Routerで構築された包括的な株式ポートフォリオ管理アプリケーション。ユーザーは複数の証券会社にわたる株式ポートフォリオを管理し、日本株と米国株の両方でリアルタイム株価を追跡し、投資パフォーマンスを分析できます。

## コマンド

**開発モード:**
```bash
pnpm dev
```

**ビルド:**
```bash
pnpm build
```

**依存関係のインストール:**
```bash
pnpm install
```

**データベース操作:**
```bash
pnpm db:generate            # Prismaクライアントの生成
pnpm db:diff                # schema.prisma と DB の差分から SQL を作る（DB は変更しない）
pnpm db:deploy              # マイグレーションを DB に当てる
pnpm db:status              # マイグレーションの適用状況を確認
pnpm db:studio              # データベースGUIの起動
```

**スキーマ変更は Prisma Migrate で行う（ADR 0016）。`db:push` は使わない。**
`.env` の `DATABASE_URL` は本番（TiDB Cloud）を向いているため、**`pnpm db:migrate` / `db:push` / `db:reset` は打たないこと**（リセットや意図しない反映につながる）。手順は `docs/development-setup.md` を参照。

**Docker操作:**
```bash
docker-compose up -d        # MySQLコンテナをバックグラウンドで起動
docker-compose down         # 全サービスの停止
docker-compose logs mysql   # MySQLログの確認
```

**デプロイ（Vercel + TiDB Cloud / ADR 0013）:**
```bash
vercel --prod                                    # 本番デプロイ（Root Directory は stock-portfolio-app）
node scripts/migrate-to-remote-db.js --apply     # ローカル MySQL から本番 DB へデータ移送
```
手順の全体は `docs/deployment.md` を参照。cron は `vercel.json` に定義（`0 23 * * *` UTC = JST 08:00 台）。

**リンティングとフォーマット:**
```bash
pnpm lint
pnpm dlx prettier --write .
```

**テスト（Vitest）:**
```bash
pnpm test                   # 全テストを1回実行
pnpm test:watch             # 変更監視でループ実行（TDD用）
```
- 純粋ロジックは `src/lib` に抽出して単体テストする（例: `src/lib/dividend.ts` ↔ `src/lib/dividend.test.ts`）
- 設定は `vitest.config.mts`（node 環境・`@/` エイリアス）
- TDD の進め方は `.claude/skills/tdd` を参照

## アーキテクチャ

### 技術スタック
- **フロントエンド/バックエンド**: Next.js 15 (App Router) + TypeScript + React 19
- **データベース**: MySQL 8.0 + Prisma ORM
- **スタイリング**: Tailwind CSS 4.x + Radix UI + Lucide React
- **フォーム**: React Hook Form + Zod バリデーション
- **チャート**: Recharts
- **データフェッチング**: SWR
- **認証**: NextAuth.js（Google OAuth・単一ユーザー・JWT セッション、ADR 0011）
- **パッケージマネージャー**: pnpm

### 主要ディレクトリ構造
- `src/app/` - Next.js App Routerページと APIルート
- `src/components/` - 再利用可能なReactコンポーネント
  - `ui/` - 基本UIコンポーネント（Button, Card, Table など）
  - `layout/` - レイアウトコンポーネント（Header など）
  - `portfolio/`, `transactions/` - 機能専用コンポーネント
- `src/lib/` - ユーティリティ関数と共通ロジック
- `src/types/` - TypeScript型定義
- `prisma/` - データベーススキーマ
- `docker/` - Docker設定ファイル

### データベーススキーマ
- **Stock**: 株式マスターデータ（TSVファイルの20フィールドに完全対応）
  - 基本情報、保有情報、投資情報、配当情報、価格更新情報
- **Transaction**: 売買・配当取引履歴
- **PriceHistory**: 価格履歴（市場セッション対応、場中の値を含む）
- **DailyPrice**: 日次終値（ポートフォリオ推移の原資料、`(stockId, priceDate)` ユニーク、ADR 0009）。過去の日のぶんも現在の株数の基準で持つ（ADR 0024）
- **StockSplit**: 株式分割・併合（`(stockId, splitDate)` ユニーク、ADR 0024）。Transaction とともに保有株数・平均取得単価の Source of Truth。取引は約定時点の株数・単価のまま残し、再生の途中で分割日に保有株数を換算する
- **ExchangeRate**: USD/JPY の日次レート（`rateDate` ユニーク、ADR 0005 / 0008）
- **DividendHistory**: 受取配当。証券会社の配当明細 1 行を写す（数量・配当合計・税額合計・受取金額。集計は手取り基準、ADR 0015）
- **StockFundamental**: 通期決算の値。銘柄 × 決算期で 1 行（`(stockId, fiscalPeriodEnd)` ユニーク、ADR 0023）。指標は保存せず、基準期（期末日が最大の行）から計算する（ADR 0020 / 0021）
- **FundamentalSnapshot**: 購入時の指標。買いの取引ごとに 1 行で、あとから変えない（ADR 0021）。**判定には使わない**（画面で今の値と並べて見せるだけ。ADR 0023）
- **PortfolioSummary**: ポートフォリオサマリー（キャッシュ用）

## API機能

### 実装済みAPIエンドポイント

#### 株式管理 (`/api/stocks`)
- `GET /api/stocks` - 全株式の取得（フィルタリング・ソート対応）
- `POST /api/stocks` - 新規株式の追加
- `GET /api/stocks/[id]` - 特定株式の詳細取得
- `PUT /api/stocks/[id]` - 株式情報の更新
- `DELETE /api/stocks/[id]` - 株式の削除
- `GET /api/stocks/[id]/splits` - 登録済みの株式分割・併合の一覧（ADR 0024）
- `POST /api/stocks/[id]/splits` - 株式分割・併合の登録。保有株数・平均取得単価を再計算し、分割日より前の日次終値を Yahoo から取り直して置き換える（取り直せないとき、または取り直した値に分割の比率ほどの 1 日の跳びがあるときは登録しない）
- `DELETE /api/stocks/[id]/splits/[splitId]` - 株式分割・併合の削除（取引履歴の編集・削除と同じ設定で許可）
- `GET /api/stocks/[id]/splits/candidates` - Yahoo が返す未登録の分割の候補（登録はしない）

#### 価格管理 (`/api/prices`)
- `POST /api/prices/update` - 株価の更新（一括・個別対応）
- `GET /api/prices/history/[stockId]` - 特定株式の価格履歴

#### ポートフォリオ分析 (`/api/portfolio`)
- `GET /api/portfolio/composition` - ポートフォリオ構成分析（株式・企業・市場別）
- `GET /api/portfolio/performance` - パフォーマンス指標
- `GET /api/portfolio/timeline?range=1y` - 資産推移（評価額・投資元本・評価損益・累計配当。日次終値から読み取り時に再構成、ADR 0009）
  - `range`: `thisMonth` / `lastMonth` / `1y` / `3y` / `5y` / `all`（既定 `1y`）。**先月だけ終点が今日ではなく前月末**

#### バッチ (`/api/batch`)
- `POST /api/batch/price-update` - 現在価格の一括更新（`X-API-Key`）
- `POST /api/batch/daily-close` - 日次終値と日次 USD/JPY の取り込み（`X-API-Key`。`{"range":"1mo"}`。既存は上書きせず再実行可）
- `GET /api/batch/daily-close` - 同上の定期実行版（`Authorization: Bearer $CRON_SECRET`。Vercel Cron が 1 日 1 回呼ぶ。`range` はクエリ。ADR 0013）
- `POST /api/batch/initial-balance` - 初期残高 Transaction の生成（`X-API-Key`。ADR 0008。既定は dry-run、`{"apply":true}` で実行）
- `POST /api/batch/fundamental-check-start` - 基準チェックの開始（`X-API-Key`。ADR 0021。初回の apply の日をチェック開始日として保存し、保有銘柄に購入時の指標を作る。既定は dry-run、`{"apply":true}` で実行）

#### 基準チェック (`/api/fundamental-checks`)
- `GET /api/fundamental-checks` - 保有銘柄の売りの判定（`stockId` で 1 銘柄）。DB を読むだけで Yahoo には問い合わせない
  - **銘柄の判定は各行の `sell` ひとつ（ADR 0023）。** 前の通期決算と比べ、ROE・自己資本比率・有利子負債倍率だけを使う（FCF利回り・Altman Z・200日線は株価でも動くため使わない）
  - `values` は項目ごとの数字と「今、基準を満たすか」。**判定ではない。** 購入時の値もここに並ぶが判定には使わない
  - 画面・MCP で使う文言は [基準チェックの画面要件](docs/1-requirements/fundamental-check.md)

#### 取引管理 (`/api/transactions`)
- `GET /api/transactions` - 取引履歴（ページング・フィルタ対応）
- `POST /api/transactions` - 新規取引の追加
- `GET /api/transactions/summary` - 取引統計サマリー

#### サマリー (`/api/summary`)
- `GET /api/summary` - 全体サマリー
- `GET /api/summary/by-company` - 企業別サマリー

#### データインポート (`/api/import`)
- `POST /api/import/tsv` - TSVファイルのインポート

## 実装済み主要機能

### 株価データ処理
- **日本株**: 数字コード（例："7203"）は自動的に".T"サフィックス付加
- **米国株**: 標準ティッカーシンボル使用
- **価格取得元**: Yahoo Finance 非公式API（`query1.finance.yahoo.com/v8/finance/chart`）を直接呼び出し。取得失敗時のみモックデータ（乱数）にフォールバック
- **価格更新**: ステータス追跡（SUCCESS/ERROR/PENDING）
- **市場セッション**: 前場・後場・時間外取引の識別

### データモデルと計算
- **ポートフォリオ集計**: 総投資額・損益・配当の自動計算
- **取引追跡**: 証券会社情報付きの完全な取引履歴
- **未実現損益**: 保有株ごとの自動計算
- **履歴分析**: 価格・配当・取引の時系列分析

### ユーザーインターフェース
- **ダッシュボード**: 総合サマリーとグラフ表示
- **株式管理**: 株式の追加・編集・削除
- **ポートフォリオ分析**: 構成比率とパフォーマンスの視覚化
- **取引記録**: 取引履歴の表示・追加
- **データインポート**: TSVファイルからの一括データ取り込み

## 開発・設計指針

### コーディング規約
- **TypeScript**: 厳密な型定義の使用
- **Zod**: APIリクエスト・レスポンスのバリデーション
- **Prisma**: データベースアクセスは必ずPrismaクライアント経由
- **SWR**: データフェッチングとキャッシュ管理
- **コンポーネント**: 機能ごとに分離された再利用可能なコンポーネント

### 株価取得システム
- **現在の実装**: Yahoo Finance 非公式API（v8 chart エンドポイント）から実際の株価を取得（`src/lib/stock-price.ts`）
- **フォールバック**: API呼び出しが失敗した場合のみ、乱数ベースのモック価格を返す（開発用）。この際 `priceSource` は `yahoo` のまま `SUCCESS` として保存されるため、実データと区別できない点に注意
- **更新対象**: 保有株数 > 0 の銘柄。銘柄ごとに直列処理（並列化なし）
- **将来の拡張**: Alpha Vantage、Polygon など正式API・複数ソース対応の余地あり
- **レート制限**: API呼び出し制限の考慮

### 日付の扱い（ADR 0012）
**日付を触る前に `docs/2-domain/time-and-dates.md` を読むこと。** 要点だけ再掲する。

- **`new Date(y, m, d)` を書かない**。サーバーのローカル時刻に依存するうえ、JST 0 時を `@db.Date` に保存すると Prisma が UTC 側の日付を切り出すため 1 日戻る。代わりに `src/lib/date-key.ts` の `dateKeyOf(y, m, d)` を使う
- 暦日（`DailyPrice.priceDate` など）は**暦日キー**で扱う。生成・比較・書式化は `date-key.ts` に集約：`toDateKey` / `formatDateKey` / `dateKeyOf` / `dateKeyParts` / `addDays` / `jstMinutesOfDay`
- 「今日」「今月」「今年」の境目、東証の立会時間の判定も JST で行う
- 日付を扱うテストは `dateKeyOf` か Z 付き ISO 文字列で組み立てる（ローカル暦日で書くと実行環境の TZ に依存する）

### データベース設計
- **MySQL 8.0**: ローカル開発用の docker-compose 定義（現在は使っておらず、`DATABASE_URL` は本番 TiDB を向いている。ADR 0016）
- **TiDB Cloud Starter**: 本番。MySQL 互換のため Prisma スキーマは共通（ADR 0013）
- **Prisma ORM**: スキーマファーストな設計
- **インデックス**: パフォーマンスを考慮したインデックス設計
- **リレーション**: 適切な外部キー制約とカスケード削除

### 認証・セキュリティ
- **NextAuth.js**: Google OAuth のみ。`ALLOWED_LOGIN_EMAIL` に一致するメールアドレスだけ許可する単一ユーザー運用（ADR 0011）
- **保護範囲**: `src/middleware.ts` が全画面と業務 API を保護。画面はログイン画面へリダイレクト、`/api/*` は 401 JSON。`/api/auth/*` と `/api/batch/*`（`X-API-Key` / `CRON_SECRET` 認証）は対象外
- **セッション判定は middleware だけ（ADR 0014）**: ログイン済みかどうかの判定は `src/middleware.ts` の `getToken` が一手に担う。**サーバーコンポーネントで `getServerSession` を呼ばないこと。** 2 系統の判定が食い違うと `/` と `/login` が互いにリダイレクトし合い、画面もログも出ないまま無限リダイレクトになる（2026-08-26 に本番で発生）。`/login` も middleware を通り、未ログインなら通し、ログイン済みなら `/` へ戻す。表示用途に限りクライアント側の `useSession` は使ってよい
- **業務 API のハンドラでもセッションを確かめる（ADR 0025）**: `/api/*`（`auth/` と `batch/` を除く）の各ハンドラは、最初の文で `checkApiSession(request)`（`src/lib/api-session.ts`）を呼び、401 が返ったらそのまま返す。middleware と同じ `getToken` で判定するため、ADR 0014 の食い違いは起きない。**新しい API を足すときも必ず入れること**（付け忘れは `src/lib/api-session-coverage.test.ts` が落ちて知らせる）。ハンドラは `export async function GET(...)` の形で書く
- **バッチの認証**: 手動実行（POST）は `X-API-Key`、Vercel Cron からの定期実行（GET）は `Authorization: Bearer $CRON_SECRET`。**`CRON_SECRET` が未設定なら GET は常に 401**（設定漏れで誰でも叩ける状態にしないため。ADR 0013）
- **サーバー側の自己 API 呼び出し**: `forwardSessionCookie()`（`src/lib/server-fetch.ts`）でセッション Cookie を引き継ぐこと。付けないとログイン済みでも 401 になる
- **環境変数**: 機密情報の適切な管理
- **バリデーション**: フロントエンド・バックエンド両方での入力検証