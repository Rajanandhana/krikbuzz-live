import { useState } from 'react';

interface MediaImageProps {
  src: string;
  alt: string;
  className?: string;
  fallbackLabel?: string;
}

export function MediaImage({ src, alt, className = '', fallbackLabel }: MediaImageProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#0D1B2A] via-[#10253A] to-[#071426] text-[#A9B7C7] ${className}`}
      >
        <svg viewBox="0 0 64 64" className="h-10 w-10 text-[#16C7B7]/70" fill="none" aria-hidden="true">
          <circle cx="32" cy="32" r="22" stroke="currentColor" strokeWidth="2.5" />
          <path d="M19 20L44 45" stroke="#B7F34A" strokeWidth="2.5" strokeDasharray="4 4" />
          <circle cx="44" cy="20" r="3" fill="#FF9F43" />
        </svg>
        {fallbackLabel && (
          <span className="mt-2 text-xs tracking-wide text-[#A9B7C7]">{fallbackLabel}</span>
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
