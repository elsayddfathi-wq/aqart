import React from 'react';
import App from './AppShell';
import { LegalPage } from './components/LegalPage';
import { MarketplaceApp } from './marketplace/MarketplaceApp';

const MARKET_PREFIXES = ['/market', '/search', '/l/'];
const APP_EXACT = new Set(['/', '/index.html']);
const APP_PREFIXES = ['/pay/', '/portal/'];

function currentPath(): string {
  if (typeof window === 'undefined') return '/';
  return window.location.pathname || '/';
}

function NotFoundPage() {
  return (
    <div
      dir="rtl"
      className="min-h-screen bg-[#071224] text-slate-100 flex items-center justify-center p-6"
    >
      <div className="aq-card max-w-md w-full rounded-2xl border border-[#d4af37]/30 bg-[#0b1b36] p-8 text-center shadow-2xl">
        <div className="aq-section-index justify-center mb-3">404</div>
        <h1 className="font-display text-3xl font-bold text-white mb-2">
          الصفحة غير موجودة
        </h1>
        <p className="text-sm text-slate-300 leading-relaxed mb-6">
          الرابط الذي حاولت فتحه غير متاح أو تم نقله. يمكنك العودة إلى الرئيسية أو تصفح الإعلانات المتاحة.
        </p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <a
            href="/"
            className="min-h-[44px] inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-[#d4af37] text-[#071224] font-bold text-sm hover:brightness-110 transition-colors"
          >
            العودة للرئيسية
          </a>
          <a
            href="/search"
            className="min-h-[44px] inline-flex items-center justify-center px-5 py-2.5 rounded-xl border border-white/20 bg-white/5 text-slate-100 font-medium text-sm hover:bg-white/10 transition-colors"
          >
            تصفح الوحدات
          </a>
        </div>
      </div>
    </div>
  );
}

/**
 * Serves only known app and marketplace routes; unknown paths get a branded 404.
 */
export default function Root() {
  const path = currentPath();

  if (path === '/privacy' || path === '/privacy/') return <LegalPage kind="privacy" />;
  if (path === '/terms' || path === '/terms/') return <LegalPage kind="terms" />;

  const isMarket = MARKET_PREFIXES.some(
    (prefix) => path === prefix.replace(/\/$/, '') || path.startsWith(prefix)
  );
  if (isMarket) return <MarketplaceApp path={path} />;

  const isAppRoute =
    APP_EXACT.has(path) ||
    path === '/pay' ||
    path === '/portal' ||
    APP_PREFIXES.some((prefix) => path.startsWith(prefix));
  if (isAppRoute) return <App />;

  return <NotFoundPage />;
}
