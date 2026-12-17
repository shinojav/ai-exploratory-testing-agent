import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: false });
const page = await browser.newPage();
await page.goto('https://demo.playwright.dev/todomvc');
await page.getByPlaceholder('What needs to be done?').fill('Test item');
await page.keyboard.press('Enter');
await page.screenshot({ path: 'shot.png' });
await browser.close();