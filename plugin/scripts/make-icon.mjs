// Renders plugin/resources/icon/icon.svg to icon-1024.png, icon-512.png, icon-32.png and icon-16.png
// with the UI's Playwright Chromium (headless). Each size is rendered from the SVG at that viewport, not downscaled.
// JUCE turns icon-1024.png into the Standalone's .icns (ICON_BIG in plugin/CMakeLists.txt).
// Usage: npm run icon
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { chromium } = createRequire(path.join(root, 'ui/package.json'))('playwright');
const dir = path.join(root, 'plugin/resources/icon');
const svg = readFileSync(path.join(dir, 'icon.svg'), 'utf8');

const browser = await chromium.launch();
for (const size of [1024, 512, 32, 16]) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  const sized = svg.replace('width="1024" height="1024"', `width="${size}" height="${size}"`);
  await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${sized}</body></html>`);
  await page.locator('svg').screenshot({ path: path.join(dir, `icon-${size}.png`), omitBackground: true });
  await page.close();
  console.log(`wrote plugin/resources/icon/icon-${size}.png`);
}
await browser.close();
