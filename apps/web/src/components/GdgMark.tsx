type GdgMarkProps = { compact?: boolean };

export function GdgMark({ compact = false }: GdgMarkProps) {
  return <svg className={compact ? 'topbar-mark' : 'brand-mark'} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
    <rect className="gdg-mark-backplate" x="1" y="1" width="38" height="38" rx="12" />
    <g className="gdg-mark-links" fill="none" strokeLinecap="round">
      <path className="gdg-mark-link-blue" d="M20 20 11 11" />
      <path className="gdg-mark-link-red" d="m20 20 9-9" />
      <path className="gdg-mark-link-green" d="m20 20-9 9" />
      <path className="gdg-mark-link-yellow" d="m20 20 9 9" />
    </g>
    <circle className="gdg-mark-node gdg-mark-node-blue" cx="11" cy="11" r="3.5" />
    <circle className="gdg-mark-node gdg-mark-node-red" cx="29" cy="11" r="3.5" />
    <circle className="gdg-mark-node gdg-mark-node-green" cx="11" cy="29" r="3.5" />
    <circle className="gdg-mark-node gdg-mark-node-yellow" cx="29" cy="29" r="3.5" />
    <circle className="gdg-mark-hub" cx="20" cy="20" r="5" />
  </svg>;
}
