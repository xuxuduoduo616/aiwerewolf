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

test('a new visit opens on the ink wordmark, and its ink answers the pointer', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const intro = page.locator('.intro');
  await expect(intro).toBeVisible();
  await expect(page.getByRole('heading', { name: 'AI Werewolf', level: 1 })).toBeAttached();
  await expect(intro).toHaveAttribute('data-ink', 'live');
  // Beat 1 has one action; the travel pass is not offered yet.
  await expect(page.getByRole('button')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Enter the Village', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play as Guest' })).toHaveCount(0);

  // The ink canvas is drawn at device resolution over the whole scene.
  const ink = page.locator('.intro-ink');
  const size = await ink.evaluate((canvas: HTMLCanvasElement) => ({
    width: canvas.width, cssWidth: canvas.getBoundingClientRect().width,
  }));
  expect(size.cssWidth).toBeGreaterThan(0);
  expect(size.width).toBeGreaterThanOrEqual(Math.floor(size.cssWidth));

  // The canvas draws the wordmark inside the title box.
  const slot = (await page.locator('.intro-title-slot').boundingBox())!;
  await expect.poll(() => countPixels(page, '.intro-ink', slot), { timeout: 10_000 }).toBeGreaterThan(500);

  // Stirring the ink leaves cinnabar where the pointer passed.
  await page.mouse.move(slot.x + slot.width * 0.3, slot.y + slot.height / 2);
  await page.mouse.move(slot.x + slot.width * 0.7, slot.y + slot.height / 2, { steps: 16 });
  await expect.poll(() => countPixels(page, '.intro-ink', slot, true), { timeout: 2_000 }).toBeGreaterThan(20);

  // The clawed W tears open when the pointer brushes past it. A strike may be
  // cooling down from the stir above, so keep brushing until the claws show.
  const [cx, cy, cw, ch] = (await ink.getAttribute('data-claw'))!.split(',').map(Number);
  const clawBox = { x: cx, y: cy, width: cw, height: ch };
  await expect.poll(async () => {
    await page.mouse.move(cx - 80, cy + ch / 2, { steps: 2 });
    await page.mouse.move(cx + cw + 40, cy + ch * 0.4, { steps: 4 });
    return countPixels(page, '.intro-ink', clawBox, true);
  }, { timeout: 6_000, intervals: [250] }).toBeGreaterThan(150);

  // Looking into the crystal-ball O brings the wolf out of the mist.
  const [bx, by, br] = (await ink.getAttribute('data-crystal'))!.split(',').map(Number);
  await expect(ink).toHaveAttribute('data-reveal', 'mist');
  await page.mouse.move(bx, by, { steps: 8 });
  await expect(ink).toHaveAttribute('data-reveal', 'wolf', { timeout: 3_000 });
  const ball = { x: bx - br, y: by - br, width: br * 2, height: br * 2 };
  // The wolf gathers out of the mist over a few frames.
  await expect.poll(() => countPixels(page, '.intro-ink', ball, true), { timeout: 2_000 }).toBeGreaterThanOrEqual(30);
  // And the mist answers it over the mountains.
  await expect(page.locator('.intro-night')).toHaveAttribute('data-night', 'veiled', { timeout: 6_000 });
  await page.screenshot({ path: 'output/playwright/intro-1440.png' });
  await page.mouse.move(40, 860, { steps: 6 });
  await expect(ink).toHaveAttribute('data-reveal', 'mist', { timeout: 4_000 });

  await page.getByRole('button', { name: 'Enter the Village', exact: true }).click();
  // Beat 2, the travel pass, in the same scene.
  await expect(page.locator('.entry')).toHaveAttribute('data-stage', 'pass');
  await expect(page.getByRole('button', { name: 'Play as Guest', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign up', exact: true })).toBeVisible();
  await expect(intro).toHaveCount(0);

  // Same tab: a reload goes straight to the travel pass.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Play as Guest', exact: true })).toBeVisible();
  await expect(intro).toHaveCount(0);
});

test('the wordmark works without motion and on a phone, and any key moves on', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const intro = page.locator('.intro');
  await expect(intro).toHaveAttribute('data-ink', 'static');
  await expect(page.getByRole('heading', { name: 'AI Werewolf', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enter the Village', exact: true })).toBeInViewport();
  await page.screenshot({ path: 'output/playwright/intro-390-static.png' });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Play as Guest', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Sign up', exact: true })).toBeInViewport();
});

test('keeping still puts the village lamps out, and only then the mist rises', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // Not the load event: a slow font host delays it past the arrival this test watches.
  await page.goto('/', { waitUntil: 'commit' });
  const night = page.locator('.intro-night');
  await expect(night).toHaveAttribute('data-night', 'clear');
  await page.mouse.move(300, 700);
  // Nobody moves: the lamps go out and the mist climbs. A movement lets it sink.
  await expect(night).toHaveAttribute('data-night', 'veiled', { timeout: 20_000 });
  await page.mouse.move(420, 660, { steps: 4 });
  await expect(night).toHaveAttribute('data-night', 'clear', { timeout: 6_000 });

  // Touching the moon brings the mist too, and leaving it lets the night clear.
  const moon = (await page.locator('.intro-moon').boundingBox())!;
  await page.mouse.move(moon.x + moon.width / 2, moon.y + moon.height / 2, { steps: 6 });
  await expect(night).toHaveAttribute('data-night', 'veiled', { timeout: 6_000 });
  await page.mouse.move(300, 700, { steps: 6 });
  await expect(night).toHaveAttribute('data-night', 'clear', { timeout: 6_000 });
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('a tap on the moon brings the mist, which sinks again by itself', async ({ page }) => {
    await page.goto('/', { waitUntil: 'commit' });
    const night = page.locator('.intro-night');
    await expect(night).toHaveAttribute('data-night', 'clear');
    const moon = (await page.locator('.intro-moon').boundingBox())!;
    await page.touchscreen.tap(moon.x + moon.width / 2, moon.y + moon.height / 2);
    await expect(night).toHaveAttribute('data-night', 'veiled', { timeout: 4_000 });
    await expect(night).toHaveAttribute('data-night', 'clear', { timeout: 6_000 });
  });
});
