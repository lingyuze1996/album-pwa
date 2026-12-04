export type UserRole = 'admin' | 'readwrite' | 'readonly';

export const USER_ROLES: readonly UserRole[] = [
  'admin',
  'readwrite',
  'readonly',
] as const;

export function isUserRole(value: unknown): value is UserRole {
  return value === 'admin' || value === 'readwrite' || value === 'readonly';
}

export interface User {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  createdAt: number;
}

export interface Invite {
  code: string;
  createdBy: string;
  role: UserRole;
  maxUses: number;
  usesCount: number;
  expiresAt: number | null;
  createdAt: number;
}
