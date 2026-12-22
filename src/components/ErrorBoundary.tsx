import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { formatArabicFirestoreError } from '../firebase';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let readable = formatArabicFirestoreError(error);
    try {
      const parsed = JSON.parse(error.message);
      if (parsed && parsed.error) {
        readable = `${formatArabicFirestoreError(new Error(String(parsed.error)))} (${parsed.operationType || 'بيانات'})`;
      }
    } catch {
      // keep formatted message
    }
    return { hasError: true, message: readable };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#060D1D] flex items-center justify-center p-6" dir="rtl">
          <div className="max-w-md w-full aq-card rounded-2xl p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-xl bg-rose-950/70 border border-rose-500/35 text-rose-300 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-slate-100">حدث خطأ في الاتصال أو الصلاحيات</h2>
            <p className="text-sm text-slate-300 leading-relaxed break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center gap-2 rounded-xl aq-btn-gold px-5 py-2.5 text-sm cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>إعادة تحميل التطبيق</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
