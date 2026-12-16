import { describe, expect, it } from 'vitest'
import { DARK_PALETTE, LIGHT_PALETTE } from '@/lib/chartColors.ts'
import { categoryRow, historyFixture } from '@/test/fixtures.ts'
import { categoriesHeight, categoriesOption } from './categoriesOption.ts'
import { historyOption, MARKER_THRESHOLD } from './historyOption.ts'
import { incomeExpensesOption } from './incomeExpensesOption.ts'
import { selectTopCategories } from './topCategories.ts'

type Series = {
  name?: string
  type: string
  data: unknown[]
  showSymbol?: boolean
  symbol?: string
  lineStyle?: { type?: string }
  itemStyle?: { decal?: unknown; color?: string }
  label?: { formatter: (p: { dataIndex: number }) => string }
}
type Option = {
  series: Series[]
  xAxis: { data?: string[]; axisLabel: { formatter?: (v: string) => string } }
  yAxis: { axisLabel?: { formatter?: (v: number) => string }; data?: string[] }
  tooltip: { formatter: (p: unknown) => string }
}
const as = (o: unknown) => o as Option
const hover = (option: Option, dataIndex: number) =>
  option.tooltip.formatter([{ dataIndex }])

describe('historyOption', () => {
  const points = historyFixture(3).points

  it('has net worth, cash, and investments (labeled not liquid)', () => {
    const option = as(historyOption(points, LIGHT_PALETTE))
    expect(option.series.map((s) => s.name)).toEqual([
      'Net worth',
      'Cash',
      'Investments (not liquid)',
    ])
    expect(option.series.every((s) => s.type === 'line')).toBe(true)
  })

  it('plots numbers made from the API strings', () => {
    const option = as(historyOption(points, LIGHT_PALETTE))
    expect(option.series[0].data).toEqual([3100, 3100, 3100])
    expect(option.series[1].data).toEqual([1000, 1000, 1000])
    expect(option.series[2].data).toEqual([2500, 2500, 2500])
  })

  it('makes investments distinct without relying on color: dashed, square markers', () => {
    const [net, cash, inv] = as(historyOption(points, LIGHT_PALETTE)).series
    expect(inv.lineStyle?.type).toBe('dashed')
    expect(inv.symbol).toBe('rect')
    expect(new Set([net.symbol, cash.symbol, inv.symbol]).size).toBe(3)
  })

  it('shows a marker on every day for sparse history, and none for long history', () => {
    expect(
      as(historyOption(historyFixture(2).points, LIGHT_PALETTE)).series[0]
        .showSymbol,
    ).toBe(true)
    expect(
      as(historyOption(historyFixture(MARKER_THRESHOLD).points, LIGHT_PALETTE))
        .series[0].showSymbol,
    ).toBe(true)
    expect(
      as(
        historyOption(
          historyFixture(MARKER_THRESHOLD + 1).points,
          LIGHT_PALETTE,
        ),
      ).series[0].showSymbol,
    ).toBe(false)
  })

  it('writes tooltip money from the original strings, with no digit lost', () => {
    const big = [
      { ...points[0], net_worth: '9007199254740993.10', cash: '-5.00' },
      points[1],
    ]
    const option = as(historyOption(big, LIGHT_PALETTE))
    const text = hover(option, 0)
    expect(text).toContain('Net worth: $9,007,199,254,740,993.10')
    expect(text).toContain('Cash: -$5.00')
    expect(text).toContain('Investments (not liquid): $2,500.00')
    expect(text).toContain('Jun 13, 2026')
  })

  it('uses no inline style attributes (Content-Security-Policy)', () => {
    const text = hover(as(historyOption(points, LIGHT_PALETTE)), 0)
    expect(text).not.toMatch(/style\s*=/)
  })

  it('labels axes: short dates on x, compact dollars on y', () => {
    const option = as(historyOption(points, LIGHT_PALETTE))
    expect(option.xAxis.axisLabel.formatter?.('2026-06-05')).toBe('Jun 5')
    expect(option.yAxis.axisLabel?.formatter?.(12500)).toBe('$12.5k')
  })

  it('uses the same color per series in light and dark, each from its palette', () => {
    for (const palette of [LIGHT_PALETTE, DARK_PALETTE]) {
      const [net, cash, inv] = as(historyOption(points, palette)).series
      expect(net.itemStyle?.color).toBe(palette.netWorth)
      expect(cash.itemStyle?.color).toBe(palette.cash)
      expect(inv.itemStyle?.color).toBe(palette.investments)
    }
  })
})

describe('incomeExpensesOption', () => {
  const months = [
    {
      month: '2026-04',
      income: '2000.00',
      expenses: '-1600.00',
      net: '400.00',
    },
    {
      month: '2026-05',
      income: '2000.00',
      expenses: '-1200.00',
      net: '800.00',
    },
    { month: '2026-06', income: '2500.00', expenses: '25.00', net: '2525.00' },
  ]

  it('plots spending as a positive bar (sign flipped for display only)', () => {
    const option = as(incomeExpensesOption(months, LIGHT_PALETTE))
    expect(option.series.map((s) => s.name)).toEqual(['Income', 'Spent'])
    expect(option.series[0].data).toEqual([2000, 2000, 2500])
    expect(option.series[1].data).toEqual([1600, 1200, -25])
  })

  it('stripes the spending bars so color is not the only cue', () => {
    const option = as(incomeExpensesOption(months, LIGHT_PALETTE))
    expect(option.series[0].itemStyle?.decal).toBeUndefined()
    expect(option.series[1].itemStyle?.decal).toBeDefined()
  })

  it('writes the tooltip from the original strings, flagging a net refund', () => {
    const option = as(incomeExpensesOption(months, LIGHT_PALETTE))
    expect(hover(option, 0)).toContain('Spent: $1,600.00')
    expect(hover(option, 0)).toContain('Apr 2026')
    expect(hover(option, 2)).toContain('Spent: -$25.00 (net refund)')
    expect(hover(option, 2)).toContain('Net: $2,525.00')
    expect(hover(option, 0)).not.toMatch(/style\s*=/)
  })

  it('shows a month label on the axis', () => {
    expect(
      as(
        incomeExpensesOption(months, LIGHT_PALETTE),
      ).xAxis.axisLabel.formatter?.('2026-06'),
    ).toBe('Jun')
  })

  it('handles a single month', () => {
    const option = as(incomeExpensesOption(months.slice(0, 1), LIGHT_PALETTE))
    expect(option.series[0].data).toHaveLength(1)
  })
})

describe('categoriesOption', () => {
  const rows = selectTopCategories([
    categoryRow('Housing', '-1000.00', 1),
    categoryRow('<b>Odd</b> & name', '-500.50', 4),
    categoryRow('Uncategorized', '-250.00', 2, null),
  ])

  it('plots positive spend, biggest first', () => {
    const option = as(categoriesOption(rows, LIGHT_PALETTE))
    expect(option.yAxis.data).toEqual([
      'Housing',
      '<b>Odd</b> & name',
      'Uncategorized',
    ])
    expect(option.series[0].data).toEqual([
      { value: 1000, itemStyle: { color: LIGHT_PALETTE.spending } },
      { value: 500.5, itemStyle: { color: LIGHT_PALETTE.spending } },
      { value: 250, itemStyle: { color: LIGHT_PALETTE.spending } },
    ])
  })

  it('writes each amount at the end of its bar from the original string', () => {
    const option = as(categoriesOption(rows, LIGHT_PALETTE))
    const label = option.series[0].label!.formatter
    expect([0, 1, 2].map((i) => label({ dataIndex: i }))).toEqual([
      '$1,000.00',
      '$500.50',
      '$250.00',
    ])
  })

  it('escapes category names in the tooltip, and uses no inline styles', () => {
    const option = as(categoriesOption(rows, LIGHT_PALETTE))
    const text = option.tooltip.formatter({ dataIndex: 1 })
    expect(text).toContain('&lt;b&gt;Odd&lt;/b&gt; &amp; name')
    expect(text).toContain('$500.50')
    expect(text).toContain('4 transactions')
    expect(text).not.toMatch(/style\s*=/)
    expect(option.tooltip.formatter({ dataIndex: 0 })).toMatch(/1 transaction$/)
  })

  it('draws Other in gray', () => {
    const many = selectTopCategories(
      Array.from({ length: 10 }, (_, i) =>
        categoryRow(`C${i}`, `-${100 - i}.00`),
      ),
    )
    const option = as(categoriesOption(many, LIGHT_PALETTE))
    const data = option.series[0].data as { itemStyle: { color: string } }[]
    expect(data.at(-1)?.itemStyle.color).toBe(LIGHT_PALETTE.other)
    expect(data[0].itemStyle.color).toBe(LIGHT_PALETTE.spending)
  })

  it('grows with the number of rows', () => {
    expect(categoriesHeight(9)).toBeGreaterThan(categoriesHeight(3))
  })
})
