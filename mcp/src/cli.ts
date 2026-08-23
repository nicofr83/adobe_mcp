import { buildIndex } from './index/build.ts';

const command = process.argv[2];
if (command !== 'build') {
  process.stderr.write('usage: tsx src/cli.ts build\n');
  process.exit(2);
}
await buildIndex();
