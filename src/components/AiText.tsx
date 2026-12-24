import React from 'react';

/**
 * Renders model output as light-weight text: keeps line breaks,
 * turns **bold** into real bold, and drops stray markdown marks
 * (asterisks, leading #, backticks) that read as broken text in Arabic.
 */
export function AiText({ text, className }: { text: string; className?: string }) {
  const clean = (text || '').replace(/\r/g, '');
  const lines = clean.split('\n');

  return (
    <div className={className}>
      {lines.map((line, li) => {
        const stripped = line.replace(/^#{1,6}\s*/, '').replace(/`/g, '');
        const parts = stripped.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
        return (
          <div key={li} className={stripped.trim() === '' ? 'h-2' : undefined}>
            {parts.map((part, pi) => {
              if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
                return (
                  <strong key={pi} className="font-extrabold text-amber-200">
                    {part.slice(2, -2)}
                  </strong>
                );
              }
              return <span key={pi}>{part.replace(/\*\*/g, '')}</span>;
            })}
          </div>
        );
      })}
    </div>
  );
}
