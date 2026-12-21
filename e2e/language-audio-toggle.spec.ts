import { expect, test, type Page } from '@playwright/test';
import { enterGuestLobby, startNinePlayerGame, leaveGameToLobby, villageStartButton, watchProviderRequests } from './helpers/game';

const LANGUAGE_STORAGE_KEY = 'werewolf_display_language';
const AUDIO_PREFS_KEY = 'werewolf_audio_prefs';

/** The match header's Sound button and the popover it controls. */
const openSound = async (page: Page) => {
  const sound = page.getByRole('button', { name: 'Sound', exact: true });
  const group = page.getByRole('group', { name: 'Audio settings' });
  if (!(await group.isVisible())) await sound.click();
  await expect(sound).toHaveAttribute('aria-expanded', 'true');
  await expect(group).toBeVisible();
  return { sound, group };
};

test.describe('language and audio toggles', () => {
  test('Settings switches the AI speech language and the match Sound popover toggles AI voice', async ({ page }) => {
    const providerRequests = watchProviderRequests(page);

    await enterGuestLobby(page);

    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByRole('navigation', { name: 'Utility menu destinations' })
      .getByRole('button', { name: 'Settings', exact: true }).click();

    const englishToggle = page.getByRole('button', { name: 'AI speech language: English' });
    await expect(englishToggle).toBeVisible();
    await englishToggle.click();

    await expect(page.getByRole('button', { name: 'AI speech language: Chinese' })).toBeVisible();
    await expect
      .poll(() => page.evaluate(key => localStorage.getItem(key), LANGUAGE_STORAGE_KEY))
      .toBe('zh');

    await page.getByRole('button', { name: 'Return to utility menu' }).click();
    await page.getByRole('button', { name: 'Close utility menu' }).click();
    await expect(villageStartButton(page)).toBeVisible();

    await startNinePlayerGame(page);

    await openSound(page);
    const voiceToggle = page.getByRole('button', { name: 'Toggle AI voice' });
    await expect(voiceToggle).toHaveAttribute('aria-pressed', 'true');
    await voiceToggle.click();
    await expect(voiceToggle).toHaveAttribute('aria-pressed', 'false');
    await expect
      .poll(() => page.evaluate(key => {
        const raw = localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as { enabled?: boolean }).enabled : null;
      }, AUDIO_PREFS_KEY))
      .toBe(false);

    expect(providerRequests, 'the settings/audio flow must not call external AI/TTS Functions').toEqual([]);
  });
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
  { width: 720, height: 450 },
  { width: 320, height: 568 },
]) {
  test(`labeled in-match audio in the Sound popover at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const providerRequests = watchProviderRequests(page);
    await enterGuestLobby(page);
    await startNinePlayerGame(page);

    // No forced in-match guide: the room stays live and the match runs.
    await expect(page.locator('.onboarding-spotlight, .onboarding-panel')).toHaveCount(0);
    await expect(page.locator('.game-room')).not.toHaveAttribute('inert');
    await expect(page.locator('.game-pause-button')).toHaveText('Pause');

    const { sound, group } = await openSound(page);
    if (viewport.width === 1440) await page.screenshot({ path: `output/playwright/game-sound-${viewport.width}.png` });
    const volume = group.getByRole('slider', { name: 'Volume', exact: true });
    const rate = group.getByRole('slider', { name: 'Speech rate', exact: true });
    await volume.fill('0.5');
    await volume.press('ArrowRight');
    await expect(volume).toHaveValue('0.55');
    await expect(page.locator('[data-tour-target="game-volume"]')).toContainText('55%');
    await rate.fill('1.5');
    await rate.press('ArrowLeft');
    await expect(rate).toHaveValue('1.4');
    await expect(page.locator('[data-tour-target="game-rate"]')).toContainText('1.4×');
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}'), AUDIO_PREFS_KEY))
      .toMatchObject({ volume: 0.55, rate: 1.4 });
    const mute = group.getByRole('button', { name: 'Mute or unmute' });
    await mute.click();
    await expect(mute).toHaveAttribute('aria-pressed', 'true');
    await expect(mute).toContainText('Muted');
    await mute.click();
    await expect(mute).toHaveAttribute('aria-pressed', 'false');

    const geometry = await group.evaluate(element => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }));
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.width);
    for (const locator of [volume, rate, group.getByRole('button', { name: 'Toggle AI voice' }), mute]) {
      const box = (await locator.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      // DESIGN.md §2/§11: --hit-min (40px) is the smallest touch target.
      expect(box.height).toBeGreaterThanOrEqual(40);
    }
    await page.screenshot({ path: `output/playwright/game-controls-${viewport.width}.png` });

    // Esc closes the popover and hands focus back to Sound.
    await mute.focus();
    await page.keyboard.press('Escape');
    await expect(group).toBeHidden();
    await expect(sound).toHaveAttribute('aria-expanded', 'false');
    await expect(sound).toBeFocused();

    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Resume', exact: true }).click();

    const exit = page.getByRole('button', { name: 'exit the game', exact: true });
    await expect(exit.locator('svg')).toHaveClass(/lucide-log-out/);
    await exit.click();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.locator('.game-room')).toBeVisible();
    await leaveGameToLobby(page);
    await startNinePlayerGame(page);
    await expect(page.locator('.onboarding-spotlight, .onboarding-panel')).toHaveCount(0);
    if (viewport.width === 1440) {
      await page.reload();
      await page.getByRole('button', { name: 'Play as Guest', exact: true }).click();
      await startNinePlayerGame(page);
      await openSound(page);
      await expect(volume).toHaveValue('0.55');
      await expect(rate).toHaveValue('1.4');
    }
    expect(providerRequests).toEqual([]);
  });
}
