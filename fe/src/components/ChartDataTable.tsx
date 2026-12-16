import type { ReactNode } from 'react'

type Props = {
  caption: string
  headers: string[]
  rows: ReactNode[][]
}

/**
 * The chart's values as a real table, visually hidden, so screen readers get
 * every number (a canvas chart has no text of its own). Cell text must already
 * be formatted from the original money strings.
 *
 * sr-only goes on a wrapping div, not the table: overflow does not clip a
 * table's own box, so a wide hidden table would stretch the page sideways.
 */
export function ChartDataTable({ caption, headers, rows }: Props) {
  return (
    <div className="sr-only">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {headers.map((header) => (
              <th key={header} scope="col">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((cell, column) =>
                column === 0 ? (
                  <th key={column} scope="row">
                    {cell}
                  </th>
                ) : (
                  <td key={column}>{cell}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
