import type { locales, UserRole } from '@/db/enums';

/**
 * How far a role holds a permission: everywhere, on the person's own profile, or on the Spanish
 * side only.
 */
type Scope = 'any' | 'own' | 'spanish';

/** The only place that says what a role may do. A pair that is not here is refused. */
const grants = {
  'cms.access': { admin: 'any', editor: 'any', translator: 'any', contributor: 'any' },
  'content.view': { admin: 'any', editor: 'any', translator: 'any' },
  'content.edit': { admin: 'any', editor: 'any', translator: 'spanish' },
  'content.publish': { admin: 'any', editor: 'any' },
  'content.publishWithoutReview': { admin: 'any' },
  'profile.edit': { admin: 'any', editor: 'any', translator: 'spanish', contributor: 'own' },
  'profile.approve': { admin: 'any', editor: 'any' },
  'media.manage': { admin: 'any', editor: 'any' },
  'people.manage': { admin: 'any' },
  'settings.manage': { admin: 'any' },
} as const satisfies Record<string, Partial<Record<UserRole, Scope>>>;

type Locale = (typeof locales)[number];

/** What a decision needs to know besides the role, for the permissions that depend on it. */
interface Resources {
  'content.edit': { locale: Locale };
  'profile.edit': { locale: Locale; memberId: string };
}

export type Permission = keyof typeof grants;
export type ScopedPermission = keyof Resources;
export type ResourceOf<P extends Permission> = P extends ScopedPermission
  ? Resources[P]
  : undefined;
/** Leaving the resource out of a scoped permission is a type error. */
export type ResourceArgs<P extends Permission> = P extends ScopedPermission
  ? [resource: Resources[P]]
  : [];

/** The role alone cannot say which profile is somebody's own. */
export interface Subject {
  role: UserRole;
  teamMemberId: string | null;
}

export const permissions = Object.keys(grants) as Permission[];

export function scopeOf(role: UserRole, permission: Permission): Scope | null {
  if (!Object.hasOwn(grants, permission)) return null;
  const roles: Partial<Record<UserRole, Scope>> = grants[permission];
  return Object.hasOwn(roles, role) ? (roles[role] ?? null) : null;
}

/** Whether the person may do this, to this resource. Anything not granted is refused. */
export function can<P extends Permission>(
  { role, teamMemberId }: Subject,
  permission: P,
  ...[resource]: ResourceArgs<P>
): boolean {
  const target: { locale?: Locale; memberId?: string } = resource ?? {};
  switch (scopeOf(role, permission)) {
    case 'any':
      return true;
    case 'spanish':
      return target.locale === 'es';
    case 'own':
      return teamMemberId !== null && target.memberId === teamMemberId;
    default:
      return false;
  }
}

/** Whether the role holds the permission on anything at all. For menus, never to allow a change. */
export function canSomewhere(role: UserRole, permission: Permission): boolean {
  return scopeOf(role, permission) !== null;
}
