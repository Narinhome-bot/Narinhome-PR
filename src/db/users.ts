import { eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { users } from './schema.ts';

export type AppRole = 'foreman' | 'manager' | 'purchaser' | 'executive' | 'admin';

export const ROLE_LABELS: Record<AppRole, string> = {
  foreman: 'โฟร์แมน',
  manager: 'ผู้จัดการโครงการ',
  purchaser: 'จัดซื้อ',
  executive: 'ผู้บริหาร',
  admin: 'แอดมิน',
};

export async function getOrCreateUser(uid: string, email: string, name?: string) {
  try {
    const normalizedEmail = email.trim().toLowerCase();

    // 1. Check if user already exists by uid
    const byUid = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (byUid.length > 0) {
      if (byUid[0].email !== normalizedEmail) {
        const updated = await db
          .update(users)
          .set({ email: normalizedEmail, updatedAt: new Date() })
          .where(eq(users.id, byUid[0].id))
          .returning();
        return updated[0];
      }
      return byUid[0];
    }

    // 2. Check if admin pre-registered this email before first login
    const byEmail = await db.select().from(users).where(eq(users.email, normalizedEmail)).limit(1);
    if (byEmail.length > 0) {
      const linked = await db
        .update(users)
        .set({
          uid,
          fullName: byEmail[0].fullName || name || normalizedEmail.split('@')[0],
          updatedAt: new Date(),
        })
        .where(eq(users.id, byEmail[0].id))
        .returning();
      return linked[0];
    }

    // 3. Determine initial role: first user in system becomes admin automatically
    const countRes = await db.select({ count: sql<number>`count(*)::int` }).from(users);
    const isFirstUser = (countRes[0]?.count ?? 0) === 0;
    const assignedRole: AppRole = isFirstUser ? 'admin' : 'foreman';

    const inserted = await db
      .insert(users)
      .values({
        uid,
        email: normalizedEmail,
        fullName: name?.trim() || normalizedEmail.split('@')[0],
        role: assignedRole,
        active: true,
      })
      .onConflictDoUpdate({
        target: users.email,
        set: {
          uid,
          updatedAt: new Date(),
        },
      })
      .returning();

    return inserted[0];
  } catch (error) {
    console.error('Database error in getOrCreateUser:', error);
    throw new Error('ไม่สามารถตรวจสอบข้อมูลผู้ใช้งานได้ กรุณาลองใหม่อีกครั้ง', { cause: error });
  }
}

export async function getAllUsers() {
  try {
    return await db.select().from(users).orderBy(users.createdAt);
  } catch (error) {
    console.error('Database error in getAllUsers:', error);
    throw new Error('ไม่สามารถโหลดรายชื่อผู้ใช้งานได้', { cause: error });
  }
}
