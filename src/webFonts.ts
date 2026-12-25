let declared: Promise<void> = Promise.resolve();

/**
 * Applies the web-font stylesheet that index.html preloads. A stylesheet link in
 * the HTML would hold back the first paint and the app itself until Google Fonts
 * answers; one added by script does not. Text shows in fallback faces until then.
 */
export const startWebFonts = (): void => {
  const preload = document.querySelector<HTMLLinkElement>('link[data-web-fonts]');
  if (!preload) return;
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = preload.href;
  declared = new Promise(resolve => {
    sheet.onload = () => resolve();
    sheet.onerror = () => resolve();
  });
  document.head.append(sheet);
};

/** Resolves once the font faces are declared (or the stylesheet failed). Canvas text must wait for it. */
export const webFontsDeclared = (): Promise<void> => declared;
