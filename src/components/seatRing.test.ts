import { describe, expect, it } from 'vitest';
import { layoutSeatRing, seatColumns, type Box, type SeatRing } from './seatRing';

const card = { width: 108, height: 135 };
const area = (width: number, height: number): Box => ({ left: 14, top: 14, width, height });
const cards = (ring: SeatRing, size = card) => ring.seats.map(({ x, y }) => ({
  left: x - size.width / 2, right: x + size.width / 2, top: y - size.height / 2, bottom: y + size.height / 2,
}));
const touching = (ring: SeatRing, size = card) => {
  const boxes = cards(ring, size);
  return boxes.flatMap((a, i) => boxes.slice(i + 1).filter(b => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
};

describe('seat ring beside the docked panel', () => {
  it.each([
    ['nine seats at 1440x900', 9, area(655, 744), card],
    ['nine seats at 1280x720', 9, area(555, 584), card],
    ['twelve seats at 1440x900', 12, area(655, 744), card],
    ['nine revealed, taller cards', 9, area(655, 744), { width: 108, height: 160 }],
  ])('seats %s round one table, clear of each other and the edge', (_, count, box, size) => {
    const ring = layoutSeatRing(count, box, size)!;
    expect(ring).not.toBeNull();
    expect(ring.seats).toHaveLength(count);
    expect(touching(ring, size)).toEqual([]);
    for (const seat of cards(ring, size)) {
      expect(seat.left).toBeGreaterThanOrEqual(box.left);
      expect(seat.top).toBeGreaterThanOrEqual(box.top);
      expect(seat.right).toBeLessThanOrEqual(box.left + box.width);
      expect(seat.bottom).toBeLessThanOrEqual(box.top + box.height);
    }
  });

  it('starts with seat 1 at the top centre and runs clockwise, mirrored left and right', () => {
    const box = area(655, 744);
    for (const count of [9, 12]) {
      const { seats } = layoutSeatRing(count, box, card)!;
      const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      expect(seats[0].x).toBeCloseTo(middle.x);
      expect(seats[0].y).toBe(Math.min(...seats.map(seat => seat.y)));
      const turns = seats.map(seat => (Math.atan2(seat.y - middle.y, seat.x - middle.x) + Math.PI / 2 + 2 * Math.PI + 1e-9) % (2 * Math.PI));
      expect(turns).toEqual([...turns].sort((a, b) => a - b));
      expect(seats[1].x - middle.x).toBeCloseTo(middle.x - seats[count - 1].x);
      expect(seats[1].y).toBeCloseTo(seats[count - 1].y);
    }
  });

  it('gives up, for the grid, when the cards cannot clear each other', () => {
    expect(layoutSeatRing(9, area(334, 632), card)).toBeNull();
    expect(layoutSeatRing(12, area(555, 584), card)).toBeNull();
    expect(layoutSeatRing(9, area(0, 0), card)).toBeNull();
  });

  it('grids twelve seats four across where whole cards fit, else three across', () => {
    expect(seatColumns(12, 530, 108, 14)).toBe(4);
    expect(seatColumns(12, 334, 108, 14)).toBe(3);
    expect(seatColumns(9, 530, 108, 14)).toBe(3);
  });
});
