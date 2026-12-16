import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { THEME_KEY } from '@/lib/storage.ts'
import { ThemeProvider } from '@/theme/ThemeProvider.tsx'
import { ThemeToggle } from './ThemeToggle.tsx'

function setup() {
  render(
    <ThemeProvider>
      <ThemeToggle />
    </ThemeProvider>,
  )
  return userEvent.setup()
}

describe('ThemeToggle', () => {
  it('defaults to system', () => {
    setup()
    expect(screen.getByRole('radio', { name: 'System' })).toBeChecked()
  })

  it('switches to dark, adds the class, and remembers it', async () => {
    const user = setup()
    await user.click(screen.getByRole('radio', { name: 'Dark' }))
    expect(document.documentElement).toHaveClass('dark')
    expect(window.localStorage.getItem(THEME_KEY)).toBe('dark')
  })

  it('switches back to light', async () => {
    const user = setup()
    await user.click(screen.getByRole('radio', { name: 'Dark' }))
    await user.click(screen.getByRole('radio', { name: 'Light' }))
    expect(document.documentElement).not.toHaveClass('dark')
  })

  it('restores a saved preference', () => {
    window.localStorage.setItem(THEME_KEY, 'dark')
    setup()
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked()
    expect(document.documentElement).toHaveClass('dark')
  })

  it('moves with the arrow keys', async () => {
    const user = setup()
    screen.getByRole('radio', { name: 'System' }).focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Light' })).toHaveFocus()
  })
})
