import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { encode } from 'next-auth/jwt'
import { checkApiSession } from './api-session'

// 業務 API のセッション確認（ADR 0025）のテスト。
// middleware と同じ getToken で判定するため、本物の JWT を作ってクッキーに載せる。

const SECRET = 'test-secret-for-api-session'
// NEXTAUTH_URL も VERCEL も無いとき、next-auth v4 は https 用ではない名前のクッキーを読む。
const COOKIE_NAME = 'next-auth.session-token'

const ORIGINAL_ENV = {
  NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET,
  NEXTAUTH_URL: process.env.NEXTAUTH_URL,
  VERCEL: process.env.VERCEL,
}

beforeAll(() => {
  process.env.NEXTAUTH_SECRET = SECRET
  delete process.env.NEXTAUTH_URL
  delete process.env.VERCEL
})

afterAll(() => {
  for (const [key, value] of Object.entries(ORIGINAL_ENV)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

function requestWith(headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost/api/stocks', { headers })
}

describe('checkApiSession', () => {
  it('復号できるセッションクッキーがあれば null を返し、ハンドラの処理を続けさせる', async () => {
    const token = await encode({ token: { email: 'owner@example.com' }, secret: SECRET })

    const result = await checkApiSession(requestWith({ cookie: `${COOKIE_NAME}=${token}` }))

    expect(result).toBeNull()
  })

  it('セッションクッキーが無ければ、middleware と同じ 401 JSON を返す', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const result = await checkApiSession(requestWith())

    expect(result?.status).toBe(401)
    await expect(result?.json()).resolves.toMatchObject({
      error: { code: 'UNAUTHORIZED', message: 'ログインが必要です' },
    })
  })

  it('別の秘密鍵で作られたクッキーは復号できないため 401 を返す', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const token = await encode({ token: { email: 'owner@example.com' }, secret: 'other-secret' })

    const result = await checkApiSession(requestWith({ cookie: `${COOKIE_NAME}=${token}` }))

    expect(result?.status).toBe(401)
  })

  it('壊れた Bearer ヘッダーでも例外を投げずに 401 を返す', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const result = await checkApiSession(requestWith({ authorization: 'Bearer %E0%A4%A' }))

    expect(result?.status).toBe(401)
  })

  it('ハンドラまで未ログインのリクエストが届いたことをログに残す', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})

    await checkApiSession(requestWith())

    expect(errorLog).toHaveBeenCalledWith(
      expect.stringContaining('middleware'),
      expect.objectContaining({ pathname: '/api/stocks' }),
    )
  })
})
