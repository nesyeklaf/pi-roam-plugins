import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// The React Elanor and Pi Roam run on: the renderer must pass on that one, not on a second copy beside it.
const elanor = createRequire(import.meta.resolve('@earendil-works/elanor-markdown/react'))
const react = dirname(elanor.resolve('react/package.json'))
const reactDom = dirname(elanor.resolve('react-dom/package.json'))

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  resolve: {
    alias: [
      // Its ES build: the CommonJS one would bring the React beside it.
      { find: /^@testing-library\/react$/, replacement: fileURLToPath(import.meta.resolve('@testing-library/react/dist/@testing-library/react.esm.js')).replaceAll('\\', '/') },
      { find: /^react$/, replacement: `${react}/index.js` },
      { find: /^react\/jsx-runtime$/, replacement: `${react}/jsx-runtime.js` },
      { find: /^react\/jsx-dev-runtime$/, replacement: `${react}/jsx-dev-runtime.js` },
      { find: /^react-dom$/, replacement: `${reactDom}/index.js` },
      { find: /^react-dom\/client$/, replacement: `${reactDom}/client.js` },
      { find: /^react-dom\/test-utils$/, replacement: `${reactDom}/test-utils.js` },
    ],
  },
  test: {
    environment: 'jsdom',
    testTimeout: 20_000,
    setupFiles: ['tests/setup.ts'],
    include: ['tests/**/*.spec.{ts,tsx}'],
    pool: 'forks',
    poolOptions: { forks: { execArgv: ['--no-experimental-webstorage', '--import', new URL('./tests/resolve-jsdom.mjs', import.meta.url).href] } },
    server: { deps: { inline: [/@earendil-works\/elanor/, /@base-ui/, /@testing-library/, /@floating-ui/, /\/shiki\//] } },
  },
})
