export function Brand() {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 512 512" focusable="false">
          <defs>
            <linearGradient id="wthme-logo-bg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#5b4da3" />
              <stop offset="0.55" stopColor="#43378a" />
              <stop offset="1" stopColor="#30276e" />
            </linearGradient>
          </defs>
          <rect x="18" y="18" width="476" height="476" rx="112" fill="url(#wthme-logo-bg)" />
          <path d="M151 386 A178 178 0 1 1 365 142" fill="none" stroke="#f7f2e7" strokeWidth="11" strokeLinecap="round" />
          <path d="M405 205 A178 178 0 0 1 365 386" fill="none" stroke="#f7f2e7" strokeWidth="11" strokeLinecap="round" />
          <circle cx="386" cy="174" r="27" fill="#f7a83b" />
          <circle cx="205" cy="205" r="31" fill="#f7f2e7" />
          <circle cx="307" cy="205" r="31" fill="#f7f2e7" />
          <path fill="#f7f2e7" fillRule="evenodd" d="M142 292c0-38 28-62 68-62h42c24 0 40 14 40 34v58c0 43-31 70-75 70s-75-27-75-70v-30Zm52 8v28c0 20 9 31 23 31s23-11 23-31v-36h-30c-10 0-16 3-16 8Z" />
          <path fill="#f7f2e7" fillRule="evenodd" d="M244 292c0-38 28-62 68-62h16c40 0 68 24 68 62v30c0 43-31 70-75 70s-77-27-77-70v-30Zm52 0v36c0 20 10 31 25 31s23-11 23-31v-28c0-5-6-8-16-8h-32Z" />
          <path d="M238 272c18 16 34 16 52 0" fill="none" stroke="#43378a" strokeWidth="13" strokeLinecap="round" />
        </svg>
      </span>
      <span className="brand-word">Wthme</span>
    </span>
  );
}
