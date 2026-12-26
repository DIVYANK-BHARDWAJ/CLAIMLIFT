export function BrandMark({ className = "h-5 w-5" }: { className?: string | undefined }) {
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
          id="cl-star-grad"
          x1="4"
          y1="4"
          x2="28"
          y2="28"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#d8b4fe" />
          <stop offset="55%" stopColor="#a855f7" />
          <stop offset="100%" stopColor="#7e22ce" />
        </linearGradient>
      </defs>
      <path
        d="M16 1.5C16.9 10.6 21.4 15.1 30.5 16C21.4 16.9 16.9 21.4 16 30.5C15.1 21.4 10.6 16.9 1.5 16C10.6 15.1 15.1 10.6 16 1.5Z"
        fill="url(#cl-star-grad)"
      />
    </svg>
  );
}

export function FourPointStar({ className = "h-3.5 w-3.5" }: { className?: string | undefined }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 1C12.7 8.2 15.8 11.3 23 12C15.8 12.7 12.7 15.8 12 23C11.3 15.8 8.2 12.7 1 12C8.2 11.3 11.3 8.2 12 1Z" />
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
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
