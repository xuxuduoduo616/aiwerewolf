const MAX_RESPONSE_BYTES = 64 * 1024;
const invalidJson = () => new SyntaxError('invalid-json');

/**
 * Extract one complete JSON object from an expression response. Prose and
 * Markdown fences may surround the object. Nested structures stay inside
 * their top-level span, including when the outer structure is incomplete.
 */
export function parseProviderJsonObject(input) {
  if (typeof input !== 'string' || input.length > MAX_RESPONSE_BYTES ||
      new TextEncoder().encode(input).byteLength > MAX_RESPONSE_BYTES) {
    throw invalidJson();
  }

  const closers = [];
  let start = 0;
  let inString = false;
  let escaped = false;
  let inFence = false;
  let result;

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (closers.length === 0 && input.startsWith('```', index)) {
      inFence = !inFence;
      index += 2;
      continue;
    }
    if (character === '{' || character === '[') {
      if (closers.length === 0) start = index;
      closers.push(character === '{' ? '}' : ']');
      continue;
    }
    if (closers.length === 0) continue;
    if (character === '"') {
      inString = true;
      continue;
    }
    if (character !== '}' && character !== ']') continue;
    if (character !== closers.pop()) throw invalidJson();
    if (closers.length !== 0) continue;

    let value;
    try {
      value = JSON.parse(input.slice(start, index + 1));
    } catch {
      // Balanced, non-JSON prose such as "{context}" has no semantic value.
      continue;
    }
    if (Array.isArray(value) || result !== undefined) throw invalidJson();
    result = value;
  }

  if (closers.length || inFence || result === undefined) throw invalidJson();
  return result;
}
