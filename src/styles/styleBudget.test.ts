/**
 * Style budget: a ratchet that holds the codebase to DESIGN.md.
 *
 * Lower a baseline when you reduce it; never raise it.
 *
 * Scope: index.css, src/** /*.css and non-test src/** /*.tsx. src/styles/tokens.css
 * is the one place raw values belong, so it is not measured. Comments are
 * ignored. Every metric must stay at or below its baseline.
 *
 * Counted: every hex and rgb()/hsl() literal (occurrences, not distinct
 * colours), every backdrop-filter, !important and Tailwind arbitrary colour,
 * every inline style={{ }} that sets more than custom properties, and the
 * number of distinct literal border-radius, font-size and z-index values
 * (CSS, inline styles, Tailwind classes). Token expressions (var(--…)) and 0
 * are free, so moving code onto tokens only ever lowers the numbers.
 *
 * Zero-tolerance zone: files under src/ui/ and any path containing /village/
 * (the new screens) may not hold hex colours, rgb()/hsl() literals,
 * !important or backdrop-filter; inline style={{ }} may only set CSS custom
 * properties ({ '--name': value }); border-radius and font-size must come from
 * var(--…) (or be 0), with no length literals and no Tailwind rounded-* or
 * text-<size> classes.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** Measured 2026-12-18 on the Contract A lane (base c2cb781 plus design-system foundation);
 *  lowered by lanes L1a (village), L1b, L2 (entry scene), L3 (folk, lodging), L4 (terrace, game room) and merged at the minimum of each;
 *  lowered by lane CLEAN (dead legacy CSS removed, token pass) and lane FIX-ART (game room on tokens, onboarding CSS gone);
 *  lowered by lane FINAL (vote results and ink marks on tokens, dead match intro gone). */
const BASELINE = {
  hexColors: 181,
  rgbLiterals: 153,
  distinctRadii: 14,
  distinctFontSizes: 25,
  backdropFilters: 0,
  importants: 31,
  inlineStyles: 6,
  distinctZIndexes: 14,
  tailwindArbitraryColors: 0,
} as const;

type Metric = keyof typeof BASELINE;

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TOKENS = 'src/styles/tokens.css';

interface Source { path: string; kind: 'css' | 'tsx'; code: string }

const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const full = join(dir, entry.name);
  if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name.startsWith('.') ? [] : walk(full);
  return [full];
});

const stripComments = (code: string, kind: Source['kind']): string => {
  const noBlocks = code.replace(/\/\*[\s\S]*?\*\//g, ' ');
  return kind === 'tsx' ? noBlocks.replace(/^\s*\/\/.*$/gm, ' ') : noBlocks;
};

const loadSources = (): Source[] => {
  const paths = [join(ROOT, 'index.css'), ...walk(join(ROOT, 'src'))];
  return paths.flatMap(full => {
    const path = relative(ROOT, full).split(sep).join('/');
    const kind = path.endsWith('.css') ? 'css' : path.endsWith('.tsx') && !/\.test\.tsx$/.test(path) ? 'tsx' : null;
    if (!kind || path === TOKENS) return [];
    return [{ path, kind, code: stripComments(readFileSync(full, 'utf8'), kind) }];
  });
};

const HEX = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi;
const RGB = /\b(?:rgba?|hsla?)\(\s*[\d.]/g;
const BACKDROP = /backdrop-filter|backdropFilter|backdrop-blur/g;
const IMPORTANT = /!important/g;
const INLINE_STYLE = /style=\{\{/g;
const TW_ARBITRARY_COLOR = /-\[#/g;

const CSS_RADIUS = /(?:^|[;{\s])(?:-webkit-)?border(?:-[a-z]+)*-radius\s*:\s*([^;}]+)/g;
const CSS_FONT_SIZE = /(?:^|[;{\s])font-size\s*:\s*([^;}]+)/g;
const CSS_Z = /(?:^|[;{\s])z-index\s*:\s*([^;}]+)/g;
const JS_RADIUS = /\bborderRadius\s*:\s*([^,}\n]+)/g;
const JS_FONT_SIZE = /\bfontSize\s*:\s*([^,}\n]+)/g;
const JS_Z = /\bzIndex\s*:\s*([^,}\n]+)/g;
const TW_RADIUS = /(?<=["'`\s{])rounded(?:-[\w./%[\]-]+)?(?=["'`\s}])/g;
const TW_FONT_SIZE = /(?<=["'`\s{])text-(?:xs|sm|base|lg|[2-9]?xl|\[(?:\d|clamp|calc|min|max)[^\]]*\])(?=["'`\s}])/g;
const TW_Z = /(?<=["'`\s{])-?z-(?:\d+|auto|\[[^\]]+\])(?=["'`\s}])/g;

const count = (code: string, pattern: RegExp) => (code.match(pattern) ?? []).length;
const normalize = (value: string) => value.trim().replace(/^['"`]|['"`]$/g, '').replace(/\s+/g, ' ').toLowerCase();
const captures = (code: string, pattern: RegExp) => Array.from(code.matchAll(pattern), match => normalize(match[1]));
const classes = (code: string, pattern: RegExp) => Array.from(code.matchAll(pattern), match => `tw:${match[0]}`);

const radiusValues = (source: Source) => source.kind === 'css'
  ? captures(source.code, CSS_RADIUS)
  : [...captures(source.code, JS_RADIUS), ...classes(source.code, TW_RADIUS)];
const fontSizeValues = (source: Source) => source.kind === 'css'
  ? captures(source.code, CSS_FONT_SIZE)
  : [...captures(source.code, JS_FONT_SIZE), ...classes(source.code, TW_FONT_SIZE)];
const zValues = (source: Source) => source.kind === 'css'
  ? captures(source.code, CSS_Z)
  : [...captures(source.code, JS_Z), ...classes(source.code, TW_Z)];

const measure = (sources: Source[]): Record<Metric, number> => {
  const sum = (fn: (source: Source) => number) => sources.reduce((total, source) => total + fn(source), 0);
  // Token expressions (var(--…), or 0) are free: adopting tokens never costs budget.
  const distinct = (fn: (source: Source) => string[]) => new Set(sources.flatMap(fn).filter(v => !tokenValue(v))).size;
  return {
    hexColors: sum(s => count(s.code, HEX)),
    rgbLiterals: sum(s => count(s.code, RGB)),
    distinctRadii: distinct(radiusValues),
    distinctFontSizes: distinct(fontSizeValues),
    backdropFilters: sum(s => count(s.code, BACKDROP)),
    importants: sum(s => count(s.code, IMPORTANT)),
    inlineStyles: sum(s => (s.kind === 'tsx'
      ? inlineStyleObjects(s.code).filter(body => !setsOnlyCustomProperties(body)).length
      : 0)),
    distinctZIndexes: distinct(zValues),
    tailwindArbitraryColors: sum(s => count(s.code, TW_ARBITRARY_COLOR)),
  };
};

/** The object literal of every style={{ … }} in a TSX file. */
const inlineStyleObjects = (code: string): string[] => {
  const objects: string[] = [];
  for (const match of code.matchAll(INLINE_STYLE)) {
    const start = (match.index ?? 0) + 'style={'.length;
    let depth = 0;
    for (let i = start; i < code.length; i += 1) {
      if (code[i] === '{') depth += 1;
      else if (code[i] === '}' && --depth === 0) { objects.push(code.slice(start + 1, i)); break; }
    }
  }
  return objects;
};

/** True when a style object only sets custom properties: { '--a': x, '--b': y }. */
const setsOnlyCustomProperties = (body: string): boolean => {
  const entries: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of body) {
    if ('([{'.includes(char)) depth += 1;
    if (')]}'.includes(char)) depth -= 1;
    if (char === ',' && depth === 0) { entries.push(current); current = ''; } else current += char;
  }
  entries.push(current);
  const props = entries.map(entry => entry.trim()).filter(Boolean);
  return props.length > 0 && props.every(entry => /^(['"])--[\w-]+\1\s*:/.test(entry));
};

const LENGTH_LITERAL = /\d(?:px|rem|em|%|vw|vh|vmin|vmax|dvh|svh|ch|ex|pt|cqi|cqw|cqh)\b|\d%/;
const tokenValue = (value: string) => value === '0' || (/var\(--/.test(value) && !LENGTH_LITERAL.test(value));
const inZone = (path: string) => path.startsWith('src/ui/') || `/${path}`.includes('/village/');

const zoneViolations = (source: Source): string[] => {
  const problems: string[] = [];
  const flag = (label: string, n: number) => { if (n > 0) problems.push(`${source.path}: ${n} × ${label}`); };
  flag('hex colour', count(source.code, HEX));
  flag('rgb()/hsl() literal', count(source.code, RGB));
  flag('!important', count(source.code, IMPORTANT));
  flag('backdrop-filter', count(source.code, BACKDROP));
  if (source.kind === 'tsx') {
    for (const body of inlineStyleObjects(source.code)) {
      if (!setsOnlyCustomProperties(body)) problems.push(`${source.path}: inline style sets more than custom properties: {${body.trim()}}`);
    }
  }
  for (const value of [...radiusValues(source), ...fontSizeValues(source)]) {
    if (value.startsWith('tw:') || !tokenValue(value)) problems.push(`${source.path}: literal radius/font-size "${value}"`);
  }
  return problems;
};

describe('style budget', () => {
  const sources = loadSources();

  it('scans the stylesheets and components', () => {
    expect(sources.some(s => s.path === 'index.css')).toBe(true);
    expect(sources.some(s => s.path === 'src/ui/ui.css')).toBe(true);
    expect(sources.some(s => s.path === TOKENS)).toBe(false);
    expect(sources.some(s => s.path.endsWith('.test.tsx'))).toBe(false);
  });

  it('never rises above the baseline (lower the baseline when you reduce a number)', () => {
    const actual = measure(sources);
    const over = (Object.keys(BASELINE) as Metric[])
      .filter(metric => actual[metric] > BASELINE[metric])
      .map(metric => `${metric}: ${actual[metric]} > baseline ${BASELINE[metric]}`);
    expect(over, `Style budget exceeded. Use tokens from src/styles/tokens.css instead.\n${JSON.stringify(actual)}`).toEqual([]);
  });

  it('holds src/ui and village screens at zero', () => {
    const zone = sources.filter(source => inZone(source.path));
    expect(zone.some(source => source.path === 'src/ui/ui.css')).toBe(true);
    expect(zone.flatMap(zoneViolations)).toEqual([]);
  });

  it('charges nothing for token values or custom-property-only inline styles', () => {
    const tokenOnly: Source[] = [
      { path: 'src/village/Hud.css', kind: 'css', code: '.a { z-index: var(--z-curtain); font-size: var(--fs-h1); border-radius: var(--radius-cut); } .b { border-radius: 0; }' },
      { path: 'src/village/Hud.tsx', kind: 'tsx', code: `<i style={{ '--x': left, '--y': top } as React.CSSProperties} />` },
    ];
    const { distinctRadii, distinctFontSizes, distinctZIndexes, inlineStyles } = measure(tokenOnly);
    expect({ distinctRadii, distinctFontSizes, distinctZIndexes, inlineStyles })
      .toEqual({ distinctRadii: 0, distinctFontSizes: 0, distinctZIndexes: 0, inlineStyles: 0 });
    const literal = measure([{ path: 'src/a.css', kind: 'css', code: '.a { z-index: 1000; font-size: 13px; border-radius: 8px; }' }]);
    expect([literal.distinctZIndexes, literal.distinctFontSizes, literal.distinctRadii]).toEqual([1, 1, 1]);
  });

  it('allows only custom properties in zone inline styles', () => {
    const ok = `<figure style={{ '--scroll-width': width } as React.CSSProperties}>`;
    const bad = `<div style={{ '--x': 1, color: 'red' }}>`;
    expect(inlineStyleObjects(ok).every(setsOnlyCustomProperties)).toBe(true);
    expect(inlineStyleObjects(bad).every(setsOnlyCustomProperties)).toBe(false);
  });

  it('flags literal colours, radii and sizes in a zone file', () => {
    const problems = zoneViolations({
      path: 'src/village/Example.css',
      kind: 'css',
      code: '.a { color: #fff; background: rgba(0,0,0,.5); border-radius: 8px; font-size: var(--fs-ui); } .b { font-size: 14px !important; }',
    });
    expect(problems.join('\n')).toMatch(/hex colour/);
    expect(problems.join('\n')).toMatch(/rgb\(\)\/hsl\(\) literal/);
    expect(problems.join('\n')).toMatch(/!important/);
    expect(problems.join('\n')).toMatch(/literal radius\/font-size "8px"/);
    expect(problems.join('\n')).toMatch(/literal radius\/font-size "14px !important"/);
    expect(problems.join('\n')).not.toMatch(/var\(--fs-ui\)/);
  });
});
