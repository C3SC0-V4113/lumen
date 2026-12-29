import {
  acceptInvitation,
  createInvitation,
  createPasswordReset,
  resetPassword,
} from './auth/links';
import { signIn, signOut } from './auth/session';

export const server = {
  auth: {
    signIn,
    signOut,
    acceptInvitation,
    resetPassword,
    createInvitation,
    createPasswordReset,
  },
};
