// Install Playwright into server/.local/browser before running this check.
const { chromium } = require('../.local/browser/node_modules/playwright')
const { readFile, mkdir } = require('node:fs/promises')
const path = require('node:path')
const assert = require('node:assert/strict')

async function main() {
  const browser = await chromium.launch({ headless: true })
  console.log('Browser launched')
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
    page.setDefaultTimeout(180000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('http://localhost:5173/dashboard')
    console.log('Dashboard loaded')
    await mkdir(path.resolve(__dirname, '../.local/screenshots'), { recursive: true })
    await page.screenshot({ path: path.resolve(__dirname, '../.local/screenshots/initial.png'), fullPage: true })
    console.log('Headings', await page.getByRole('heading').allTextContents())
    console.log('Labels', await page.locator('label').allTextContents())
    if (!process.argv.includes('--resume')) {
    await page.getByRole('heading', { name: 'Bring in a story' }).waitFor()
    const source = await readFile(path.resolve(__dirname, '../../miscellaneous/first-review/quiet-story-gu.txt'), 'utf8')
    await page.getByLabel('Project title', { exact: true }).fill('Browser verification')
    await page.getByLabel('Gujarati story', { exact: true }).fill(source)
    await page.getByLabel('Target duration', { exact: true }).selectOption('60')
    await mkdir(path.resolve(__dirname, '../.local/screenshots'), { recursive: true })
    await page.screenshot({ path: path.resolve(__dirname, '../.local/screenshots/story.png'), fullPage: true })
    await page.getByRole('button', { name: 'Save story and continue', exact: true }).click()
    await page.getByRole('heading', { name: 'From story to screenplay' }).waitFor()
    await page.getByRole('button', { name: 'Analyse story', exact: true }).click()
    await page.reload()
    await page.getByRole('button', { name: /Understand$/ }).click()
    await page.getByRole('heading', { name: 'Source analysis' }).waitFor({ timeout: 180000 })
    await page.screenshot({ path: path.resolve(__dirname, '../.local/screenshots/understand.png'), fullPage: true })
    }
    const ids = JSON.parse(await readFile(path.resolve(__dirname, '../.local/live-stories.json'), 'utf8'))
    await page.getByLabel('Project', { exact: true }).selectOption(ids.jackal)
    await page.getByRole('button', { name: /Cast$/ }).click()
    await page.getByText('Generate missing character sheets', { exact: true }).waitFor()
    await page.screenshot({ path: path.resolve(__dirname, '../.local/screenshots/cast.png'), fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.screenshot({ path: path.resolve(__dirname, '../.local/screenshots/mobile.png'), fullPage: true })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Mobile layout overflows')
    assert.ok(await page.locator('main').evaluate((element) => element.getBoundingClientRect().width <= innerWidth + 1), 'Mobile content is wider than the viewport')
    assert.deepEqual(errors, [])
    console.log('Story save, queued analysis, reload, project switching, desktop and mobile checks passed.')
  } finally {
    await browser.close()
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
