import { describe, expect, it } from 'vitest';

import { userRoles, type UserRole } from '@/db/enums';
import {
  can,
  canSomewhere,
  permissions,
  type Permission,
  type Subject,
} from '@/features/auth/shared/permissions';

const everyone = [...userRoles];
/** Written out by hand on purpose: a change to the matrix must be made here too. */
const expected: Record<Permission, UserRole[]> = {
  'cms.access': everyone,
  'content.view': ['admin', 'editor', 'translator'],
  'content.edit': ['admin', 'editor', 'translator'],
  'content.publish': ['admin', 'editor'],
  'content.publishWithoutReview': ['admin'],
  'profile.edit': everyone,
  'profile.approve': ['admin', 'editor'],
  'media.manage': ['admin', 'editor'],
  'people.manage': ['admin'],
  'settings.manage': ['admin'],
};

const person = (role: UserRole, teamMemberId: string | null = null): Subject => ({
  role,
  teamMemberId,
});
/** What untyped code could ask. */
const ask = can as (subject: Subject, permission: string, resource?: object) => boolean;

describe('permission matrix', () => {
  it('lists every permission', () => {
    expect([...permissions].sort()).toEqual(Object.keys(expected).sort());
  });

  it.each(permissions.flatMap((permission) => userRoles.map((role) => ({ permission, role }))))(
    '$role, $permission',
    ({ permission, role }) => {
      expect(canSomewhere(role, permission)).toBe(expected[permission].includes(role));
    }
  );

  it.each([
    ['admin', true, true],
    ['editor', true, true],
    ['translator', false, true],
    ['contributor', false, false],
  ] as const)('%s edits content in English: %s, in Spanish: %s', (role, english, spanish) => {
    expect(can(person(role), 'content.edit', { locale: 'en' })).toBe(english);
    expect(can(person(role), 'content.edit', { locale: 'es' })).toBe(spanish);
  });

  it('lets contributors edit their own profile only', () => {
    const kai = person('contributor', 'kai');
    expect(can(kai, 'profile.edit', { locale: 'en', memberId: 'kai' })).toBe(true);
    expect(can(kai, 'profile.edit', { locale: 'es', memberId: 'kai' })).toBe(true);
    expect(can(kai, 'profile.edit', { locale: 'en', memberId: 'pau' })).toBe(false);
    expect(can(person('contributor'), 'profile.edit', { locale: 'en', memberId: 'kai' })).toBe(
      false
    );
  });

  it('keeps translators on the Spanish side of profiles, even of their own', () => {
    const kai = person('translator', 'kai');
    expect(can(kai, 'profile.edit', { locale: 'es', memberId: 'pau' })).toBe(true);
    expect(can(kai, 'profile.edit', { locale: 'en', memberId: 'kai' })).toBe(false);
  });

  it('refuses what it does not know', () => {
    expect(ask(person('admin'), 'site.delete')).toBe(false);
    expect(ask(person('admin'), 'toString')).toBe(false);
    expect(ask(person('constructor' as UserRole), 'cms.access')).toBe(false);
    expect(ask(person('translator'), 'content.edit')).toBe(false);
    expect(ask(person('contributor'), 'profile.edit')).toBe(false);
  });
});
