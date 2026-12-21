/**
 * Where things in the village painting land on screen.
 *
 * The backdrop shows the 2880×1620 lobby painting with `object-fit: cover`
 * around a focal point, and the WebGL layer draws it 1/0.988 larger about the
 * viewport centre (its edge overscan). The still image is scaled to match in
 * village.css, so one projection serves both. These helpers are pure so the
 * anchor layout can be tested without a DOM.
 */

export type ImagePoint = readonly [number, number];

export interface Size {
  width: number;
  height: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

/** The lobby painting (day and night share the composition). */
export const LOBBY_IMAGE: Size = { width: 2880, height: 1620 };

/** The shader samples `(uv - 0.5) * 0.988 + 0.5`: the painting shows 1/0.988 larger. */
export const BACKDROP_ZOOM = 1 / 0.988;

/** Anchors live in the painting only from this width up; below it the places sit on the paper sheet. */
export const ANCHOR_MIN_WIDTH = 768;

export type VillagePlaceId = 'terrace' | 'folk' | 'lodging';

/**
 * Painted buildings in image space (0..1), read off lobby-bg.webp:
 * the two-storey tiled hall at the top of the stone stairs, the middle cluster
 * of thatched houses, and the front thatched house with the veranda.
 */
export const VILLAGE_ANCHOR_POINTS: Record<VillagePlaceId, ImagePoint> = {
  terrace: [0.82, 0.55],
  folk: [0.6, 0.6],
  lodging: [0.9, 0.7],
};

/** The painted moon: centre in image space, radius as a fraction of the image width. */
export const LOBBY_MOON = { center: [0.69, 0.196] as ImagePoint, radius: 0.088 };

/** Per-axis scale of the cover fit, in the shader's terms (view uv per texture uv). */
const coverScale = (view: Size, image: Size) => {
  const viewAspect = view.width / Math.max(view.height, 1);
  const imageAspect = image.width / Math.max(image.height, 1);
  return viewAspect > imageAspect
    ? { x: 1, y: imageAspect / viewAspect }
    : { x: viewAspect / imageAspect, y: 1 };
};

/** Projects an image-space point to viewport pixels. */
export const projectImagePoint = (
  point: ImagePoint,
  view: Size,
  focal: ImagePoint,
  image: Size = LOBBY_IMAGE,
  zoom: number = BACKDROP_ZOOM,
): ScreenPoint => {
  const scale = coverScale(view, image);
  const axis = (t: number, f: number, s: number) => ((((t - f) / s + f) - 0.5) * zoom + 0.5);
  return {
    x: axis(point[0], focal[0], scale.x) * view.width,
    y: axis(point[1], focal[1], scale.y) * view.height,
  };
};

/** Width of the painting on screen, in pixels. */
export const paintedWidth = (view: Size, image: Size = LOBBY_IMAGE, zoom: number = BACKDROP_ZOOM): number =>
  (view.width / coverScale(view, image).x) * zoom;

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type AnchorAlign = 'center' | 'end';

export interface AnchorPlacement {
  id: VillagePlaceId;
  x: number;
  y: number;
  /** center: label centred above the lamp. end: label ends just right of the lamp. */
  align: AnchorAlign;
  visible: boolean;
}

export interface AnchorLayoutInput {
  view: Size;
  focal: ImagePoint;
  /** Right edge of the liubai column (H1, hook, Start Game). Labels stay right of it. */
  columnRight: number;
  /** Label box estimate. */
  label?: Size;
  /** Clear space kept at the screen edges and under the HUD row. */
  margin?: number;
  hudBottom?: number;
}

/** Gap between the lamp and the bottom of its label (village.css: --space-3). */
export const LABEL_LIFT = 12;
/** In `end` alignment the label runs past the lamp by this much (village.css: --space-5). */
const END_OVERHANG = 24;
const DEFAULT_LABEL: Size = { width: 184, height: 40 };

/** Most important first: a later label never pushes out an earlier one. */
const PRIORITY: readonly VillagePlaceId[] = ['terrace', 'lodging', 'folk'];

const labelRect = (x: number, y: number, align: AnchorAlign, label: Size): Rect => {
  const left = align === 'center' ? x - label.width / 2 : x + END_OVERHANG - label.width;
  const bottom = y - LABEL_LIFT;
  return { left, right: left + label.width, top: bottom - label.height, bottom };
};

const overlaps = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * Places the three lamps and decides which labels fit. A label is hidden when
 * the viewport is narrower than ANCHOR_MIN_WIDTH, when it would leave the
 * screen or slide under the HUD, cover the liubai column, or touch a label
 * placed before it.
 */
export const layoutVillageAnchors = ({
  view,
  focal,
  columnRight,
  label = DEFAULT_LABEL,
  margin = 24,
  hudBottom = 88,
}: AnchorLayoutInput): AnchorPlacement[] => {
  const placed: Rect[] = [];
  const byId = new Map<VillagePlaceId, AnchorPlacement>();
  for (const id of PRIORITY) {
    const { x, y } = projectImagePoint(VILLAGE_ANCHOR_POINTS[id], view, focal);
    const hidden = (align: AnchorAlign = 'center'): AnchorPlacement => ({ id, x, y, align, visible: false });
    if (view.width < ANCHOR_MIN_WIDTH) { byId.set(id, hidden()); continue; }
    const fits = (rect: Rect) =>
      rect.left >= Math.max(margin, columnRight + margin)
      && rect.right <= view.width - margin
      && rect.top >= hudBottom
      && y <= view.height - margin
      && !placed.some(other => overlaps(rect, other));
    const align = (['center', 'end'] as const).find(option => fits(labelRect(x, y, option, label)));
    if (!align) { byId.set(id, hidden()); continue; }
    placed.push(labelRect(x, y, align, label));
    byId.set(id, { id, x, y, align, visible: true });
  }
  return (['terrace', 'folk', 'lodging'] as const).map(id => byId.get(id)!);
};

/** Screen circle of the painted moon, for the day/night easter egg. */
export const moonHitArea = (view: Size, focal: ImagePoint) => {
  const { x, y } = projectImagePoint(LOBBY_MOON.center, view, focal);
  return { x, y, radius: LOBBY_MOON.radius * paintedWidth(view) };
};
