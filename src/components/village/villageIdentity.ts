/**
 * The name the village shows for the player. Presentation only: a guest's
 * stored label ("Guest 48d6ca54"), id and everything sent to a server stay as
 * they are; the id remains visible as the handle.
 */
export const GUEST_DISPLAY_NAME = 'Wandering guest';

/** The visible handle: a signed-in "@name" only; a guest's raw id never shows. */
export const villageHandle = (isGuest: boolean, publicHandle: string): string =>
  !isGuest && /^@\S+$/.test(publicHandle) ? publicHandle : '';

export const villageDisplayName = (isGuest: boolean, publicName: string): string =>
  isGuest ? GUEST_DISPLAY_NAME : publicName;
