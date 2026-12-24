// A hoisted Vitest otherwise uses the SDK's jsdom (31), not this renderer suite's jsdom (25).
// Scope resolution to these test forks, never to the page tests or the running plugin.
import { registerHooks } from 'node:module'
const url = import.meta.resolve('jsdom')
registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'jsdom' ? { url, shortCircuit: true } : next(specifier, context)
  },
})
