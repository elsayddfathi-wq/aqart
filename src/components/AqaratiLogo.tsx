import React from 'react';

interface AqaratiLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  subtitle?: string;
  lang?: 'ar' | 'en';
}

export const AqaratiLogo: React.FC<AqaratiLogoProps> = ({
  size = 'md',
  showWordmark = true,
  subtitle,
  lang = 'ar',
}) => {
  // unique gradient id per instance: duplicate ids collide when two logos render at once
  const gradId = `aqGold-${React.useId().replace(/[^a-zA-Z0-9]/g, '')}`;

  const iconBox =
    size === 'lg'
      ? 'w-12 h-12 rounded-2xl'
      : size === 'sm'
        ? 'w-8 h-8 rounded-lg'
        : 'w-10 h-10 rounded-xl';

  const svgSize = size === 'lg' ? 'w-7 h-7' : size === 'sm' ? 'w-5 h-5' : 'w-6 h-6';

  return (
    <div className="inline-flex items-center gap-3 min-w-0 shrink-0">
      <div
        className={`${iconBox} shrink-0 bg-gradient-to-br from-[#F3DA8A] via-[#D4AF37] to-[#9A7417] p-[1.5px] shadow-[0_0_20px_rgba(212,175,55,0.28)]`}
      >
        <div className="w-full h-full rounded-[inherit] bg-[#071124] flex items-center justify-center">
          <svg
            viewBox="0 0 40 40"
            fill="none"
            className={svgSize}
            aria-hidden="true"
          >
            <defs>
              <linearGradient id={gradId} x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#F9E59E" />
                <stop offset="50%" stopColor="#D4AF37" />
                <stop offset="100%" stopColor="#A67C1B" />
              </linearGradient>
            </defs>
            {/* Horizon base */}
            <path d="M5 33.5H35" stroke={`url(#${gradId})`} strokeWidth="2.2" strokeLinecap="round" />
            {/* Left mid-rise tower */}
            <path
              d="M8.5 33.5V16.5L14.5 13V33.5"
              stroke={`url(#${gradId})`}
              strokeWidth="2.1"
              strokeLinejoin="round"
            />
            {/* Center flagship royal tower */}
            <path
              d="M15.5 33.5V9.5L20 5.5L24.5 9.5V33.5"
              stroke={`url(#${gradId})`}
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            {/* Right tower */}
            <path
              d="M25.5 33.5V18L31.5 21V33.5"
              stroke={`url(#${gradId})`}
              strokeWidth="2.1"
              strokeLinejoin="round"
            />
            {/* Arch doorway & geometric windows */}
            <path
              d="M18.2 33.5V27.8C18.2 26.8 19 26 20 26C21 26 21.8 26.8 21.8 27.8V33.5"
              stroke={`url(#${gradId})`}
              strokeWidth="1.9"
            />
            <rect x="18.6" y="13" width="2.8" height="2.4" rx="0.5" fill={`url(#${gradId})`} />
            <rect x="18.6" y="18.2" width="2.8" height="2.4" rx="0.5" fill={`url(#${gradId})`} />
            <rect x="10.5" y="19.5" width="2" height="2" rx="0.4" fill={`url(#${gradId})`} />
            <rect x="10.5" y="24.5" width="2" height="2" rx="0.4" fill={`url(#${gradId})`} />
          </svg>
        </div>
      </div>

      {showWordmark && (
        <div className="min-w-0">
          <div
            className={`font-display font-extrabold tracking-tight text-transparent bg-clip-text bg-gradient-to-l from-[#F6E3A1] via-[#D4AF37] to-[#E9C96E] truncate ${
              size === 'lg' ? 'text-2xl' : size === 'sm' ? 'text-base' : 'text-lg'
            }`}
          >
            {lang === 'en' ? 'Aqarati' : 'عقاراتي'}
          </div>
          {subtitle && (
            <div className="text-[11px] text-[#9EB0CC] truncate leading-tight mt-0.5">
              {subtitle}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
