import type { ComponentChildren } from 'preact';

const svg = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': true } as const;
export const PencilIcon = () => (
  <svg {...svg}>
    <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
  </svg>
);
export const EyeOffIcon = ({ size = 16 }: { size?: number }) => (
  <svg {...svg} width={size} height={size}>
    <path d="M17.9 17.9A10 10 0 0 1 12 20C5 20 1 12 1 12a18 18 0 0 1 5.1-5.9M9.9 4.2A9 9 0 0 1 12 4c7 0 11 8 11 8a18 18 0 0 1-2.2 3.2M1 1l22 22M14.1 14.1a3 3 0 0 1-4.2-4.2" />
  </svg>
);
export const EyeIcon = ({ size = 16 }: { size?: number }) => (
  <svg {...svg} width={size} height={size}>
    <path d="M1 12S5 4 12 4s11 8 11 8-4 8-11 8S1 12 1 12Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);
export const SellIcon = () => (
  <svg {...svg}>
    <circle cx="12" cy="12" r="9" />
    <path d="M8 12h8" />
  </svg>
);
export const SideBarIcon = () => (
  <svg {...svg}>
    <rect x="3" y="4" width="18" height="16" rx="3" />
    <path d="M9 4v16" />
  </svg>
);
export const ResetIcon = () => (
  <svg {...svg} width={14} height={14}>
    <path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" />
  </svg>
);
export const PlusIcon = () => (
  <svg {...svg}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export const UploadIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 15V3M7 8l5-5 5 5M4 20h16" />
  </svg>
);
export const ExpandIcon = () => (
  <svg {...svg}>
    <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
  </svg>
);
/** Two arrows pointing inward, the pair of ExpandIcon: it must not look like the close X. */
export const CollapseIcon = () => (
  <svg {...svg}>
    <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
  </svg>
);
export const MoreIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <circle cx="12" cy="5" r="1.8" />
    <circle cx="12" cy="12" r="1.8" />
    <circle cx="12" cy="19" r="1.8" />
  </svg>
);
/** A small round button that holds only a symbol; its name is the tooltip and the label for screen readers. */
export function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean | undefined; children: ComponentChildren }) {
  return (
    <button type="button" class="icon-btn sm" aria-label={label} data-tip={label} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}
export const CalendarIcon = () => (
  <svg {...svg}>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </svg>
);
export const XIcon = () => (
  <svg {...svg}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);
export const TrashIcon = () => (
  <svg {...svg}>
    <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6" />
  </svg>
);
export const SparkIcon = () => (
  <svg {...svg}>
    <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8ZM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8Z" />
  </svg>
);
export const ListIcon = () => (
  <svg {...svg}>
    <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
  </svg>
);
export const UndoIcon = () => (
  <svg {...svg}>
    <path d="M3 7v6h6M3 13a9 9 0 1 0 3-7" />
  </svg>
);
export const CheckIcon = () => (
  <svg {...svg}>
    <path d="M5 12l5 5L20 7" />
  </svg>
);
export const LinkIcon = () => (
  <svg {...svg}>
    <path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" />
  </svg>
);
export const CopyIcon = () => (
  <svg {...svg}>
    <rect x="9" y="9" width="13" height="13" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);
export const ArrowRightIcon = () => (
  <svg {...svg}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);
export const GripIcon = () => (
  <svg {...svg}>
    <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" stroke-width="3" />
  </svg>
);
export const ChevronUpIcon = () => (
  <svg {...svg}>
    <path d="M6 15l6-6 6 6" />
  </svg>
);
export const ChevronDownIcon = () => (
  <svg {...svg}>
    <path d="M6 9l6 6 6-6" />
  </svg>
);
export const TopIcon = () => (
  <svg {...svg}>
    <path d="M5 4h14M12 20V9M6 14l6-6 6 6" />
  </svg>
);
export const ArrowUpIcon = () => (
  <svg {...svg}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </svg>
);
export const PauseIcon = () => (
  <svg {...svg}>
    <path d="M8 5v14M16 5v14" />
  </svg>
);
export const StarIcon = () => (
  <svg {...svg}>
    <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9Z" />
  </svg>
);
export const BanIcon = () => (
  <svg {...svg}>
    <circle cx="12" cy="12" r="9" />
    <path d="M5.6 5.6l12.8 12.8" />
  </svg>
);
export const AlertIcon = () => (
  <svg {...svg}>
    <path d="M12 3l10 18H2ZM12 10v5M12 18h.01" />
  </svg>
);
export const ChevronLeftIcon = () => (
  <svg {...svg}>
    <path d="M15 6l-6 6 6 6" />
  </svg>
);
export const ChevronRightIcon = () => (
  <svg {...svg}>
    <path d="M9 6l6 6-6 6" />
  </svg>
);
export const ArrowDownIcon = () => (
  <svg {...svg}>
    <path d="M12 5v14M6 13l6 6 6-6" />
  </svg>
);
export const RefreshIcon = () => (
  <svg {...svg}>
    <path d="M21 12a9 9 0 1 1-3-6.7M21 3v6h-6" />
  </svg>
);
export const PlayIcon = () => (
  <svg {...svg}>
    <path d="M7 4.5v15l12-7.5Z" />
  </svg>
);
export const SearchIcon = () => (
  <svg {...svg}>
    <circle cx="11" cy="11" r="7" />
    <path d="M21 21l-4.3-4.3" />
  </svg>
);
export const DownloadIcon = () => (
  <svg {...svg}>
    <path d="M12 3v12M7 10l5 5 5-5M4 20h16" />
  </svg>
);
/** Like IconButton, but a link: it opens another page. */
export function IconLink({ label, href, onClick, children }: { label: string; href: string; onClick?: (e: MouseEvent) => void; children: ComponentChildren }) {
  return (
    <a class="icon-btn sm" href={href} target="_blank" rel="noreferrer noopener" aria-label={label} data-tip={label} onClick={onClick}>
      {children}
    </a>
  );
}
/** The two icons of the top bar menu and of leaving, a little larger than the rest. */
export const DotsIcon = () => (
  <svg {...svg} width="18" height="18">
    <circle cx="5" cy="12" r="1.2" />
    <circle cx="12" cy="12" r="1.2" />
    <circle cx="19" cy="12" r="1.2" />
  </svg>
);
export const LogOutIcon = () => (
  <svg {...svg} width="18" height="18">
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <path d="M16 17l5-5-5-5M21 12H9" />
  </svg>
);
export const RingIcon = () => (
  <svg {...svg}>
    <circle cx="12" cy="12" r="8" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);
/** Horizontal bars, for a ranking. */
export const RankIcon = () => (
  <svg {...svg}>
    <path d="M4 6h12M4 12h16M4 18h8" />
  </svg>
);
export const ColumnsIcon = () => (
  <svg {...svg}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M9 4v16M15 4v16" />
  </svg>
);
/** The small marks beside an expected payment. */
const mark = { ...svg, width: 14, height: 14 } as const;
export const EstimateIcon = () => (
  <svg {...mark}>
    <path d="M4 9c3-3 5 3 8 0s5 3 8 0M4 16c3-3 5 3 8 0s5 3 8 0" />
  </svg>
);
export const NextMonthIcon = () => (
  <svg {...mark}>
    <path d="M3 5h18v16H3zM3 10h18M8 3v4M16 3v4M10 15h4M12 13l2 2-2 2" />
  </svg>
);
export const DetailIcon = () => (
  <svg {...mark}>
    <path d="M12 16v-4M12 8h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
  </svg>
);
export const HistoryIcon = () => (
  <svg {...mark}>
    <path d="M12 7v5l3 2M21 12a9 9 0 1 1-3-6.7M21 4v5h-5" />
  </svg>
);
