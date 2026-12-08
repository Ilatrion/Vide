import path from 'node:path';
import {bundle} from '@remotion/bundler';
await bundle({entryPoint:'src/remotion.tsx',outDir:path.resolve('desktop-stage/remotion-bundle')});
