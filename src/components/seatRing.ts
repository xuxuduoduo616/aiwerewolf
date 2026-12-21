/**
 * Where the seats sit round the table when the phase panel is docked beside
 * them. Pure: it takes measured pixels, so the ring or the plain grid follows
 * from the space there is, not from a list of viewports.
 */
export interface Box { left: number; top: number; width: number; height: number }
export interface Point { x: number; y: number }
export interface SeatRing {
  /** Card centres, clockwise from seat 1 at the top, in the area's own coordinates. */
  seats: Point[];
  /** The table line through the card centres. */
  table: Box;
}

/** Clear space between cards: number badges overhang and a speaking seat swells. */
export const SEAT_GAP = 12;
const TOP = -Math.PI / 2;
const STEP = Math.PI / 720;
/** 2 is an ellipse; more squares its shoulders, which seats more cards in the same area. */
const ROUNDNESS = [2, 2.4, 2.8, 3.2] as const;

/**
 * Lays `count` cards on the largest round table inside `area`, or returns null
 * when two cards would touch; the caller then
 * falls back to the grid. An ellipse comes first, then slightly squarer tables.
 */
export const layoutSeatRing = (
  count: number, area: Box, card: { width: number; height: number },
): SeatRing | null => {
  for (const roundness of ROUNDNESS) {
    const ring = layoutOnTable(roundness, count, area, card);
    if (ring) return ring;
  }
  return null;
};

/** The fallback grid's columns: four where a big table's cards fit whole, for fewer, roomier rows. */
export const seatColumns = (count: number, width: number, cardWidth: number, gap: number): number =>
  (count > 9 && width >= cardWidth * 4 + gap * 3 ? 4 : 3);

/** Even angles first; where they crowd the long sides, cards spaced evenly by their own size. */
const layoutOnTable = (
  roundness: number, count: number, area: Box, card: { width: number; height: number },
): SeatRing | null => {
  const rx = (area.width - card.width - SEAT_GAP) / 2;
  const ry = (area.height - card.height - SEAT_GAP) / 2;
  if (count < 3 || rx <= 0 || ry <= 0) return null;
  const cx = area.left + area.width / 2;
  const cy = area.top + area.height / 2;
  const bend = (value: number): number => Math.sign(value) * Math.abs(value) ** (2 / roundness);
  const at = (angle: number): Point => ({ x: cx + rx * bend(Math.cos(angle)), y: cy + ry * bend(Math.sin(angle)) });
  // 1 means two cards just clear each other with the gap, side by side or stacked.
  const apart = (a: Point, b: Point): number =>
    Math.max(Math.abs(a.x - b.x) / (card.width + SEAT_GAP), Math.abs(a.y - b.y) / (card.height + SEAT_GAP));
  const fits = (angles: readonly number[]): boolean => {
    const points = angles.map(at);
    return points.every((point, index) => {
      return points.slice(index + 1).every(other => apart(point, other) >= 1);
    });
  };
  // Walk clockwise, dropping a card each time it is `spacing` clear of the last.
  const walk = (spacing: number, steps: number): number[] => {
    const angles = [TOP];
    for (let angle = TOP + STEP; angles.length <= steps && angle <= TOP + 4 * Math.PI; angle += STEP) {
      if (apart(at(angles[angles.length - 1]), at(angle)) >= spacing) angles.push(angle);
    }
    return angles;
  };

  const even = Array.from({ length: count }, (_, index) => TOP + (2 * Math.PI * index) / count);
  let angles = even;
  if (!fits(even)) {
    // The widest spacing that still brings the last step back to seat 1.
    let low = 0;
    let high = 4;
    for (let round = 0; round < 24; round += 1) {
      const middle = (low + high) / 2;
      const steps = walk(middle, count);
      if (steps.length > count && steps[count] <= TOP + 2 * Math.PI) low = middle;
      else high = middle;
    }
    // Mirror the right side, so rounding never leaves the table lopsided.
    const right = walk(low, count).slice(0, Math.floor(count / 2) + 1);
    angles = Array.from({ length: count }, (_, index) => {
      if (index * 2 === count) return TOP + Math.PI;
      return index * 2 < count ? right[index] : 2 * TOP + 2 * Math.PI - right[count - index];
    });
    if (!fits(angles)) return null;
  }
  return { seats: angles.map(at), table: { left: cx - rx, top: cy - ry, width: rx * 2, height: ry * 2 } };
};
