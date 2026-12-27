import type { ReactNode } from 'react';

type IconProps = {
  size?: number;
  className?: string;
};

function IconBase({
  size = 18,
  className,
  children,
  viewBox = '0 0 24 24',
}: IconProps & { children: ReactNode; viewBox?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function LogoMark({ size = 42, className }: IconProps) {
  return (
    <IconBase size={size} className={className} viewBox="0 0 48 48">
      <path d="M24 3.5 41.5 13.6v20.8L24 44.5 6.5 34.4V13.6L24 3.5Z" strokeWidth={1.5} opacity={0.85} />
      <circle cx="24" cy="24" r="10.5" strokeWidth={1.4} strokeDasharray="28 8" opacity={0.6} />
      <circle cx="24" cy="24" r="4.2" fill="currentColor" stroke="none" />
      <path
        d="M24 7v6M24 35v6M10 15.8l5.2 3M32.8 29.2 38 32.2M38 15.8l-5.2 3M15.2 29.2 10 32.2"
        strokeWidth={1.4}
        opacity={0.6}
      />
    </IconBase>
  );
}

export function MicIcon({ size = 18, className }: IconProps) {
  return (
    <IconBase size={size} className={className}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3M8.5 21h7" />
    </IconBase>
  );
}

export function StopIcon({ size = 14, className }: IconProps) {
  return (
    <IconBase size={size} className={className}>
      <rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none" />
    </IconBase>
  );
}

export function SendIcon({ size = 18, className }: IconProps) {
  return (
    <IconBase size={size} className={className}>
      <path d="M12 19V5M6 11l6-6 6 6" />
    </IconBase>
  );
}

export function RotateIcon({ size = 15, className }: IconProps) {
  return (
    <IconBase size={size} className={className}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </IconBase>
  );
}

export function GearIcon({ size = 15, className }: IconProps) {
  return (
    <IconBase size={size} className={className}>
      <circle cx="12" cy="12" r="3.2" />
      <circle cx="12" cy="12" r="7.2" strokeDasharray="3 3" opacity={0.65} />
      <path d="M12 2.6v2.4M12 19v2.4M2.6 12h2.4M19 12h2.4M5.4 5.4l1.7 1.7M16.9 16.9l1.7 1.7M18.6 5.4l-1.7 1.7M7.1 16.9l-1.7 1.7" />
    </IconBase>
  );
}

export function ShieldIcon({ size = 13, className }: IconProps) {
  return (
    <IconBase size={size} className={className}>
      <path d="M12 3 5 6v5c0 4.4 2.8 7.7 7 10 4.2-2.3 7-5.6 7-10V6l-7-3Z" />
      <path d="m9 12 2 2 4-4" />
    </IconBase>
  );
}

export function SparkIcon({ size = 15, className }: IconProps) {
  return (
    <IconBase size={size} className={className}>
      <path d="M12 2.5c.7 5 2.8 7.1 7.8 7.8-5 .7-7.1 2.8-7.8 7.8-.7-5-2.8-7.1-7.8-7.8 5-.7 7.1-2.8 7.8-7.8Z" />
      <path d="M18.8 16.2c.2 1.5.8 2.1 2.3 2.3-1.5.2-2.1.8-2.3 2.3-.2-1.5-.8-2.1-2.3-2.3 1.5-.2 2.1-.8 2.3-2.3Z" />
    </IconBase>
  );
}

export function CommandIcon({ size = 15, className }: IconProps) {
  return (
    <IconBase size={size} className={className}>
      <path d="m5 8 5 4-5 4M12 16h7" />
    </IconBase>
  );
}

export function BookIcon({ size = 15, className }: IconProps) {
  return (
    <IconBase size={size} className={className}>
      <path d="M12 6.5C10.5 5.2 8.5 4.5 6 4.5H3.5v14H6c2.5 0 4.5.7 6 2 1.5-1.3 3.5-2 6-2h2.5v-14H18c-2.5 0-4.5.7-6 2Z" />
      <path d="M12 6.5v14" />
    </IconBase>
  );
}

export function BoltIcon({ size = 15, className }: IconProps) {
  return (
    <IconBase size={size} className={className}>
      <path d="M13 2.5 5 13.5h6l-1 8 8-11h-6l1-8Z" fill="currentColor" stroke="none" />
    </IconBase>
  );
}
