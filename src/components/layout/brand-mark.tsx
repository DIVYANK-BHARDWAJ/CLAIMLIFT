export function BrandMark({ className = "h-7 w-7" }: { className?: string | undefined }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id="claimlift-slash-a"
          x1="2"
          y1="22"
          x2="30"
          y2="6"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#a855f7" />
          <stop offset="100%" stopColor="#e879f9" />
        </linearGradient>
        <linearGradient
          id="claimlift-slash-b"
          x1="2"
          y1="28"
          x2="30"
          y2="12"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#7c3aed" />
          <stop offset="100%" stopColor="#c084fc" />
        </linearGradient>
      </defs>
      <path d="M4 19.5L26.5 6.5L28 9.2L5.5 22.2L4 19.5Z" fill="url(#claimlift-slash-a)" />
      <path d="M4 25L26.5 12L28 14.7L5.5 27.7L4 25Z" fill="url(#claimlift-slash-b)" />
    </svg>
  );
}

export function StellarMark({ className = "h-5 w-5" }: { className?: string | undefined }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M25.5 7.2L6.5 16.9M26.5 12.6L6.5 22.8M22 19.2C21 22.5 17.9 25 14.2 25C12.7 25 11.3 24.6 10.1 23.9M10 12.8C11 9.5 14.1 7 17.8 7C19.3 7 20.7 7.4 21.9 8.1"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}
