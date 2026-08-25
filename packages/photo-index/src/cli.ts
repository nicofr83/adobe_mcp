import { runBuildContent } from './content/build.ts';
import { buildIndex } from './index/build.ts';

const command = process.argv[2];
switch (command) {
  case 'build':
    await buildIndex();
    break;
  case 'build-content':
    await runBuildContent({ force: process.argv.includes('--force') });
    break;
  default:
    process.stderr.write('usage: tsx src/cli.ts build | build-content [--force]\n');
    process.exit(2);
}
