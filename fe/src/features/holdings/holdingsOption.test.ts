import { describe, expect, it } from 'vitest'
import { LIGHT_PALETTE } from '@/lib/chartColors.ts'
import { holdingsOption } from './holdingsOption.ts'
import type { TopRow } from './topHoldings.ts'

const rows: TopRow[] = [
  {
    label: 'AAA',
    name: 'Alpha <b>Corp</b>',
    accountLabel: 'Test Bank, Brokerage ••1234',
    marketValue: '12345.60',
  },
  { label: 'BBB', name: 'Beta', accountLabel: 'Acct', marketValue: '99.00' },
]

type Opt = {
  yAxis: { data: string[]; inverse: boolean }
  series: {
    type: string
    name: string
    data: { value: number }[]
    label: { formatter: (p: { dataIndex: number }) => string }
  }[]
  tooltip: { formatter: (p: unknown) => string }
}
const option = () => holdingsOption(rows, LIGHT_PALETTE) as unknown as Opt

describe('holdingsOption', () => {
  it('is one bar series, biggest first, with a label per row', () => {
    const o = option()
    expect(o.yAxis.data).toEqual(['AAA', 'BBB'])
    expect(o.yAxis.inverse).toBe(true)
    expect(o.series).toHaveLength(1)
    expect(o.series[0].type).toBe('bar')
    expect(o.series[0].data.map((d) => d.value)).toEqual([12345.6, 99])
  })

  it('writes values at the end of the bars from the original strings', () => {
    const o = option()
    expect(o.series[0].label.formatter({ dataIndex: 0 })).toBe('$12,345.60')
    expect(o.series[0].label.formatter({ dataIndex: 1 })).toBe('$99.00')
  })

  it('has a tooltip with the account and an escaped name', () => {
    const html = option().tooltip.formatter({ dataIndex: 0 })
    expect(html).toContain('$12,345.60')
    expect(html).toContain('Test Bank, Brokerage ••1234')
    expect(html).not.toContain('<b>')
    expect(html).toContain('&lt;b&gt;')
  })

  it('uses the investments color and has no animation', () => {
    const o = holdingsOption(rows, LIGHT_PALETTE) as unknown as {
      animation: boolean
      series: { data: { itemStyle: { color: string } }[] }[]
    }
    expect(o.animation).toBe(false)
    expect(o.series[0].data[0].itemStyle.color).toBe(LIGHT_PALETTE.investments)
  })
})
