import type { DecodedIdToken } from 'firebase-admin/auth';
import type { NextFunction, Request, Response } from 'express';

export type AuthenticatedIdentity = {
  uid: string;
  email: string;
  emailVerified: boolean;
};

export interface AuthVerifier {
  verifyIdToken(token: string): Promise<AuthenticatedIdentity>;
}

export async function authenticateBearer(
  authorization: string | undefined,
  verifier: AuthVerifier,
  expectedWorkspaceEmail: string,
): Promise<AuthenticatedIdentity> {
  if (!authorization) throw new Error('Missing Authorization bearer token.');
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  if (!match) throw new Error('Authorization must use Bearer token format.');
  const identity = await verifier.verifyIdToken(match[1]);
  if (!identity.emailVerified || identity.email.toLowerCase() !== expectedWorkspaceEmail.toLowerCase()) {
    throw new Error('Unauthorized workspace account.');
  }
  return identity;
}

export function createFirebaseAdminAuthVerifier(auth: { verifyIdToken(token: string, checkRevoked?: boolean): Promise<DecodedIdToken> }): AuthVerifier {
  return {
    async verifyIdToken(token) {
      const decoded = await auth.verifyIdToken(token, true);
      if (!decoded.email) throw new Error('Verified token does not contain an email.');
      return { uid: decoded.uid, email: decoded.email, emailVerified: decoded.email_verified === true };
    },
  };
}

export function createProtectedRouteMiddleware(verifier: AuthVerifier, expectedWorkspaceEmail: string) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.locals.identity = await authenticateBearer(req.header('authorization'), verifier, expectedWorkspaceEmail);
      next();
    } catch (error) {
      res.status(401).json({ success: false, error: error instanceof Error ? error.message : 'Unauthorized.' });
    }
  };
}
