import { NextFunction, Request, Response } from 'express';
import { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { AppRole, getOrCreateUser } from '../db/users.ts';

export interface DbUser {
  id: string;
  uid: string | null;
  email: string;
  fullName: string;
  role: AppRole;
  active: boolean;
}

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  dbUser?: DbUser;
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบก่อนใช้งาน' });
  }

  const token = authHeader.split('Bearer ')[1];
  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    if (!decodedToken.email) {
      return res.status(401).json({ error: 'ไม่พบอีเมลในบัญชีผู้ใช้' });
    }
    const dbUser = await getOrCreateUser(decodedToken.uid, decodedToken.email, decodedToken.name);
    if (!dbUser.active) {
      return res.status(403).json({ error: 'บัญชีผู้ใช้ถูกระงับการใช้งาน กรุณาติดต่อแอดมิน' });
    }
    req.firebaseUser = decodedToken;
    req.dbUser = dbUser;
    next();
  } catch (error) {
    console.error('Auth verification failed:', error);
    return res.status(401).json({ error: 'เซสชันหมดอายุหรือไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่' });
  }
};

export const requireRoles = (allowedRoles: AppRole[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.dbUser) {
      return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบก่อนใช้งาน' });
    }
    if (!allowedRoles.includes(req.dbUser.role)) {
      return res.status(403).json({
        error: `สิทธิ์ไม่เพียงพอ สำหรับการดำเนินการนี้ (${req.dbUser.role})`,
      });
    }
    next();
  };
};
