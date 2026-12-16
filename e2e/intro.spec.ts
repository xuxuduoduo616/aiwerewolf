import { expect, test, type Page } from '@playwright/test';

/** Counts painted pixels inside a canvas box (optionally only cinnabar-red ones). */
const countPixels = (page: Page, selector: string, box: { x: number; y: number; width: number; height: number }, red = false) =>
  page.evaluate(({ selector, box, red }) => {
    const canvas = document.querySelector<HTMLCanvasElement>(selector);
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return 0;
    const rect = canvas.getBoundingClientRect();
    const scale = canvas.width / rect.width;
    const data = ctx.getImageData((box.x - rect.left) * scale, (box.y - rect.top) * scale, box.width * scale, box.height * scale).data;
    let hits = 0;
    for (let i = 0; i < data.length; i += 16) {
      if (data[i + 3] === 0) continue;
      if (!red || data[i] > data[i + 1] + 60) hits++;
    }
    return hits;
  }, { selector, box, red });

test('a new visit opens on the intro, and its ink answers the pointer', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const intro = page.locator('.intro');
  await expect(page.getByRole('heading', { name: 'AI Werewolf', level: 1 })).toBeAttached();
  await expect(intro).toHaveAttribute('data-ink', 'live');
  await expect(page.getByText('Night falls. Close your eyes.')).toBeVisible();
  await expect(page.getByRole('button')).toHaveCount(1);

  // Moon and all four ranges are painted at device resolution.
  await expect(page.locator('.intro-moon-disc.is-ready')).toHaveCount(1);
  await expect(page.locator('.intro-range.is-ready')).toHaveCount(4, { timeout: 20_000 });
  const front = await page.locator('.intro-range--front').evaluate((canvas: HTMLCanvasElement) => ({
    width: canvas.width, cssWidth: canvas.getBoundingClientRect().width,
  }));
  expect(front.cssWidth).toBeGreaterThan(1440);
  expect(front.width).toBeGreaterThanOrEqual(Math.floor(front.cssWidth));

  // The canvas draws the wordmark inside the title box.
  const slot = (await page.locator('.intro-title-slot').boundingBox())!;
  await expect.poll(() => countPixels(page, '.intro-ink', slot), { timeout: 10_000 }).toBeGreaterThan(500);

  // Stirring the ink leaves cinnabar where the pointer passed.
  await page.mouse.move(slot.x + slot.width * 0.3, slot.y + slot.height / 2);
  await page.mouse.move(slot.x + slot.width * 0.7, slot.y + slot.height / 2, { steps: 16 });
  await expect.poll(() => countPixels(page, '.intro-ink', slot, true), { timeout: 2_000 }).toBeGreaterThan(20);

  // The clawed W tears open when the pointer brushes past it.
  const ink = page.locator('.intro-ink');
  const [cx, cy, cw, ch] = (await ink.getAttribute('data-claw'))!.split(',').map(Number);
  const clawBox = { x: cx, y: cy, width: cw, height: ch };
  await page.mouse.move(cx - 80, cy + ch / 2);
  await page.waitForTimeout(1200);
  await page.mouse.move(cx + cw + 40, cy + ch * 0.4, { steps: 4 });
  await expect.poll(() => countPixels(page, '.intro-ink', clawBox, true), { timeout: 1_000 }).toBeGreaterThan(150);

  // Looking into the crystal-ball O brings the wolf out of the mist.
  const [bx, by, br] = (await ink.getAttribute('data-crystal'))!.split(',').map(Number);
  await expect(ink).toHaveAttribute('data-reveal', 'mist');
  await page.mouse.move(bx, by, { steps: 8 });
  await expect(ink).toHaveAttribute('data-reveal', 'wolf', { timeout: 3_000 });
  const ball = { x: bx - br, y: by - br, width: br * 2, height: br * 2 };
  expect(await countPixels(page, '.intro-ink', ball, true)).toBeGreaterThan(40);
  await page.screenshot({ path: 'output/playwright/intro-1440.png' });
  await page.mouse.move(40, 860, { steps: 6 });
  await expect(ink).toHaveAttribute('data-reveal', 'mist', { timeout: 4_000 });

  await page.getByRole('button', { name: 'Enter the Village', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play as Guest', exact: true })).toBeVisible();
  await expect(intro).toHaveCount(0);

  // Same tab: a reload goes straight to the login page.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Play as Guest', exact: true })).toBeVisible();
  await expect(intro).toHaveCount(0);
});

test('the intro works without motion and on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const intro = page.locator('.intro');
  await expect(intro).toHaveAttribute('data-ink', 'static');
  await expect(page.getByRole('heading', { name: 'AI Werewolf', level: 1 })).toBeVisible();
  await expect(page.locator('.intro-range.is-ready')).toHaveCount(4, { timeout: 20_000 });
  await page.screenshot({ path: 'output/playwright/intro-390-static.png' });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Play as Guest', exact: true })).toBeVisible();
});
