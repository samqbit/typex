// Optional live check. Resolve playwright-core from a local installation or NODE_PATH.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright-core')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 960 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (msg) => {
    if (['warning', 'error'].includes(msg.type())) errors.push(msg.text())
  })
  const button = (name) => page.getByRole('button', { name, exact: true }).click()
  const output = page.locator('#output')
  const stats = () =>
    page
      .locator('.benchmark dl > div')
      .evaluateAll((nodes) =>
        Object.fromEntries(
          nodes.map((n) => [n.firstElementChild.textContent, n.lastElementChild.textContent]),
        ),
      )
  const done = async (timeout) => {
    await page.locator('.diagnostics').waitFor({ timeout })
    return { status: await page.getByRole('status').textContent(), ...(await stats()) }
  }
  await page.goto(process.argv.slice(2).find((arg) => !arg.startsWith('--')) ?? 'http://127.0.0.1:4173/')
  await button('Benchmark')
  await page.locator('select').selectOption({ label: 'Custom text' })
  const sample = 'a🌒\nBeta 9!'
  await page.getByLabel('Custom text').fill(sample)
  await page.locator('#speed').fill('100')
  await button('Start benchmark')
  await page.waitForFunction(() => document.querySelector('#output').value.length >= 1)
  await button('Pause')
  const snapshot = await output.inputValue()
  const paused = await stats()
  await page.waitForTimeout(400)
  assert.equal(await output.inputValue(), snapshot)
  assert.deepEqual(await stats(), paused)
  await button('Resume')
  assert.equal((await done(5000)).status, 'completed')
  assert.equal(await output.inputValue(), sample)
  await button('Reset')
  await button('Start benchmark')
  await button('Stop')
  await button('Reset')
  await page.waitForTimeout(250)
  assert.equal(await output.inputValue(), '')
  await button('Start benchmark')
  await page.waitForFunction(() => document.querySelector('#output').value.length > 0)
  await button('Reset')
  await page.waitForTimeout(250)
  assert.equal(await output.inputValue(), '')
  await button('Start benchmark')
  await button('Dashboard')
  await button('Benchmark')
  await page.waitForTimeout(250)
  assert.equal(await output.inputValue(), '')
  await button('View details')
  assert.equal(await page.locator('tbody tr').count(), 1)
  await button('Benchmark')
  const seconds = process.argv.includes('--sustained') ? 120 : 15
  await button(seconds + 's')
  const text = 'the quick brown fox jumps over the lazy dog '
  console.log('Chrome', browser.version(), 'lifecycle passed')
  for (const speed of seconds === 120 ? [1000] : [20, 60, 100, 300, 500, 1000, 1500]) {
    await page.locator('#speed').fill(String(speed))
    await button('Start benchmark')
    const row = await done(seconds * 1000 + 5000)
    const actual = await output.inputValue()
    const slots = Math.floor((speed * seconds) / 12)
    const expected = text.repeat(Math.ceil(slots / text.length)).slice(0, slots)
    assert.equal(actual, expected.slice(0, actual.length))
    assert.equal(actual.length, Number(row.Delivered))
    console.log(JSON.stringify({ seconds, speed, ...row }))
    assert.equal(row.status, 'completed')
    assert.equal(actual, expected)
    await button('Reset')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
