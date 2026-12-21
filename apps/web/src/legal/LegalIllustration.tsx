import type { LegalDocument } from '@nexgile/platform-client'

/** One decorative illustration per document, on a shared grid. */
export function LegalIllustration({ document }: { document: LegalDocument }) {
  return (
    <svg className="legal-illustration" aria-hidden="true" viewBox="0 0 400 220" fill="none">
      <defs>
        <pattern id="legal-dots" width="14" height="14" patternUnits="userSpaceOnUse">
          <circle cx="7" cy="7" r="1" fill="#06a497" opacity=".27" />
        </pattern>
        <linearGradient id="legal-fill" x2="1" y2="1">
          <stop stopColor="#4cd0bc" />
          <stop offset="1" stopColor="#00796f" />
        </linearGradient>
        <path id="legal-plus" d="M-4 0h8m-4-4v8" stroke="#08a79a" strokeWidth="1.4" opacity=".65" />
      </defs>
      <rect x="20" y="25" width="365" height="170" fill="url(#legal-dots)" />
      <g transform="translate(215 110)">
        <g stroke="#009f92" opacity=".35">
          <circle r="99" strokeDasharray="3 5" />
          <circle r="84" fill="#53cdb6" fillOpacity=".18" />
          <path d="M-164 15H151M-140 70h280M-112-50h224M0-110v220" strokeDasharray="3 4" />
        </g>
        <use href="#legal-plus" x="-166" y="-22" />
        <use href="#legal-plus" x="128" y="-64" />
        <use href="#legal-plus" x="148" y="36" />
        <use href="#legal-plus" x="-120" y="52" />
        <ellipse cy="71" rx="70" ry="4" fill="#008a7d" opacity=".13" />
        <g stroke="#087b72" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
          <SymbolArt document={document} />
        </g>
      </g>
    </svg>
  )
}

const teal = 'url(#legal-fill)'
const paper = '#e3fcf6'

function SymbolArt({ document }: { document: LegalDocument }) {
  switch (document) {
    case 'terms':
      return (
        <>
          <path d="M-3-63h6L5 54H-5Z" fill={teal} />
          <path d="M-76-50Q-37-50-12-55Q0-58 12-55Q37-50 76-50Q38-45 12-49H-12Q-38-45-76-50Z" fill="#139a8b" />
          <circle cy="-53" r="8" fill="#a2ecdd" />
          <circle cy="-53" r="2.5" fill="#087b72" />
          <path d="M-11 53h22l9 10h-40Z" fill="#77d8c6" />
          <rect x="-35" y="63" width="70" height="7" rx="3.5" fill={teal} />
          {[-76, 76].map(x => (
            <g key={x} transform={`translate(${x} 15)`}>
              <path d="M-32 0 0-65 32 0M0-65V0" stroke="#168f84" strokeWidth="1.6" />
              <path d="M-33 0Q-28 21 0 21T33 0Z" fill={teal} />
              <path d="M-24 5q6 10 22 11" stroke="#b5f4e8" />
              <circle cy="-65" r="4.5" fill="#c2f5ec" />
            </g>
          ))}
        </>
      )
    case 'acceptable-use':
      return (
        <>
          <rect x="-51" y="-60" width="102" height="128" rx="11" fill={teal} />
          <rect x="-43" y="-52" width="86" height="111" rx="6" fill={paper} />
          <path d="M-22-44v-10q0-6 6-6h6a10 10 0 0 1 20 0h6q6 0 6 6v10Z" fill="#90e4d4" />
          <circle cy="-60" r="3" fill={paper} />
          {[-22, 6, 34].map(y => (
            <g key={y} transform={`translate(0 ${y})`}>
              <circle cx="-24" r="9" fill={teal} />
              <path d="m-28 0 3 3 6-7" stroke="white" />
              <path d="M-6-3h38M-6 4h26" />
            </g>
          ))}
        </>
      )
    case 'privacy':
      return (
        <>
          <path d="M0-70Q27-52 60-49C60 12 55 41 0 69C-55 41-60 12-60-49Q-27-52 0-70Z" fill={teal} />
          <path d="M0-59Q22-45 51-42C50 9 47 34 0 59C-47 34-50 9-51-42Q-22-45 0-59Z" stroke="#a6f2e6" />
          <path d="M-15-7v-10a15 15 0 0 1 30 0v10" stroke={paper} strokeWidth="7" />
          <rect x="-25" y="-9" width="50" height="39" rx="7" fill={paper} />
          <path d="M-2 11a5 5 0 1 1 4 0l1 8h-6Z" fill="#078c81" />
        </>
      )
    case 'subprocessors':
      return (
        <>
          <path d="M0-44 63 0 0 45-63 0ZM0-44V45M-63 0H63" strokeDasharray="4 5" />
          {[[0,-48],[-65,0],[65,0],[0,49]].map(([x,y]) => (
            <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
              <rect x="-21" y="-17" width="42" height="34" rx="7" fill={paper} />
              <path d="M-21 0H21M-3-8H12M-3 8H12" />
              <circle cx="-12" cy="-8" r="2" fill={teal} />
              <circle cx="-12" cy="8" r="2" fill={teal} />
            </g>
          ))}
          <circle r="23" fill={teal} />
          <path d="M-13-7 0-14 13-7V7L0 14-13 7ZM-13-7 0 0 13-7M0 0V14" stroke={paper} />
        </>
      )
    case 'cookies':
      return (
        <>
          <path d="M-7-64A65 65 0 1 0 64 9Q43 10 37-10Q12-11 11-36Q-8-42-7-64Z" fill={teal} />
          <path d="M-51-24A56 56 0 0 0 29 48" stroke="#b6f8ea" />
          {[[-25,-34,6],[-12,-4,9],[-40,10,5],[22,15,6],[-7,37,5],[34,-49,7],[58,-25,5],[11,-66,3]].map(([x,y,r]) =>
            <circle key={x} cx={x} cy={y} r={r} fill={paper} />)}
        </>
      )
    case 'dpa':
      return (
        <>
          <path d="M-43-58H26L51-33V66H-43Z" fill={teal} />
          <path d="M-52-67H17L42-42V57H-52Z" fill={paper} />
          <path d="M17-67V-42H42" fill="#8ae3d4" />
          <path d="M-36-41h29M-36-24h60M-36-11h60M-36 2h34M-36 41H3" />
          <path d="M-36 32q18-32 13-9t12 1q0 8 12 2" />
          <path d="m6 34 4-19 52-52q6-5 13 2t1 12L24 30Z" fill={teal} />
          <path d="m10 15 14 15-18 4ZM56-30l14 14" fill={paper} />
        </>
      )
    case 'notices':
      return (
        <>
          <path d="M-49 8h23l12 42q-2 10-19 8Z" fill={teal} />
          <rect x="-79" y="-17" width="28" height="27" rx="9" fill="#96e8da" />
          <path d="M-65-26H-20Q14-29 45-57V50Q14 22-20 19H-65Z" fill={paper} />
          <path d="M-65-26H-20V19H-65Z" fill={teal} />
          <path d="M-55-17h24" stroke="#b6f8ea" />
          <rect x="40" y="-62" width="12" height="117" rx="6" fill={teal} />
          <path d="M69-4h19M65-30l15-11M65 22l15 11" strokeWidth="4" />
        </>
      )
  }
}
