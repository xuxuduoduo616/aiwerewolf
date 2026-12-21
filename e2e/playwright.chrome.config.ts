import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import base from '../playwright.config';

/**
 * Same suite as ../playwright.config.ts, driven by the system Google Chrome
 * (`channel: 'chrome'`) for machines without Playwright's bundled browsers.
 *   CI=1 npx playwright test -c e2e/playwright.chrome.config.ts --project=smoke
 */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const servers = Array.isArray(base.webServer) ? base.webServer : base.webServer ? [base.webServer] : [];

export default defineConfig({
  ...base,
  testDir: path.join(repoRoot, 'e2e'),
  outputDir: path.join(repoRoot, 'test-results'),
  projects: (base.projects ?? []).map(project => ({
    ...project,
    testMatch: project.testMatch,
    use: { ...project.use, channel: 'chrome' },
  })),
  webServer: servers.map(server => ({ ...server, cwd: repoRoot })),
});
