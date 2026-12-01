#!/usr/bin/env node
// 利用者向けの起動(npm start)。mise を使わずに動く(ADR-0002、ADR-0025)。
// Node.js の版を確かめてから残りを読み込む。古い Node.js でも、案内を出す前に構文の誤りで落ちないようにするため。
import { checkNodeVersion } from './lib/node-version.mjs';

const version = checkNodeVersion(process.version);
if (!version.ok) {
  console.error(version.message);
  process.exit(1);
}

const { main } = await import('./lib/main.mjs');
await main();
