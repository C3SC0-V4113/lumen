/** The Lumen lighthouse beam. Decorative: the link or heading around it carries the name. */
export function LogoMark() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 32 32"
      className="size-8 shrink-0 text-primary"
      fill="none"
    >
      <circle cx="16" cy="16" r="5" fill="currentColor" />
      <path
        d="M16 2v5m0 18v5M2 16h5m18 0h5M6.1 6.1l3.54 3.54m12.72 12.72 3.54 3.54m0-19.8-3.54 3.54M9.64 22.36 6.1 25.9"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.75"
      />
    </svg>
  );
}
