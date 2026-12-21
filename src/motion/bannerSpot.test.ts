import { describe, expect, it } from 'vitest';
import { BANNER_GAP, bannerSpot } from './bannerSpot';

const header = { left: 0, top: 0, width: 1100, height: 80 };

describe('bannerSpot', () => {
  it('centres on the round table, between the cards at its sides', () => {
    const table = { left: 95, top: 185, width: 512, height: 594 };
    const spot = bannerSpot({ table, seatWidth: 108, header, summaryRight: 180, controlsLeft: 904 });
    expect(spot).toEqual({ x: 351, y: 482, width: 512 - 108 - BANNER_GAP * 4 });
  });

  it('lies between the names and the buttons of the header without a table', () => {
    const spot = bannerSpot({ table: null, seatWidth: 108, header, summaryRight: 180, controlsLeft: 904 });
    expect(spot.y).toBe(40);
    expect(spot.x - spot.width / 2).toBeGreaterThan(180);
    expect(spot.x + spot.width / 2).toBeLessThan(904);
  });

  it('takes the place of the phase names on a phone, clear of the buttons and the seats', () => {
    const spot = bannerSpot({
      table: null, seatWidth: 116, header: { left: 0, top: 0, width: 390, height: 72 }, summaryRight: 176, controlsLeft: 206,
    });
    expect(spot.x - spot.width / 2).toBeGreaterThanOrEqual(0);
    expect(spot.x + spot.width / 2).toBeLessThan(206);
    expect(spot.y).toBe(36);
  });

  it('falls back to the header when the table is too tight to hold it', () => {
    const table = { left: 60, top: 160, width: 330, height: 400 };
    expect(bannerSpot({ table, seatWidth: 108, header, summaryRight: 180, controlsLeft: 904 }).y).toBe(40);
  });
});
