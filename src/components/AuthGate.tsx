import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { Building2, LogIn, ShieldCheck } from 'lucide-react';
import { auth, googleAuthProvider } from '../lib/firebase.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

export const AuthGate: React.FC<{ errorMessage?: string | null }> = ({ errorMessage }) => {
  const [loading, setLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSignIn = async () => {
    setLoading(true);
    setLocalError(null);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'ไม่สามารถเข้าสู่ระบบได้ กรุณาลองใหม่อีกครั้ง';
      if (!msg.includes('popup-closed-by-user')) {
        setLocalError('เข้าสู่ระบบไม่สำเร็จ กรุณาตรวจสอบป๊อปอัปเบราว์เซอร์แล้วลองใหม่');
      }
    } finally {
      setLoading(false);
    }
  };

  const displayError = localError || errorMessage;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between p-4 sm:p-8">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 py-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-sky-400">
            <Building2 className="h-5 w-5" />
          </div>
          <span className="text-base font-semibold tracking-tight text-slate-900 whitespace-nowrap">
            ระบบบริหารวัสดุโครงการบ้านจัดสรร
          </span>
        </div>
        <PWAInstallButton compact />
      </header>

      <main className="mx-auto my-8 grid w-full max-w-5xl gap-8 lg:grid-cols-12 lg:items-center">
        <section className="lg:col-span-7 space-y-5">
          <p className="text-xs font-medium text-sky-700">
            ศูนย์กลางข้อมูลวัสดุหน้างานและจัดซื้อ
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl [text-wrap:balance]">
            ควบคุมสต๊อก ขอซื้อ สั่งซื้อ รับของ และต้นทุนเทียบงบ BOQ ในที่เดียว
          </h1>
          <p className="max-w-xl text-base leading-relaxed text-slate-600">
            ข้อมูลไหลต่อเนื่องอัตโนมัติจากหน้างานถึงฝ่ายบริหาร ตรวจสอบย้อนหลังได้ทุกขั้นตอน
            ใช้งานสะดวกทั้งบนมือถือหน้างานและคอมพิวเตอร์สำนักงาน
          </p>

          <div className="grid gap-4 pt-2 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-sm font-semibold text-slate-900">สายงานจัดซื้อครบวงจร</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                ตรวจสต๊อกเทียบจุดสั่งซื้อ · เปิด PR · อนุมัติตามวงเงิน · ออก PO · รับของหลายครั้ง · จับคู่ใบเสร็จ 3-way
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-sm font-semibold text-slate-900">คุมงบประมาณรายแปลง</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                นำเข้า BOQ จาก Excel · เบิกใช้ตัดสต๊อกรายแปลงและงวดงาน · แจ้งเตือนเมื่อต้นทุนเกินงบ 100%
              </p>
            </div>
          </div>
        </section>

        <section className="lg:col-span-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
              <ShieldCheck className="h-4 w-4 text-sky-700" />
              <span>เข้าสู่ระบบรายบุคคลด้วยอีเมล</span>
            </div>
            <h2 className="mt-3 text-xl font-semibold text-slate-900">
              ลงชื่อเข้าใช้งานระบบ
            </h2>
            <p className="mt-1.5 text-sm text-slate-500">
              ใช้อีเมล Google ของคุณเพื่อยืนยันตัวตนและบันทึกชื่อผู้อนุมัติในประวัติรายการทุกขั้น
            </p>

            {displayError && (
              <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
                {displayError}
              </div>
            )}

            <button
              type="button"
              onClick={handleSignIn}
              disabled={loading}
              className="mt-6 flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-xl bg-slate-900 px-5 py-3 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 transition-colors"
            >
              <LogIn className="h-4 w-4" />
              <span>{loading ? 'กำลังตรวจสอบบัญชี...' : 'เข้าสู่ระบบด้วย Google'}</span>
            </button>

            <div className="mt-6 border-t border-slate-100 pt-4 text-xs text-slate-500 space-y-1">
              <p>บทบาทในระบบ: โฟร์แมน · ผู้จัดการโครงการ · จัดซื้อ · ผู้บริหาร · แอดมิน</p>
              <p>ผู้เปิดเอกสารห้ามอนุมัติเอกสารของตนเอง (Separation of Duties)</p>
            </div>
          </div>
        </section>
      </main>

      <footer className="mx-auto w-full max-w-5xl border-t border-slate-200 pt-4 text-xs text-slate-400">
        รองรับการใช้งานแบบ Progressive Web App (PWA) บน Chrome, Safari และ Edge
      </footer>
    </div>
  );
};
