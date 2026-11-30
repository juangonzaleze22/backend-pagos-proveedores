import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { env } from '../config/env';

const MFA_PURPOSE = 'mfa';

function mfaChallengeSecret(): Buffer {
  return crypto
    .createHmac('sha256', env.JWT_SECRET)
    .update('mfa-challenge-v1')
    .digest();
}

/** Token temporal (10 min) que solo sirve para completar el segundo factor. */
export const generateMfaChallengeToken = (userId: number): string => {
  return jwt.sign({ sub: userId, purpose: MFA_PURPOSE }, mfaChallengeSecret(), {
    expiresIn: '10m',
  });
};

export const verifyMfaChallengeToken = (token: string): number => {
  try {
    const payload = jwt.verify(token, mfaChallengeSecret()) as any;
    if (payload?.purpose !== MFA_PURPOSE || typeof payload?.sub !== 'number') {
      throw new Error('Reto MFA inválido');
    }
    return payload.sub;
  } catch {
    throw new Error('Reto MFA inválido o expirado');
  }
};

export interface JwtPayload {
  userId: number;
  email: string;
  nombre: string;
  rolId: number;
  rolNombre: string;
  organizacionId: number | null;
}

export const generateToken = (payload: JwtPayload): string => {
  return jwt.sign(
    payload as object,
    env.JWT_SECRET,
    {
      expiresIn: env.JWT_EXPIRES_IN,
    } as jwt.SignOptions
  );
};

export const verifyToken = (token: string): JwtPayload => {
  try {
    return jwt.verify(token, env.JWT_SECRET as string) as JwtPayload;
  } catch (error) {
    throw new Error('Token inválido o expirado');
  }
};

