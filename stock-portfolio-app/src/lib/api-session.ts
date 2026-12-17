import { NextResponse, type NextRequest } from 'next/server'
import { getToken } from 'next-auth/jwt'
import { createErrorResponse } from '@/lib/api-response'

// 業務 API のハンドラが、自分でもログイン済みかを確かめる（ADR 0025）。
//
// 未認証アクセスは middleware が先に 401 で止める（ADR 0011）。それでもハンドラで
// 確かめ直すのは、Next.js が middleware のすり抜けを脆弱性として扱わなくなり、
// すり抜けの不具合が見つかってもセキュリティ情報として知らされなくなったため。
// middleware だけに頼ると、すり抜けられた時点で資産データがそのまま返る。
//
// 判定には middleware と同じ getToken・同じ秘密鍵を使う。別の関数
// （getServerSession など）で判定すると、2 つの判定が食い違いうる（ADR 0014）。
// API はリダイレクトせず 401 を返すだけなので、ADR 0014 が問題にした
// /login と / の往復は起きない。

/** 未ログインのときに返す 401。middleware と業務 API で同じ形にそろえる。 */
export function createUnauthorizedResponse(): NextResponse {
  return NextResponse.json(
    createErrorResponse('UNAUTHORIZED', 'ログインが必要です'),
    { status: 401 },
  )
}

/**
 * リクエストのセッションを確かめ、ログイン済みなら null、未ログインなら 401 を返す。
 * 呼び出し側は 401 が返ったらそのまま返し、null ならハンドラの処理を続ける。
 */
export async function checkApiSession(
  request: NextRequest,
): Promise<NextResponse | null> {
  const token = await getToken({
    req: request,
    secret: process.env.NEXTAUTH_SECRET,
  })
  if (token) return null

  // middleware は未ログインの /api/* を 401 で止めるため、ここに届くのは
  // middleware がすり抜けられたか、matcher の除外に誤って入ったときだけ。
  // どちらも気づけないと直せないため記録する。
  console.error(
    '未ログインのリクエストが業務 API のハンドラまで届きました。middleware がすり抜けられたか、matcher の除外設定を確認してください。',
    { pathname: request.nextUrl.pathname },
  )
  return createUnauthorizedResponse()
}
