export type UserRole = 'admin' | 'member';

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
  maxUses: number;
  usesCount: number;
  expiresAt: number | null;
  createdAt: number;
}
