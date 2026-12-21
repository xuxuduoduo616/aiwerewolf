import { expect, test, type Page } from '@playwright/test';
import { enterGuestLobby, villageStartButton } from './helpers/game';

const VILLAGE_HEADING = { name: 'Night falls. Close your eyes.', level: 1 } as const;

const place = (page: Page, name: 'Star Terrace' | 'Village Folk' | 'Your Lodging') =>
  page.getByRole('navigation', { name: 'Village places' }).getByRole('button', { name });

const expectVillage = async (page: Page) => {
  await expect(page.getByRole('heading', VILLAGE_HEADING)).toBeVisible();
  await expect(villageStartButton(page)).toBeVisible();
};

for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
  test(`first arrival at ${viewport.width}x${viewport.height}: no modal, Start Game above the fold`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await enterGuestLobby(page);
    // Nothing opens by itself: no guide, no dialog, no spotlight.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('[aria-modal="true"], .onboarding-panel, .onboarding-spotlight')).toHaveCount(0);
    await expect(villageStartButton(page)).toBeInViewport({ ratio: 1 });
    for (const name of ['Star Terrace', 'Village Folk', 'Your Lodging'] as const) {
      await expect(place(page, name)).toBeVisible();
    }
    await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
    await expect(page.getByText('Wandering guest').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    await page.screenshot({ path: `output/playwright/village-${viewport.width}.png` });
  });
}

test('each place opens from the village and Esc returns', async ({ page }) => {
  await enterGuestLobby(page);

  await place(page, 'Star Terrace').click();
  await expect(page.getByRole('heading', { name: 'Star Terrace', level: 1 })).toBeVisible();
  await page.keyboard.press('Escape');
  await expectVillage(page);

  await place(page, 'Village Folk').click();
  await expect(page.getByRole('heading', { name: 'Village Folk', level: 1 })).toBeVisible();
  await page.keyboard.press('Escape');
  await expectVillage(page);

  await place(page, 'Your Lodging').click();
  await expect(page.getByRole('heading', { name: 'Your Lodging', level: 1 })).toBeVisible();
  await page.keyboard.press('Escape');
  await expectVillage(page);
});

test('Village Folk shows whole 3:4 portraits, arrow keys switch roles, and How to play is a scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enterGuestLobby(page);
  await place(page, 'Village Folk').click();
  await expect(page.getByRole('heading', { name: 'Village Folk', level: 1 })).toBeVisible();

  const roles = page.getByRole('radiogroup', { name: 'Roles' });
  const checked = roles.getByRole('radio', { checked: true });
  const firstRole = (await checked.getAttribute('aria-label'))!;
  await expect(page.getByRole('heading', { name: firstRole, level: 2 })).toBeVisible();

  const portrait = page.locator('.folk__stage').getByRole('img', { name: `${firstRole} portrait` });
  await expect(portrait).toBeVisible();
  await expect.poll(() => portrait.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  const geometry = await portrait.evaluate((img: HTMLImageElement) => {
    const rect = img.getBoundingClientRect();
    const styles = [img, img.parentElement!].map(node => getComputedStyle(node));
    return {
      natural: img.naturalWidth / img.naturalHeight,
      rendered: rect.width / rect.height,
      objectFit: styles[0].objectFit,
      clipPaths: styles.map(style => style.clipPath),
      masks: styles.flatMap(style => [style.maskImage, style.webkitMaskImage]),
    };
  });
  expect(geometry.natural).toBeCloseTo(0.75, 2);
  expect(geometry.rendered).toBeCloseTo(0.75, 1);
  expect(geometry.objectFit).not.toBe('cover');
  for (const clip of geometry.clipPaths) expect(clip).toBe('none');
  for (const mask of geometry.masks) expect([undefined, 'none']).toContain(mask);

  // Arrow keys move along the strip and switch the shown role.
  await checked.focus();
  await page.keyboard.press('ArrowRight');
  const secondRole = (await roles.getByRole('radio', { checked: true }).getAttribute('aria-label'))!;
  expect(secondRole).not.toBe(firstRole);
  await expect(roles.getByRole('radio', { name: secondRole })).toBeFocused();
  await expect(page.getByRole('heading', { name: secondRole, level: 2 })).toBeVisible();
  await expect(page.locator('.folk__stage').getByRole('img', { name: `${secondRole} portrait` })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(roles.getByRole('radio', { name: firstRole })).toHaveAttribute('aria-checked', 'true');

  // The last scroll on the strip is the rules.
  await roles.getByRole('radio').last().click();
  await expect(page.locator('.folk__rules')).toBeVisible();
  await expect(page.locator('.folk__rules').getByRole('heading', { level: 2 })).toBeVisible();
  await page.screenshot({ path: 'output/playwright/village-folk-rules.png' });

  await page.getByRole('button', { name: 'Back to the village' }).click();
  await expectVillage(page);
});

test('Your Lodging has Records, Wardrobe, Daily seal and Letters tabs', async ({ page }) => {
  await enterGuestLobby(page);
  await place(page, 'Your Lodging').click();
  await expect(page.getByRole('heading', { name: 'Your Lodging', level: 1 })).toBeVisible();
  const tabs = page.getByRole('tablist', { name: 'Lodging sections' }).getByRole('tab');
  // Each tab is named by its word; the seal glyph beside it is decorative.
  await expect(tabs).toHaveCount(4);
  for (const [index, name] of ['Records', 'Wardrobe', 'Daily seal', 'Letters'].entries()) {
    await expect(tabs.nth(index)).toHaveAccessibleName(name);
  }
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
  for (const name of ['Wardrobe', 'Daily seal', 'Letters', 'Records']) {
    const tab = page.getByRole('tab', { name });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel', { name })).toBeVisible();
  }
  await page.getByRole('tab', { name: 'Letters' }).click();
  await expect(page.getByRole('tabpanel', { name: 'Letters' })).toContainText(/Sign in/);
  await page.getByRole('button', { name: 'Back to the village' }).click();
  await expectVillage(page);
});

test('the Menu drawer takes focus and hands it back to Menu', async ({ page }) => {
  await enterGuestLobby(page);
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  const drawer = page.getByRole('dialog', { name: 'Menu' });

  await menu.click();
  await expect(drawer).toBeVisible();
  const rows = drawer.getByRole('navigation', { name: 'Utility menu destinations' });
  await expect(rows.getByRole('button', { name: 'Settings', exact: true })).toBeFocused();
  for (const group of ['Settings', 'Notices', 'Help & account']) {
    await expect(drawer.getByRole('heading', { name: group, level: 3 })).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(menu).toBeFocused();

  await menu.click();
  await drawer.getByRole('button', { name: 'Close utility menu' }).click();
  await expect(drawer).toHaveCount(0);
  await expect(menu).toBeFocused();
});

test('text size, motion and village time settings apply to html and persist across reload', async ({ page }) => {
  await enterGuestLobby(page);
  const root = page.locator('html');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('navigation', { name: 'Utility menu destinations' })
    .getByRole('button', { name: 'Settings', exact: true }).click();

  await page.getByRole('radiogroup', { name: 'Text size' }).getByRole('radio', { name: 'Large', exact: true }).click();
  await expect(root).toHaveAttribute('data-text-size', 'large');
  await page.getByRole('radiogroup', { name: 'Motion' }).getByRole('radio', { name: 'Reduced', exact: true }).click();
  await expect(root).toHaveAttribute('data-motion', 'reduced');
  const time = page.getByRole('radiogroup', { name: 'Village time' });
  await expect(time.getByRole('radio', { name: 'Follow my clock' })).toBeVisible();
  await time.getByRole('radio', { name: 'Village Day' }).click();
  await expect(root).toHaveAttribute('data-village-time', 'day');

  await page.reload();
  await expect(root).toHaveAttribute('data-text-size', 'large');
  await expect(root).toHaveAttribute('data-motion', 'reduced');
  await expect(root).toHaveAttribute('data-village-time', 'day');

  // Back to the defaults: the attributes go away again.
  const guest = page.getByRole('button', { name: 'Play as Guest', exact: true });
  if (await guest.isVisible()) await guest.click();
  await expectVillage(page);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('navigation', { name: 'Utility menu destinations' })
    .getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('radiogroup', { name: 'Text size' }).getByRole('radio', { name: 'Standard', exact: true }).click();
  await expect(root).not.toHaveAttribute('data-text-size', /.*/);
  await page.getByRole('radiogroup', { name: 'Motion' }).getByRole('radio', { name: 'Follow system', exact: true }).click();
  await expect(root).not.toHaveAttribute('data-motion', /.*/);
});

test('the HUD day/night toggle flips the village and says what it will do', async ({ page }) => {
  await enterGuestLobby(page);
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-village-time', 'night');
  await page.getByRole('button', { name: 'Switch to day', exact: true }).click();
  await expect(root).toHaveAttribute('data-village-time', 'day');
  await expect(page.locator('.village-home')).toHaveAttribute('data-village-time', 'day');
  const toNight = page.getByRole('button', { name: 'Switch to night', exact: true });
  await expect(toNight).toBeVisible();
  await page.reload();
  await expect(root).toHaveAttribute('data-village-time', 'day');
  const guest = page.getByRole('button', { name: 'Play as Guest', exact: true });
  await expect(guest.or(toNight).first()).toBeVisible();
  if (await guest.isVisible()) await guest.click();
  await expect(toNight).toBeVisible();
  await toNight.click();
  await expect(root).toHaveAttribute('data-village-time', 'night');
});
