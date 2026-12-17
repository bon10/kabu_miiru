import { describe, it, expect } from 'vitest'
import {
  chartRangeCovering,
  findSplitSizedJumps,
  parseSplitInput,
  parseYahooSplits,
  selectSplitCandidates,
} from '@/lib/stock-split'
import { dateKeyOf, formatDateKey } from '@/lib/date-key'

// 株式分割・併合の入力と、Yahoo から取る分割の候補（ADR 0024）。
// DB とネットワークを伴わない部分を純粋関数として固定する。

const day = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return dateKeyOf(y, m - 1, d)
}

describe('parseYahooSplits', () => {
  // 2026-11-15 に 8473.T で実測したレスポンスの events 部分
  const sbi = {
    chart: {
      result: [
        {
          events: {
            splits: {
              '1764201600': { date: 1764201600, numerator: 2.0, denominator: 1.0, splitRatio: '2:1' },
            },
          },
        },
      ],
    },
  }

  it('numerator を分割後、denominator を分割前の株数として読む', () => {
    const [split] = parseYahooSplits(sbi)
    expect(split.fromShares).toBe(1)
    expect(split.toShares).toBe(2)
  })

  it('date を、その時刻が属する JST 暦日の分割日にする', () => {
    const [split] = parseYahooSplits(sbi)
    expect(formatDateKey(split.splitDate)).toBe('2025-11-27')
  })

  it('期間内に分割が無いと events が無い。空を返す', () => {
    expect(parseYahooSplits({ chart: { result: [{}] } })).toEqual([])
    expect(parseYahooSplits({ chart: { result: [{ events: undefined }] } })).toEqual([])
  })

  it('複数の分割は分割日の昇順で返す', () => {
    const splits = parseYahooSplits({
      chart: {
        result: [
          {
            events: {
              splits: {
                b: { date: 1764201600, numerator: 2, denominator: 1 },
                a: { date: 1632873600, numerator: 5, denominator: 1 },
              },
            },
          },
        ],
      },
    })
    expect(splits.map((s) => formatDateKey(s.splitDate))).toEqual(['2021-09-29', '2025-11-27'])
  })

  it('比率が正の数でない要素は捨てる', () => {
    const splits = parseYahooSplits({
      chart: {
        result: [{ events: { splits: { a: { date: 1764201600, numerator: 0, denominator: 1 } } } }],
      },
    })
    expect(splits).toEqual([])
  })
})

describe('selectSplitCandidates', () => {
  const split = { splitDate: day('2025-11-27'), fromShares: 1, toShares: 2 }

  it('最初の取引より後の分割を候補にする', () => {
    expect(selectSplitCandidates([split], day('2025-09-10'), [])).toEqual([split])
  })

  it('最初の取引の日以前の分割は候補にしない（取引がすでに分割後の株数のため）', () => {
    expect(selectSplitCandidates([split], day('2025-11-27'), [])).toEqual([])
    expect(selectSplitCandidates([split], day('2026-01-10'), [])).toEqual([])
  })

  it('取引が無い銘柄には候補を出さない', () => {
    expect(selectSplitCandidates([split], null, [])).toEqual([])
  })

  it('同じ分割日で登録済みの分割は候補にしない', () => {
    expect(selectSplitCandidates([split], day('2025-09-10'), [day('2025-11-27')])).toEqual([])
  })
})

describe('chartRangeCovering', () => {
  const today = day('2026-11-15')

  it('起点から今日までを含む最短の range を返す', () => {
    expect(chartRangeCovering(day('2026-11-01'), today)).toBe('1mo')
    expect(chartRangeCovering(day('2026-01-10'), today)).toBe('1y')
    expect(chartRangeCovering(day('2025-09-10'), today)).toBe('2y')
    expect(chartRangeCovering(day('2023-01-01'), today)).toBe('5y')
    expect(chartRangeCovering(day('2019-01-01'), today)).toBe('10y')
  })

  it('10 年より前は 10y で打ち切る', () => {
    expect(chartRangeCovering(day('2010-01-01'), today)).toBe('10y')
  })
})

describe('parseSplitInput', () => {
  const today = day('2026-11-15')
  const valid = { splitDate: '2025-11-27', fromShares: 1, toShares: 2 }

  it('正しい入力を暦日キーと数値にして返す', () => {
    const r = parseSplitInput(valid, today)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(formatDateKey(r.value.splitDate)).toBe('2025-11-27')
    expect(r.value.fromShares).toBe(1)
    expect(r.value.toShares).toBe(2)
    expect(r.value.memo).toBeNull()
  })

  it('併合（分割後のほうが少ない）も受け付ける', () => {
    expect(parseSplitInput({ ...valid, fromShares: 5, toShares: 1 }, today).ok).toBe(true)
  })

  it('分割日が無い・日付として読めないものは弾く', () => {
    expect(parseSplitInput({ ...valid, splitDate: undefined }, today).ok).toBe(false)
    expect(parseSplitInput({ ...valid, splitDate: 'abc' }, today).ok).toBe(false)
  })

  it('未来の分割日は弾く（終値がまだ分割後の水準になっていないため）', () => {
    expect(parseSplitInput({ ...valid, splitDate: '2026-11-16' }, today).ok).toBe(false)
    expect(parseSplitInput({ ...valid, splitDate: '2026-11-15' }, today).ok).toBe(true)
  })

  it('株数が正の数でないものは弾く', () => {
    expect(parseSplitInput({ ...valid, fromShares: 0 }, today).ok).toBe(false)
    expect(parseSplitInput({ ...valid, toShares: -1 }, today).ok).toBe(false)
    expect(parseSplitInput({ ...valid, toShares: 'x' }, today).ok).toBe(false)
  })

  it('分割前と分割後が同じ株数のものは弾く', () => {
    expect(parseSplitInput({ ...valid, fromShares: 2, toShares: 2 }, today).ok).toBe(false)
  })
})

describe('findSplitSizedJumps', () => {
  const closes = (rows: Array<[string, number]>) =>
    rows.map(([iso, close]) => ({ priceDate: day(iso), close }))
  const jumpDates = (jumps: ReturnType<typeof findSplitSizedJumps>) =>
    jumps.map((j) => `${formatDateKey(j.from.priceDate)}→${formatDateKey(j.to.priceDate)}`)

  it('全期間が現在の株数の基準で揃っていれば跳びは無い', () => {
    // 2025-11-27 に 1 株 → 2 株の分割。分割日の前後も換算済みで連続している
    const series = closes([
      ['2025-11-25', 3150],
      ['2025-11-26', 3180],
      ['2025-11-27', 3165],
      ['2025-11-28', 3200],
    ])
    expect(findSplitSizedJumps(series, 2)).toEqual([])
  })

  it('換算済みの日と換算されていない日が混ざっていれば、その境目を返す', () => {
    // 2026-12-16 に 1328.T（2026-10-29 に 1 口 → 50 口）を range=5y で取った値の抜粋。
    // 10/23 以前は分割前の基準のまま、10/26〜10/28 だけ換算済み、10/29・10/30 は
    // さらに 1/50 された値で返った
    const series = closes([
      ['2026-10-22', 15165],
      ['2026-10-23', 14860],
      ['2026-10-26', 296.1],
      ['2026-10-27', 297.9],
      ['2026-10-28', 300.4],
      ['2026-10-29', 6.0],
      ['2026-10-30', 5.928],
      ['2026-11-02', 290.8],
    ])
    expect(jumpDates(findSplitSizedJumps(series, 50))).toEqual([
      '2026-10-23→2026-10-26',
      '2026-10-28→2026-10-29',
      '2026-10-30→2026-11-02',
    ])
  })

  it('分割日をまたいで換算されていなければ、分割日で跳ぶ', () => {
    const series = closes([
      ['2025-11-26', 6360],
      ['2025-11-27', 3165],
    ])
    expect(jumpDates(findSplitSizedJumps(series, 2))).toEqual(['2025-11-26→2025-11-27'])
  })

  it('併合（比率が 1 未満）なら値が増える向きの跳びを返す', () => {
    const series = closes([
      ['2026-06-01', 500],
      ['2026-06-02', 5010],
    ])
    expect(jumpDates(findSplitSizedJumps(series, 0.1))).toEqual(['2026-06-01→2026-06-02'])
  })

  it('比率に届かない普通の値動きは跳びにしない', () => {
    // 1 株 → 2 株で、1 日 25% の下落と 30% の上昇
    const series = closes([
      ['2026-06-01', 1000],
      ['2026-06-02', 750],
      ['2026-06-03', 975],
    ])
    expect(findSplitSizedJumps(series, 2)).toEqual([])
  })

  it('比率が 1 に近い分割でも、1 日 30% 以内の値動きは跳びにしない', () => {
    // 10 株 → 11 株。比率の半分（約 5%）を基準にすると普通の値動きまで拾ってしまう
    const series = closes([
      ['2026-06-01', 1000],
      ['2026-06-02', 1120],
      ['2026-06-03', 900],
    ])
    expect(findSplitSizedJumps(series, 1.1)).toEqual([])
  })
})
