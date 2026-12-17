import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

// 業務 API のハンドラが、どれも checkApiSession でセッションを確かめているかの検査（ADR 0025）。
//
// 新しい API を足したときに確認を入れ忘れても、middleware が守っているあいだは
// 動作に差が出ず気づけない。そのため、ソースを読んで付け忘れを見つける。
//
// 対象外：
// - auth/  : ログイン処理そのもの（NextAuth のハンドラ）
// - batch/ : X-API-Key / CRON_SECRET で認証し、ブラウザのセッションを持たない cron から呼ばれる

const API_DIR = fileURLToPath(new URL('../app/api', import.meta.url))
const EXCLUDED_DIRS = ['auth/', 'batch/']
const HTTP_METHODS = 'GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS'

const routeFiles = readdirSync(API_DIR, { recursive: true })
  .map(String)
  .filter((path) => path.endsWith('route.ts'))
  .filter((path) => !EXCLUDED_DIRS.some((dir) => path.startsWith(dir)))

describe('業務 API のセッション確認', () => {
  it('対象の route.ts が見つかる（検査が空振りしていない）', () => {
    expect(routeFiles.length).toBeGreaterThan(0)
  })

  it.each(routeFiles)('%s の全ハンドラが先頭で checkApiSession を呼ぶ', (path) => {
    const source = readFileSync(join(API_DIR, path), 'utf8')

    // `export const GET = ...` や re-export の形だと下の検査をすり抜けるため、書き方を 1 つに限る
    expect(source).not.toMatch(new RegExp(`export const (${HTTP_METHODS})\\b`))
    expect(source).not.toMatch(new RegExp(`export \\{[^}]*\\bas (${HTTP_METHODS})\\b`))

    const handlers = source
      .split(new RegExp(`(?=^export async function (?:${HTTP_METHODS})\\()`, 'm'))
      .filter((chunk) => new RegExp(`^export async function (${HTTP_METHODS})\\(`).test(chunk))
    expect(handlers.length).toBeGreaterThan(0)

    for (const handler of handlers) {
      const method = handler.match(/^export async function (\w+)/)![1]
      // シグネチャ直後の文がセッション確認であること（処理の途中で呼ぶと、その前の処理が未ログインでも走る）
      const body = handler.slice(handler.indexOf(') {') + 3).trimStart()
      expect(body, `${path} の ${method}`).toMatch(
        /^const unauthorized = await checkApiSession\(request\)\s+if \(unauthorized\) return unauthorized/,
      )
    }
  })
})
