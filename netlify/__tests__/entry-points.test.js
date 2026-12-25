import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const FUNCTIONS = fileURLToPath(new URL('../functions/', import.meta.url));
// These answer every request with a fixed refusal and use no platform service.
const LAMBDA_V1 = ['payment-escrow.cjs', 'supabase-admin.cjs'];
const files = readdirSync(FUNCTIONS).filter(name => name.endsWith('.cjs'));

/**
 * Netlify's bundler picks the runtime from the source text. A `handler` export,
 * or a default export it cannot recognise, silently deploys a function as Lambda
 * v1: no Request, no waitUntil, and no strongly consistent Blobs reads.
 */
describe('function entry points', () => {
  it('covers every function', () => {
    expect(files).toHaveLength(14);
    expect(files).toEqual(expect.arrayContaining(LAMBDA_V1));
  });

  it.each(files.filter(name => !LAMBDA_V1.includes(name)))('%s deploys as Functions v2', (name) => {
    const exported = require(FUNCTIONS + name);
    expect(typeof exported.default).toBe('function');
    expect(exported).not.toHaveProperty('handler');
    // The bundler recognises a function, or a call to a plain name, but not `exports.default = helpers.create(...)`.
    expect(readFileSync(FUNCTIONS + name, 'utf8')).toMatch(/^exports\.default = (?:\w+\(\w+\);|(?:async )?\([\w, ]*\) =>)/m);
  });

  it.each(LAMBDA_V1)('%s stays a fixed Lambda v1 refusal', (name) => {
    expect(typeof require(FUNCTIONS + name).handler).toBe('function');
  });
});
