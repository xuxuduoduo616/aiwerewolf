import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  advanceToHumanSpeech,
  advanceToVoting,
  chooseTerraceRadio,
  enterGuestLobby,
  openStarTerrace,
  skipMatchIntro,
  terraceStartButton,
} from './helpers/game';

/**
 * The guide is non-forced: nothing opens by itself, the "Guided first night"
 * switch on the Star Terrace decides whether quiet coach marks show in the
 * match, and a mark sits in the panel's flow without covering its control.
 */

const NO_FORCED_GUIDE = '[aria-modal="true"], .onboarding-panel, .onboarding-spotlight';

const guidedSwitch = (page: Page) => page.getByRole('switch', { name: 'Guided first night' });
const hint = (page: Page) => page.getByRole('group', { name: 'Hint' });

const expectNoAutoGuide = async (page: Page) => {
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator(NO_FORCED_GUIDE)).toHaveCount(0);
};

const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The control's centre is the control itself (or inside it), not a hint over it. */
const expectUncovered = async (page: Page, control: Locator) => {
  const box = (await control.boundingBox())!;
  const hit = await control.evaluate((node, point) => {
    const top = document.elementFromPoint(point.x, point.y);
    return Boolean(top && (node === top || node.contains(top)));
  }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  expect(hit, 'the hint must not cover the control it points at').toBe(true);
};

test('no guide opens by itself anywhere a guest goes', async ({ page }) => {
  await enterGuestLobby(page);
  await expectNoAutoGuide(page);

  for (const place of ['Village Folk', 'Your Lodging'] as const) {
    await page.getByRole('navigation', { name: 'Village places' }).getByRole('button', { name: place }).click();
    await expect(page.getByRole('heading', { name: place, level: 1 })).toBeVisible();
    await expectNoAutoGuide(page);
    await page.keyboard.press('Escape');
  }

  await openStarTerrace(page);
  await expectNoAutoGuide(page);
  // Guided off: the match runs with no mark and no dimming.
  await guidedSwitch(page).click();
  await expect(guidedSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await terraceStartButton(page).click();
  await expect(page.locator('.game-room')).toBeVisible();
  await skipMatchIntro(page);
  await expect(page.getByText('Your role:')).toBeVisible();
  await expectNoAutoGuide(page);
  await expect(page.locator('.game-room')).not.toHaveAttribute('inert');
  await expect(page.locator('.coach-mark')).toHaveCount(0);
  await expect(page.locator('.game-pause-button')).toHaveText('Pause');
});

test('the Guided first night switch is on for a fresh guest and remembers a change', async ({ page }) => {
  await enterGuestLobby(page);
  await openStarTerrace(page);
  const toggle = guidedSwitch(page);
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(toggle).toHaveAccessibleDescription('Short hints during your first match. You can turn them off at any time.');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  const stored = await page.evaluate(() => Object.entries(localStorage)
    .filter(([key]) => key.startsWith('aiwerewolf:guided-night:v1:'))
    .map(([, value]) => value));
  expect(stored).toEqual(['off']);

  await page.getByRole('button', { name: 'Go back one step' }).click();
  await openStarTerrace(page);
  await expect(guidedSwitch(page)).toHaveAttribute('aria-checked', 'false');
});

test('a hint appears at the role reveal, never blocks its controls, and Turn off hints removes it', async ({ page }) => {
  await enterGuestLobby(page);
  await openStarTerrace(page);
  await expect(guidedSwitch(page)).toHaveAttribute('aria-checked', 'true');
  await terraceStartButton(page).click();
  await expect(page.locator('.game-room')).toBeVisible();
  // Hints wait for the match intro; none is shown over it.
  await skipMatchIntro(page);
  // Read the phase now: a quiet role's night can end during the checks below.
  const phaseLabel = page.locator('.game-room-phase-summary p');
  const firstPhase = (await phaseLabel.innerText()).trim();

  const mark = hint(page);
  await expect(mark).toBeVisible();
  await expect(mark).toHaveAttribute('data-coach', 'role');
  await expect(page.locator('.coach-mark')).toHaveCount(1);
  // Non-modal: no backdrop, room stays interactive, focus is not taken.
  await expectNoAutoGuide(page);
  await expect(page.locator('.game-room')).not.toHaveAttribute('inert');
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.coach-mark')))).toBe(false);
  await expect(page.locator('[aria-live="polite"]').filter({ hasText: (await mark.locator('.coach-mark__text').innerText()).trim() })).toHaveCount(1);

  // The mark sits beside the role box and the action area, never on them.
  const markBox = (await mark.boundingBox())!;
  for (const target of ['game-role', 'game-actions']) {
    const control = page.locator(`[data-tour-target="${target}"]`);
    if (!(await control.isVisible())) continue;
    const box = await control.boundingBox();
    if (box && box.height > 0) expect(overlaps(markBox, box), `hint vs ${target}`).toBe(false);
  }
  await expectUncovered(page, page.locator('[data-tour-target="game-role"]'));
  await page.screenshot({ path: 'output/playwright/guide-role-hint.png' });

  await mark.getByRole('button', { name: 'Turn off hints' }).click();
  await expect(page.locator('.coach-mark')).toHaveCount(0);

  // Off for the rest of the match: play the night (any role) into the day,
  // where the night, pack and speak marks would otherwise have shown.
  await advanceToHumanSpeech(page);
  await expect(phaseLabel).not.toHaveText(firstPhase);
  await expect(page.locator('.coach-mark')).toHaveCount(0);
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) test(`the night hint for a Werewolf leaves KILL in view and clickable at ${viewport.width}x${viewport.height}`, async ({ page }) => {
  await page.setViewportSize(viewport);
  // Identity Fisher–Yates deal: the guest (seat 1) is a werewolf.
  await page.addInitScript(() => { Math.random = () => 0.9999; });
  await enterGuestLobby(page);
  await openStarTerrace(page);
  await terraceStartButton(page).click();
  await expect(page.locator('.game-room')).toBeVisible();
  await skipMatchIntro(page);
  await expect(page.getByText('Your role: Werewolf')).toBeVisible();

  // The role mark holds through the hunt until the player touches a seat;
  // then the night mark takes its place above the action buttons.
  await expect(page.locator('.coach-mark[data-coach="role"]')).toBeVisible();
  const kill = page.getByRole('button', { name: 'KILL', exact: true });
  await expect(kill).toBeVisible();
  const seats = page.locator('.game-player-seat button');
  const total = await seats.count();
  for (let index = 1; index < total; index += 1) {
    const seat = seats.nth(index);
    if ((await seat.locator('[aria-label="Werewolf teammate"]').count()) > 0) continue;
    await seat.click();
    if (await kill.isEnabled()) break;
  }
  await expect(kill).toBeEnabled();
  const night = page.locator('.coach-mark[data-coach="night"]');
  await expect(night).toBeVisible();
  await expect(page.locator('.coach-mark')).toHaveCount(1);
  expect(overlaps((await night.boundingBox())!, (await kill.boundingBox())!), 'night hint vs KILL').toBe(false);
  // No scrolling by the test: the control the hint points at must be reachable as laid out.
  await expectUncovered(page, kill);
  await page.screenshot({ path: `output/playwright/guide-night-hint-${viewport.width}.png` });

  // The kill goes through with the hint on screen, and the hint leaves with the moment.
  await kill.click();
  await expect(night).toHaveCount(0);
});

/**
 * Every point the player needs during the vote, as laid out right now (no
 * scrolling by the test): each living seat's centre, the timer's centre, and
 * the VOTE button's centre and four corners. Returns one line per point that
 * something else covers, naming what was hit instead.
 */
const blockedVotePoints = (page: Page) => page.evaluate(() => {
  const describe = (node: Element | null) => {
    if (!node) return 'nothing (outside the viewport)';
    const label = (el: Element) => [el.tagName.toLowerCase(), ...(el.getAttribute('class') ?? '').trim().split(/\s+/).filter(Boolean)].join('.');
    const owner = node.closest('button, .game-player-seat, .coach-mark, .phase-panel');
    return owner && owner !== node ? `${label(node)} in ${label(owner)}` : label(node);
  };
  const blocked: string[] = [];
  const check = (name: string, target: Element, x: number, y: number) => {
    const hit = document.elementFromPoint(x, y);
    if (!hit || !target.contains(hit)) blocked.push(`${name} at ${Math.round(x)},${Math.round(y)} hits ${describe(hit)}`);
  };
  const centre = (name: string, target: Element) => {
    const box = target.getBoundingClientRect();
    check(name, target, box.x + box.width / 2, box.y + box.height / 2);
  };

  let living = 0;
  document.querySelectorAll('.game-player-seat').forEach((seat, index) => {
    const card = seat.querySelector(':scope > button');
    if (!card) { blocked.push(`seat ${index + 1} has no card`); return; }
    if (card.querySelector('.game-seat-card__out')) return;
    living += 1;
    centre(`seat ${index + 1}`, card);
  });
  if (living < 2) blocked.push(`only ${living} living seats found`);

  const timers = document.querySelectorAll('.phase-panel .timer-pill');
  if (timers.length === 1) centre('timer', timers[0]);
  else blocked.push(`${timers.length} timers shown`);

  const vote = document.querySelector('.phase-panel button.action-button[aria-label="VOTE"]');
  if (!vote) { blocked.push('no VOTE button'); return blocked; }
  centre('VOTE centre', vote);
  const box = vote.getBoundingClientRect();
  const inset = 4; // inside the button's cut corners
  check('VOTE top left', vote, box.left + inset, box.top + inset);
  check('VOTE top right', vote, box.right - inset, box.top + inset);
  check('VOTE bottom left', vote, box.left + inset, box.bottom - inset);
  check('VOTE bottom right', vote, box.right - inset, box.bottom - inset);
  return blocked;
});

for (const { seats, table } of [{ seats: 9, table: /9-Player Standard/ }, { seats: 12, table: /12-Player Standard/ }]) {
  test(`guided vote with ${seats} seats keeps every living seat, the timer and VOTE reachable at 1280x720`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    // A fixed sample: the guest is a role that survives night 1 and may vote.
    await page.addInitScript(() => { Math.random = () => 0.45; });
    await enterGuestLobby(page);
    await openStarTerrace(page);
    await chooseTerraceRadio(page.getByRole('radio', { name: table }));
    await expect(guidedSwitch(page)).toHaveAttribute('aria-checked', 'true');
    await terraceStartButton(page).click();
    await expect(page.locator('.game-room')).toBeVisible();
    await skipMatchIntro(page);
    await expect(page.locator('.game-player-seat')).toHaveCount(seats);

    await expect(advanceToHumanSpeech(page)).resolves.toBe('human');
    await page.locator('[data-speech-input-row] input').fill('I will compare the evidence before I vote.');
    await page.getByRole('button', { name: 'Send speech' }).click();
    await expect(advanceToVoting(page)).resolves.toBe('voting');

    // The tallest panel is the one that matters: the vote hint is showing.
    await expect(page.locator('.coach-mark[data-coach="vote"]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'VOTE', exact: true })).toBeVisible();
    // Polled so the layout may settle; well inside the 10 s vote.
    await expect.poll(() => blockedVotePoints(page), { timeout: 4_000, intervals: [100, 200] }).toEqual([]);
  });
}

test('How to play opens Village Folk on the rules scroll from the terrace and the menu', async ({ page }) => {
  await enterGuestLobby(page);
  await openStarTerrace(page);
  await page.locator('.terrace__header').getByRole('button', { name: 'How to play', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Village Folk', level: 1 })).toBeVisible();
  await expect(page.locator('.folk__rules')).toBeVisible();
  await page.keyboard.press('Escape');

  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const help = page.getByRole('dialog', { name: 'Menu' }).getByRole('region', { name: 'Help & account' });
  const firstRow = help.getByRole('button').first();
  await expect(firstRow).toHaveAccessibleName(/How to play/);
  await firstRow.click();
  await expect(page.getByRole('heading', { name: 'Village Folk', level: 1 })).toBeVisible();
  await expect(page.locator('.folk__rules')).toBeVisible();
});
