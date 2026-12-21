/**
 * The places inside Your Lodging, in display order. Routing, tabs, and the
 * `#/lodging/<section>` hash all read this list.
 *
 * To add a section (a story line or a daily survival run, say):
 * 1. Add `{ id: 'story', label: 'Story', glyph: '记' }` here: a short plain
 *    label and one seal glyph. Order here is tab order.
 * 2. TypeScript then requires `story` in App's `renderLodgingSections()`
 *    record; return the screen there. LodgingView, the tabs, the
 *    `#/lodging/story` route and `isLodgingSection` need no change.
 * 3. Only ship it when it works: no "coming soon" tabs (DESIGN.md §12).
 */
export const LODGING_SECTIONS = [
  { id: 'records', label: 'Records', glyph: '卷' },
  { id: 'wardrobe', label: 'Wardrobe', glyph: '衣' },
  { id: 'daily', label: 'Daily seal', glyph: '印' },
  { id: 'letters', label: 'Letters', glyph: '信' },
] as const;

export type LodgingSection = (typeof LODGING_SECTIONS)[number]['id'];

export interface LodgingSectionEntry {
  readonly id: LodgingSection;
  readonly label: string;
  readonly glyph: string;
}

export const DEFAULT_LODGING_SECTION: LodgingSection = 'records';

export const isLodgingSection = (value: unknown): value is LodgingSection =>
  LODGING_SECTIONS.some(section => section.id === value);
