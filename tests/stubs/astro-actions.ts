/** Astro's own action runtime, without the generated client that only exists inside a build. */
export { ActionError, isInputError } from '../../node_modules/astro/dist/actions/runtime/client.js';
export {
  defineAction,
  getActionContext,
} from '../../node_modules/astro/dist/actions/runtime/server.js';
export type { ActionAPIContext } from '../../node_modules/astro/dist/actions/runtime/types.js';
