import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { createSuccessResponse, createErrorResponse, handleApiError } from '@/lib/api-response'
import { checkApiSession } from '@/lib/api-session'
import { getMarketFromCode } from '@/lib/utils'
import { getCurrentUsdJpyRate } from '@/lib/exchange-rate'
import { toJpy } from '@/lib/currency'
import { toNullableNumber } from '@/lib/dividend'
import { dividendYieldOf, expectedAnnualDividendOf } from '@/lib/expected-dividend'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const unauthorized = await checkApiSession(request)
  if (unauthorized) return unauthorized

  try {
    const { id: idStr } = await params
    const id = parseInt(idStr)

    if (isNaN(id)) {
      return Response.json(
        createErrorResponse('BAD_REQUEST', '無効なIDです'),
        { status: 400 }
      )
    }

    const [stock, brokers, usdJpyRate] = await Promise.all([
      prisma.stock.findUnique({
        where: { id },
        include: {
          transactions: {
            orderBy: { transactionDate: 'desc' }
          },
          dividendHistory: {
            orderBy: { paymentDate: 'desc' }
          },
          priceHistory: {
            orderBy: { recordedAt: 'desc' },
            take: 30
          }
        }
      }),
      prisma.broker.findMany({
        select: { id: true, name: true },
        orderBy: { name: 'asc' }
      }),
      getCurrentUsdJpyRate(),
    ])

    if (!stock) {
      return Response.json(
        createErrorResponse('NOT_FOUND', '銘柄が見つかりません'),
        { status: 404 }
      )
    }

    // 投資額・評価損益は円ベース（米国株は当日レートで円換算）。
    // 単価・取引履歴・価格履歴・配当はドル建てのまま返し、表示側で $ 表記する。
    return Response.json(createSuccessResponse({
      ...stock,
      sharesHeld: Number(stock.sharesHeld),
      avgAcquisitionPrice: Number(stock.avgAcquisitionPrice),
      investmentAmount: toJpy(Number(stock.investmentAmount), stock.market, usdJpyRate),
      currentPrice: Number(stock.currentPrice),
      profitLoss: toJpy(Number(stock.profitLoss), stock.market, usdJpyRate),
      profitLossRate: Number(stock.profitLossRate),
      usdJpyRate,
      dividendPerShare: Number(stock.dividendPerShare),
      dividendYield: dividendYieldOf(Number(stock.dividendPerShare), Number(stock.currentPrice)),
      dividendAmount: expectedAnnualDividendOf(Number(stock.dividendPerShare), Number(stock.sharesHeld)),
      realizedProfitLoss: stock.realizedProfitLoss ? Number(stock.realizedProfitLoss) : null,
      targetPrice: stock.targetPrice ? Number(stock.targetPrice) : null,
      transactions: stock.transactions.map(t => ({
        ...t,
        shares: Number(t.shares),
        pricePerShare: Number(t.pricePerShare),
        totalAmount: Number(t.totalAmount),
        fee: Number(t.fee)
      })),
      dividendHistory: stock.dividendHistory.map(d => ({
        ...d,
        // 明細の 4 項目（数量 / 配当合計 / 税額合計 / 受取金額）をそのまま返す（ADR 0015）。
        // 追加前のレコードは shares / taxAmount / netAmount が null で返る。
        dividendAmount: Number(d.dividendAmount),
        shares: toNullableNumber(d.shares),
        taxAmount: toNullableNumber(d.taxAmount),
        netAmount: toNullableNumber(d.netAmount)
      })),
      priceHistory: stock.priceHistory.map(p => ({
        ...p,
        price: Number(p.price)
      })),
      brokers
    }))
  } catch (error) {
    return handleApiError(error)
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const unauthorized = await checkApiSession(request)
  if (unauthorized) return unauthorized

  try {
    const { id: idStr } = await params
    const id = parseInt(idStr)
    const body = await request.json()

    if (isNaN(id)) {
      return Response.json(
        createErrorResponse('BAD_REQUEST', '無効なIDです'),
        { status: 400 }
      )
    }

    // 銘柄の存在確認
    const existingStock = await prisma.stock.findUnique({
      where: { id }
    })

    if (!existingStock) {
      return Response.json(
        createErrorResponse('NOT_FOUND', '銘柄が見つかりません'),
        { status: 404 }
      )
    }

    // 市場の自動判定（コードが変更された場合）
    const market = body.code && body.code !== existingStock.code
      ? getMarketFromCode(body.code)
      : body.market || existingStock.market

    // 保有株数・平均取得単価・投資額・購入日は Transaction を Source of Truth
    // とするため (ADR 0003)、PUT 経由での書き換えを無視する。
    const stock = await prisma.stock.update({
      where: { id },
      data: {
        no: body.no !== undefined ? body.no : existingStock.no,
        stockName: body.stockName || existingStock.stockName,
        holdingCompany: body.holdingCompany || existingStock.holdingCompany,
        market,
        code: body.code || existingStock.code,
        dividendPerShare: body.dividendPerShare !== undefined ? body.dividendPerShare : existingStock.dividendPerShare,
        targetPrice: body.targetPrice !== undefined ? body.targetPrice : existingStock.targetPrice,
        marketSector: body.marketSector !== undefined ? body.marketSector : existingStock.marketSector,
        purpose: body.purpose !== undefined ? body.purpose : existingStock.purpose
      }
    })

    return Response.json(createSuccessResponse({
      ...stock,
      sharesHeld: Number(stock.sharesHeld),
      avgAcquisitionPrice: Number(stock.avgAcquisitionPrice),
      investmentAmount: Number(stock.investmentAmount),
      currentPrice: Number(stock.currentPrice),
      profitLoss: Number(stock.profitLoss),
      profitLossRate: Number(stock.profitLossRate),
      dividendPerShare: Number(stock.dividendPerShare),
      dividendYield: dividendYieldOf(Number(stock.dividendPerShare), Number(stock.currentPrice)),
      dividendAmount: expectedAnnualDividendOf(Number(stock.dividendPerShare), Number(stock.sharesHeld)),
      realizedProfitLoss: stock.realizedProfitLoss ? Number(stock.realizedProfitLoss) : null,
      targetPrice: stock.targetPrice ? Number(stock.targetPrice) : null
    }))
  } catch (error) {
    return handleApiError(error)
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const unauthorized = await checkApiSession(request)
  if (unauthorized) return unauthorized

  try {
    const { id: idStr } = await params
    const id = parseInt(idStr)

    if (isNaN(id)) {
      return Response.json(
        createErrorResponse('BAD_REQUEST', '無効なIDです'),
        { status: 400 }
      )
    }

    // 銘柄の存在確認
    const existingStock = await prisma.stock.findUnique({
      where: { id }
    })

    if (!existingStock) {
      return Response.json(
        createErrorResponse('NOT_FOUND', '銘柄が見つかりません'),
        { status: 404 }
      )
    }

    await prisma.stock.delete({
      where: { id }
    })

    return new Response(null, { status: 204 })
  } catch (error) {
    return handleApiError(error)
  }
}