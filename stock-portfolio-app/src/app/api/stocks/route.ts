import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { createSuccessResponse, createErrorResponse, handleApiError } from '@/lib/api-response'
import { checkApiSession } from '@/lib/api-session'
import { getMarketFromCode } from '@/lib/utils'
import { getCurrentUsdJpyRate } from '@/lib/exchange-rate'
import { toJpy } from '@/lib/currency'
import { dividendYieldOf, expectedAnnualDividendOf } from '@/lib/expected-dividend'
import { Prisma } from '@prisma/client'

export async function GET(request: NextRequest) {
  const unauthorized = await checkApiSession(request)
  if (unauthorized) return unauthorized

  try {
    const searchParams = request.nextUrl.searchParams
    const includeZero = searchParams.get('includeZero') === 'true'
    const market = searchParams.get('market')
    const holdingCompany = searchParams.get('holdingCompany')
    const sortBy = searchParams.get('sortBy') || 'stockName'
    const sortOrder = searchParams.get('sortOrder') || 'asc'

    // フィルター条件を構築
    const where: Prisma.StockWhereInput = {}

    if (!includeZero) {
      where.sharesHeld = { gt: 0 }
    }

    if (market) {
      where.market = market
    }

    if (holdingCompany) {
      where.holdingCompany = holdingCompany
    }

    // ソート条件を構築
    const orderBy: Prisma.StockOrderByWithRelationInput = { [sortBy]: sortOrder }

    const stocks = await prisma.stock.findMany({
      where,
      orderBy,
      include: {
        transactions: {
          orderBy: { transactionDate: 'desc' },
          take: 5
        }
      }
    })

    // フィルターオプションを取得（証券会社はマスタから）
    const [markets, brokers, usdJpyRate] = await Promise.all([
      prisma.stock.findMany({
        select: { market: true },
        distinct: ['market']
      }),
      prisma.broker.findMany({
        select: { name: true },
        orderBy: { name: 'asc' }
      }),
      getCurrentUsdJpyRate(),
    ])

    // 金額（投資額・損益）は円ベース。米国株は当日レートで円換算する。
    // 単価（平均取得・現在価格）はドル建てのまま返す。
    return Response.json(createSuccessResponse({
      stocks: stocks.map(stock => ({
        ...stock,
        sharesHeld: Number(stock.sharesHeld),
        avgAcquisitionPrice: Number(stock.avgAcquisitionPrice),
        investmentAmount: toJpy(Number(stock.investmentAmount), stock.market, usdJpyRate),
        currentPrice: Number(stock.currentPrice),
        profitLoss: toJpy(Number(stock.profitLoss), stock.market, usdJpyRate),
        profitLossRate: Number(stock.profitLossRate),
        dividendPerShare: Number(stock.dividendPerShare),
        dividendYield: dividendYieldOf(Number(stock.dividendPerShare), Number(stock.currentPrice)),
        dividendAmount: expectedAnnualDividendOf(Number(stock.dividendPerShare), Number(stock.sharesHeld)),
        realizedProfitLoss: stock.realizedProfitLoss ? Number(stock.realizedProfitLoss) : null,
        targetPrice: stock.targetPrice ? Number(stock.targetPrice) : null
      })),
      totalCount: stocks.length,
      filters: {
        market: markets.map(m => m.market),
        holdingCompany: brokers.map(b => b.name)
      }
    }))
  } catch (error) {
    return handleApiError(error)
  }
}

export async function POST(request: NextRequest) {
  const unauthorized = await checkApiSession(request)
  if (unauthorized) return unauthorized

  try {
    const body = await request.json()

    // 必須フィールドの検証
    if (!body.stockName || !body.holdingCompany || !body.code) {
      return Response.json(
        createErrorResponse('BAD_REQUEST', '必須フィールドが不足しています'),
        { status: 400 }
      )
    }

    // 市場の自動判定
    const market = body.market || getMarketFromCode(body.code)

    const stock = await prisma.stock.create({
      data: {
        no: body.no,
        stockName: body.stockName,
        holdingCompany: body.holdingCompany,
        market,
        code: body.code,
        sharesHeld: body.sharesHeld || 0,
        avgAcquisitionPrice: body.avgAcquisitionPrice || 0,
        investmentAmount: body.investmentAmount || 0,
        dividendPerShare: body.dividendPerShare || 0,
        // 銘柄登録時点では購入日は 1 つしか受け取らない。以後の取引登録で
        // recalculateStockAggregates が Transaction から初回・最終を上書きする。
        firstPurchaseDate: body.purchaseDate ? new Date(body.purchaseDate) : null,
        purchaseDate: body.purchaseDate ? new Date(body.purchaseDate) : null,
        targetPrice: body.targetPrice,
        marketSector: body.marketSector,
        purpose: body.purpose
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
    }), { status: 201 })
  } catch (error) {
    return handleApiError(error)
  }
}