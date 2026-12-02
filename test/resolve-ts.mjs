/**
 * Let `node --test` follow the extensionless relative imports the app uses.
 *
 * Next's bundler resolves `./sheet` to `./sheet.ts`; Node's ESM loader does
 * not. Rather than rewrite production imports to suit the test runner, this
 * hook teaches the runner the bundler's rule - so the tests exercise the same
 * files the app ships, unmodified.
 */
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

const HAS_EXTENSION = /\.[cm]?[jt]sx?$/;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('.') && !HAS_EXTENSION.test(specifier) && context.parentURL) {
      const base = new URL(specifier, context.parentURL);
      for (const ext of ['.ts', '.tsx', '.js', '.mjs']) {
        const candidate = new URL(base.href + ext);
        if (existsSync(fileURLToPath(candidate))) {
          return nextResolve(candidate.href, context);
        }
      }
    }
    return nextResolve(specifier, context);
  },
});
