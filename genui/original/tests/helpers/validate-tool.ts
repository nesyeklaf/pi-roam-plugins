/** The original suite's `validate_dsh_ui` tool over Pi Roam's `checkFence`: the same calls, the same report. */
import { checkFence } from '../../src/plugin/validate.ts'
import { validateGenuiChartSemantics } from '../../src/client/guard.ts'

export function createValidateDshUiTool() {
  return {
    name: 'validate_dsh_ui',
    execute: async (args: unknown): Promise<string> => {
      const spec = typeof args === 'object' && args !== null && 'spec' in args ? args.spec : undefined
      return checkFence(typeof spec === 'string' ? spec : spec === undefined ? '' : JSON.stringify(spec)).report
    },
  }
}

export const validateRenderableChartSemantics = validateGenuiChartSemantics
