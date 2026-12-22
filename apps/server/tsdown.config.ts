import { defineConfig } from 'tsdown';

/** One file with everything inside, so the image needs no node_modules. */
export default defineConfig({
  entry: 'src/main.ts',
  platform: 'node',
  target: 'node24',
  dts: false,
  minify: false,
  deps: {
    alwaysBundle: [/.*/],
    // Optional native speedups of `ws`. It works without them and checks for itself.
    neverBundle: ['bufferutil', 'utf-8-validate'],
  },
});
