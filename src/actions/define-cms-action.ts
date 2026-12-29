import { ActionError, defineAction, type ActionAPIContext } from 'astro:actions';

import { getCurrentSession } from '@/features/auth/server/request';
import {
  can,
  type Permission,
  type ResourceArgs,
  type ScopedPermission,
} from '@/features/auth/shared/permissions';

import { guarded, requireEnvironment } from './auth/guards';

import type { Actor } from '@/features/auth/server/audit';
import type { z } from 'zod';

type Environment = ReturnType<typeof requireEnvironment>;

interface Tools extends Environment {
  /** Must reach the write, which checks it again in the transaction (`claimWithPermission`). */
  actor: Actor;
  /**
   * Checks again, from the database. After a write that claimed nothing, this tells somebody who
   * lost access meanwhile (it throws) from a target that was not eligible.
   */
  recheck: () => Promise<unknown>;
}

type Options<Schema extends z.ZodType, P extends Permission, Result> = {
  /** Names the action in logs. */
  step: string;
  accept?: 'form' | 'json';
  input: Schema;
  permission: P;
  handler: (input: z.output<Schema>, context: ActionAPIContext, tools: Tools) => Promise<Result>;
} & (P extends ScopedPermission
  ? { resource: (input: z.output<Schema>) => ResourceArgs<P>[0] }
  : { resource?: undefined });

const authorized = new WeakMap<object, Permission>();

/** The permission an action checks, or undefined when it was not made by `defineCmsAction`. */
export function permissionOf(action: object): Permission | undefined {
  return authorized.get(action);
}

/**
 * The way to define any action that is not public. The handler runs only for a signed-in person who
 * holds the permission, so an action cannot forget the check; a test refuses the ones that are
 * neither made here nor listed as public in `access.ts`.
 */
export function defineCmsAction<Schema extends z.ZodType, P extends Permission, Result>(
  options: Options<Schema, P, Result>
) {
  const { step, accept, input: schema, permission, handler } = options;
  const resourceOf = options.resource as
    ((input: z.output<Schema>) => ResourceArgs<P>[0]) | undefined;

  const run = (input: z.output<Schema>, context: ActionAPIContext) =>
    guarded(step, async () => {
      const environment = requireEnvironment(context);
      const resource = (resourceOf ? [resourceOf(input)] : []) as ResourceArgs<P>;
      const authorize = async () => {
        const current = await getCurrentSession(context);
        if (!current) throw new ActionError({ code: 'UNAUTHORIZED' });
        if (!can(current.user, permission, ...resource)) {
          throw new ActionError({ code: 'FORBIDDEN' });
        }
        return current.actor;
      };
      const actor = await authorize();
      return handler(input, context, { ...environment, actor, recheck: authorize });
    });

  const action = defineAction({ accept, input: schema, handler: run } as Parameters<
    typeof defineAction<Result, typeof accept, Schema>
  >[0]);
  authorized.set(action, permission);
  return action;
}
