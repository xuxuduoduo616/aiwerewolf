/**
 * Where the phase banner lands. Pure: it takes measured viewport pixels.
 *
 * With a round table it sits in the middle of the table, where nothing else is.
 * Every other layout (grid, panel in the centre, phones) has no such gap, so it
 * lies on the header band instead, clear of the seats, the panel and its timer.
 */
export interface Span { left: number; top: number; width: number; height: number }

export interface BannerSpot { x: number; y: number; width: number }

export interface BannerSpotInput {
  /** The table line through the seats' centres, or null when the seats are not in a ring. */
  table: Span | null;
  /** Widest seat card; half of it reaches into the table on each side. */
  seatWidth: number;
  header: Span;
  /** Right edge of the board and phase names. */
  summaryRight: number;
  /** Left edge of the role badge, or of the header's buttons without one. */
  controlsLeft: number;
}

/** Clear space kept on each side of the banner. */
export const BANNER_GAP = 8;
/** The narrowest table gap that holds the banner on two lines. */
export const TABLE_MIN_WIDTH = 220;
/** Below this the banner lies over the phase names (it repeats them), not beside them. */
export const HEADER_MIN_WIDTH = 132;

export const bannerSpot = ({ table, seatWidth, header, summaryRight, controlsLeft }: BannerSpotInput): BannerSpot => {
  if (table) {
    const width = table.width - seatWidth - BANNER_GAP * 4;
    if (width >= TABLE_MIN_WIDTH) {
      return { x: table.left + table.width / 2, y: table.top + table.height / 2, width };
    }
  }
  const beside = controlsLeft - summaryRight - BANNER_GAP * 2 >= HEADER_MIN_WIDTH;
  const left = (beside ? summaryRight : header.left) + BANNER_GAP;
  const right = controlsLeft - BANNER_GAP;
  return { x: (left + right) / 2, y: header.top + header.height / 2, width: right - left };
};

/** Reads the room as it is laid out now; null before the match view exists. */
export const measureBannerSpot = (): (BannerSpot & { place: 'table' | 'header' }) | null => {
  const header = document.querySelector('.game-room-header')?.getBoundingClientRect();
  const controls = document.querySelector('.game-room-header-controls')?.getBoundingClientRect();
  const badge = document.querySelector('.game-room-header .role-identity-badge')?.getBoundingClientRect();
  const names = document.querySelector('.game-room-phase-text')?.getBoundingClientRect();
  if (!header || !controls || !names) return null;
  const line = document.querySelector<HTMLElement>('.phase-stage[data-seats="ring"]');
  let table: Span | null = null;
  if (line) {
    const box = line.getBoundingClientRect();
    const px = (name: string) => Number.parseFloat(line.style.getPropertyValue(name));
    table = {
      left: box.left + line.clientLeft + px('--table-left'), top: box.top + line.clientTop + px('--table-top'),
      width: px('--table-width'), height: px('--table-height'),
    };
    if (!Object.values(table).every(Number.isFinite)) table = null;
  }
  const seatWidth = Math.max(0, ...Array.from(document.querySelectorAll<HTMLElement>('.game-player-seat'), seat => seat.offsetWidth));
  const spot = bannerSpot({ table, seatWidth, header, summaryRight: names.right, controlsLeft: badge?.left ?? controls.left });
  return { ...spot, place: table && spot.y !== header.top + header.height / 2 ? 'table' : 'header' };
};
