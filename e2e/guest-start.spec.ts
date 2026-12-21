import { expect, test, type Locator } from '@playwright/test';
import {
  enterGuestLobby, openStarTerrace, startNinePlayerGame, startTwelvePlayerGame, terraceStartButton, watchProviderRequests,
} from './helpers/game';

test.describe('guest start', () => {
  test('a guest can start a 9-player match and sees the role reveal and night phase', async ({ page }) => {
    const providerRequests = watchProviderRequests(page);

    await enterGuestLobby(page);
    await startNinePlayerGame(page);

    await expect(page.getByText(/Your role: (Werewolf|Villager|Seer|Witch|Hunter|Idiot)/)).toBeVisible();

    const phaseLabel = page.locator('.game-room-phase-summary p');
    await expect
      .poll(async () => (await phaseLabel.innerText()).trim(), {
        timeout: 20_000,
        intervals: [100, 250, 500],
      })
      .toMatch(/^(Nightfall|Werewolves Hunt|Seer Checks|Witch Acts|Dawn Report|Day Discussion|Hunter Status|Exile Vote)$/);

    expect(providerRequests, 'the guest flow must not call external AI/TTS Functions').toEqual([]);
  });

  test('a guest can start a 12-player match and sees all twelve seats', async ({ page }) => {
    const providerRequests = watchProviderRequests(page);
    await enterGuestLobby(page);
    await startTwelvePlayerGame(page);
    await expect(page.getByText(/Your role: (Werewolf|Villager|Seer|Witch|Hunter|Idiot)/)).toBeVisible();
    await expect(page.locator('.game-player-seat')).toHaveCount(12);
    expect(providerRequests).toEqual([]);
  });

  test('the Star Terrace Back returns to the village', async ({ page }) => {
    await enterGuestLobby(page);
    await openStarTerrace(page);
    await page.getByRole('button', { name: 'Go back one step' }).click();
    await expect(page.getByRole('heading', { name: 'Night falls. Close your eyes.', level: 1 })).toBeVisible();
  });
});

test('the match intro holds keyboard focus until it closes', async ({ page }) => {
  await enterGuestLobby(page);
  await openStarTerrace(page);

  // Control the avatar preload so the ceremony stays visible long enough to
  // exercise keyboard focus even when its other assets are already cached.
  let releaseAvatars!: () => void;
  const avatarsReady = new Promise<void>(resolve => { releaseAvatars = resolve; });
  await page.route('**/assets/avatars/ai-*.webp', async route => {
    await avatarsReady;
    await route.abort();
  });
  try {
    await terraceStartButton(page).click();
    const intro = page.getByRole('dialog', { name: 'Match starting' });
    const skip = intro.getByRole('button', { name: 'Skip match intro' });
    await expect(skip).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(skip).toBeFocused();

    const exit = page.locator('.game-room [data-tour-target="game-exit"]');
    await exit.evaluate(button => (button as HTMLButtonElement).focus());
    await expect(skip).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(intro).toHaveCount(0);
    await expect(page.locator('.game-room-header')).toBeFocused();
    await exit.focus();
    await expect(exit).toBeFocused();
  } finally {
    releaseAvatars();
  }
});

test('desktop phase panel moves, resizes and docks without hiding the seats', async ({ page }) => {
  await page.setViewportSize({ width: 1380, height: 650 });
  await enterGuestLobby(page);
  await startTwelvePlayerGame(page);

  const board = page.getByRole('region', { name: 'Werewolf seats and action console' });
  const stage = board.locator('.phase-stage');
  const panel = stage.locator('.phase-panel');
  const grip = panel.getByRole('button', { name: 'Move phase panel' });
  await panel.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Resume' })).toBeVisible();
  await expect(panel).toHaveCSS('background-color', 'rgba(5, 5, 5, 0.9)');
  await expect(panel).toHaveCSS('opacity', '1');

  const opacityButton = panel.getByRole('button', { name: /Phase panel opacity/ });
  await expect(opacityButton).toHaveText('90%');
  await opacityButton.click();
  const opacitySlider = panel.getByRole('slider', { name: 'Panel opacity' });
  await opacitySlider.press('Home');
  await expect(opacityButton).toHaveText('50%');
  await expect(panel).toHaveCSS('background-color', 'rgba(5, 5, 5, 0.5)');
  await opacitySlider.press('End');
  await expect(opacityButton).toHaveText('100%');
  await expect(panel).toHaveCSS('background-color', 'rgb(5, 5, 5)');
  await expect(panel).toHaveCSS('opacity', '1');
  await opacitySlider.press('Escape');
  await expect(opacitySlider).toBeHidden();
  await expect(opacityButton).toBeFocused();

  await page.getByRole('button', { name: 'Enter fullscreen' }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === document.documentElement)).toBe(true);
  const drag = async (control: Locator, target: { x: number; y: number }) => {
    const at = (await control.boundingBox())!;
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x, target.y, { steps: 12 });
    await page.mouse.up();
  };

  // Every desktop table starts with the panel docked right, so its inner (west) edge resizes it.
  await expect(stage).toHaveAttribute('data-phase-layout', 'right');
  const inside = (await board.boundingBox())!;
  const initial = (await panel.boundingBox())!;
  const handle = panel.locator('.phase-panel-resize[data-edge="w"]');
  const corner = (await handle.boundingBox())!;
  await drag(handle, { x: corner.x + corner.width / 2 + 115, y: corner.y + corner.height / 2 });
  await expect(stage).toHaveAttribute('data-phase-layout', 'right');
  const resized = (await panel.boundingBox())!;
  expect(resized.width).toBeLessThan(initial.width - 60);
  // Dragging the grip away from the edge undocks the panel; a second drag moves it.
  await drag(grip, { x: inside.x + 220, y: inside.y + 80 });
  await expect(stage).toHaveAttribute('data-phase-layout', 'floating');
  const undocked = (await panel.boundingBox())!;
  const gripBox = (await grip.boundingBox())!;
  await drag(grip, { x: gripBox.x + gripBox.width / 2 + 45, y: gripBox.y + gripBox.height / 2 });
  await expect(stage).toHaveAttribute('data-phase-layout', 'floating');
  const relocated = (await panel.boundingBox())!;
  expect(relocated.x).toBeGreaterThan(undocked.x + 20);

  await grip.press('Shift+ArrowUp');
  expect((await panel.boundingBox())!.height).toBeLessThan(relocated.height);

  await drag(grip, { x: inside.x + inside.width - 10, y: inside.y + 100 });
  await expect(stage).toHaveAttribute('data-phase-layout', 'right');
  let panelBox = (await panel.boundingBox())!;
  for (const seat of await stage.locator('.game-player-seat button').all()) {
    const rect = (await seat.boundingBox())!;
    expect(rect.x + rect.width).toBeLessThanOrEqual(panelBox.x);
  }

  await drag(grip, { x: inside.x + 12, y: inside.y + 100 });
  await expect(stage).toHaveAttribute('data-phase-layout', 'left');
  panelBox = (await panel.boundingBox())!;
  for (const seat of await stage.locator('.game-player-seat button').all()) {
    const rect = (await seat.boundingBox())!;
    expect(rect.x).toBeGreaterThanOrEqual(panelBox.x + panelBox.width);
  }

  await drag(grip, { x: inside.x + inside.width / 2, y: inside.y + inside.height - 8 });
  await expect(stage).toHaveAttribute('data-phase-layout', 'bottom');
  panelBox = (await panel.boundingBox())!;
  for (const seat of await stage.locator('.game-player-seat button').all()) {
    const rect = (await seat.boundingBox())!;
    expect(rect.y + rect.height).toBeLessThanOrEqual(panelBox.y);
  }
  await expect.poll(() => board.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
  await board.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect.poll(() => board.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await expect(panel.getByRole('button', { name: 'Resume' })).toBeInViewport();
  await panel.getByRole('button', { name: 'Reset phase panel layout' }).click();
  await expect(stage).toHaveAttribute('data-phase-layout', 'right');
  await expect(opacityButton).toHaveText('100%');

  await page.getByRole('button', { name: 'Exit fullscreen' }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBe(null);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(grip).toBeHidden();
  await expect(panel.getByRole('button', { name: 'Resume' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
