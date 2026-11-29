import { resolve } from 'node:path';

import type { ArchConfig } from '@hoshinotatsuya/arch-gates';
import { rules } from '@hoshinotatsuya/arch-gates/rules';

/**
 * The gates that packages of the family check in consumers, run on the package itself.
 * The "one file, one entity" allowances are a ratchet: `ARCH_UPDATE=1` only
 * lowers them to the fact; a new violator is added by editing the file by hand.
 */
const ARCH: ArchConfig = { root: resolve(__dirname, '..', '..') };

rules.oneDeclarationPerFile(ARCH, {
  allowlist: 'src/architecture/one-declaration-per-file.allowlist.json',
  minSample: 19,
});

rules.specsDoNotTimeWithWallClock(ARCH, {
  allowlist: 'src/architecture/wall-clock-in-specs.allowlist.json',
  minSample: 5,
});

rules.noEmptyDirectories(ARCH, { minVisited: 3 });

rules.typeCheckNotSuppressed(ARCH, { tsconfigs: { 'tsconfig.json': 24 } });

rules.noForbiddenScripts(ARCH, { scripts: ['Cyrillic'], allowFiles: ['README.ru.md'], minFiles: 150 });
