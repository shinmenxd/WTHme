import type { SVGProps } from 'react';

type DoodleProps = SVGProps<SVGSVGElement>;

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2.4,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

function merged(className: string): string {
  return className ? `doodle-svg ${className}` : 'doodle-svg';
}

/** Hand-drawn wavy underline. Stretches to its container width. */
export function DoodleUnderline({ className = '', ...rest }: DoodleProps) {
  return (
    <svg
      {...rest}
      className={merged(`doodle-underline ${className}`.trim())}
      viewBox="0 0 220 16"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        {...stroke}
        vectorEffect="non-scaling-stroke"
        pathLength={1}
        d="M4 11C34 3 66 14 100 8.5S166 2.5 216 9.5"
      />
    </svg>
  );
}

/** Small four-point sparkle. */
export function DoodleSpark({ className = '', ...rest }: DoodleProps) {
  return (
    <svg
      {...rest}
      className={merged(className)}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="currentColor"
        d="M16 1.8c1.4 8 4.2 10.8 12.2 12.2-8 1.4-10.8 4.2-12.2 12.2C14.6 18.2 11.8 15.4 3.8 14 11.8 12.6 14.6 9.8 16 1.8Z"
      />
      <circle cx="26.5" cy="26" r="1.6" fill="currentColor" opacity="0.65" />
    </svg>
  );
}

/** Little two-leaf sprout. */
export function DoodleSprout({ className = '', ...rest }: DoodleProps) {
  return (
    <svg
      {...rest}
      className={merged(className)}
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
    >
      <g {...stroke}>
        <path d="M24 44V22" />
        <path d="M24 27c-9 .6-15.5-4-17-12.5 9.4-.8 15.8 3.6 17 12.5Z" />
        <path d="M24 21c7.6.4 13.6-3.6 15.8-10.6-8.4-.8-14.4 2.8-15.8 10.6Z" />
        <path d="M16.5 44h15" />
      </g>
    </svg>
  );
}

/** Loose hand-drawn squiggle. */
export function DoodleSquiggle({ className = '', ...rest }: DoodleProps) {
  return (
    <svg
      {...rest}
      className={merged(className)}
      viewBox="0 0 120 24"
      aria-hidden="true"
      focusable="false"
    >
      <path {...stroke} d="M4 15c9-11 18 7 28-3s18-8 28 1 19 8 29-2 15-4 26 1" />
    </svg>
  );
}

/** Curved arrow, pointing down and to the right. */
export function DoodleArrow({ className = '', ...rest }: DoodleProps) {
  return (
    <svg
      {...rest}
      className={merged(className)}
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
    >
      <g {...stroke}>
        <path d="M8 8c24-3 43 11 46 42" />
        <path d="M42 39c4 4 8 8 12 12 3-6 5-11 7-17" />
      </g>
    </svg>
  );
}

/** Loopy spiral swirl. */
export function DoodleSwirl({ className = '', ...rest }: DoodleProps) {
  return (
    <svg
      {...rest}
      className={merged(className)}
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
    >
      <path
        {...stroke}
        d="M24 25c0-6 8-8 11-2 4 8-5 15-13 13C11 33 9 19 18 11 27 4 40 9 42 22c2 12-8 22-20 23"
      />
    </svg>
  );
}

/** A few loose dots. */
export function DoodleDots({ className = '', ...rest }: DoodleProps) {
  return (
    <svg
      {...rest}
      className={merged(className)}
      viewBox="0 0 44 14"
      aria-hidden="true"
      focusable="false"
    >
      <g fill="currentColor">
        <circle cx="5" cy="8" r="2.2" />
        <circle cx="16" cy="5" r="1.8" />
        <circle cx="28" cy="8" r="1.6" />
        <circle cx="39" cy="5" r="1.4" />
      </g>
    </svg>
  );
}
