import { renderLandscapePiece, type LandscapeRequest } from './inkLandscape';

/** Renders moon and mountain pixels off the main thread, so the intro animation never stutters. */
const scope = self as unknown as Worker;

scope.onmessage = (event: MessageEvent<LandscapeRequest>) => {
  const result = renderLandscapePiece(event.data);
  scope.postMessage(result, [result.buffer]);
};
