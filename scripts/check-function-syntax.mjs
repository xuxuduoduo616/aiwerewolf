#!/usr/bin/env node
/** Runs `node --check` on every Netlify Function and shared module; tsc does not read these files. */
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const FUNCTIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'netlify', 'functions');
const files = ['', '_shared'].flatMap(folder => readdirSync(path.join(FUNCTIONS, folder))
  .filter(name => name.endsWith('.cjs'))
  .map(name => path.join(FUNCTIONS, folder, name)));

const failed = files.filter(file => spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' }).status !== 0);
console.log(`Function syntax: ${files.length - failed.length} of ${files.length} files OK`);
if (files.length === 0 || failed.length > 0) process.exitCode = 1;
