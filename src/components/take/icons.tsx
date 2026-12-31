import type { ReactNode } from "react";

function Icon({ children, size = 24 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {children}
    </svg>
  );
}

type Props = { size?: number; on?: boolean };
const fill = (on?: boolean) => (on ? "currentColor" : "none");

export const DeskIcon = ({ on }: Props) => (
  <Icon>
    <path fill={fill(on)} d="M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z" />
    <path d="M9.5 20.5V14h5v6.5" stroke={on ? "var(--color-card)" : "currentColor"} />
  </Icon>
);
export const ModelsIcon = ({ on }: Props) => (
  <Icon>
    <circle fill={fill(on)} cx="12" cy="8" r="3.75" />
    <path fill={fill(on)} d="M4.5 20.5c0-4 3.3-6.5 7.5-6.5s7.5 2.5 7.5 6.5z" />
  </Icon>
);
export const ShootIcon = ({ on }: Props) => (
  <Icon>
    <path
      fill={fill(on)}
      d="M3.5 9a2 2 0 0 1 2-2h2l1.6-2.5h5.8L16.5 7h2a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"
    />
    <circle cx="12" cy="13" r="3.5" stroke={on ? "var(--color-card)" : "currentColor"} />
  </Icon>
);
export const EditIcon = ({ on }: Props) => (
  <Icon>
    <path d="M4 7.5h8.5M17.5 7.5H20M4 16.5h2.5M11.5 16.5H20" />
    <circle fill={fill(on)} cx="15" cy="7.5" r="2.5" />
    <circle fill={fill(on)} cx="9" cy="16.5" r="2.5" />
  </Icon>
);
export const PostIcon = ({ on }: Props) => (
  <Icon>
    <path fill={fill(on)} d="M20.5 3.5 3.5 10l7 3.5 3.5 7z" />
    <path d="M20.5 3.5l-10 10" stroke={on ? "var(--color-card)" : "currentColor"} />
  </Icon>
);
export const ShotsIcon = ({ on }: Props) => (
  <Icon>
    <rect fill={fill(on)} x="4" y="3.5" width="16" height="4.2" rx="1" />
    <rect fill={fill(on)} x="4" y="9.9" width="16" height="4.2" rx="1" />
    <rect fill={fill(on)} x="4" y="16.3" width="16" height="4.2" rx="1" />
  </Icon>
);
export const GalleryIcon = ({ on }: Props) => (
  <Icon>
    <rect fill={fill(on)} x="3.5" y="7.5" width="17" height="13" rx="2" />
    <path d="M6.5 4h11" />
    <path
      d="M4 18l4.5-4.5 3.5 3.5 2.5-2.5 5.5 5"
      stroke={on ? "var(--color-card)" : "currentColor"}
    />
  </Icon>
);
export const PictureIcon = () => (
  <Icon>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <circle cx="8.5" cy="9.5" r="1.5" />
    <path d="M4 17l4.5-4.5 3.5 3.5 2.5-2.5 5.5 5" />
  </Icon>
);
export const CrossIcon = ({ size = 24 }: Props) => (
  <Icon size={size}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Icon>
);
export const PlusIcon = ({ size = 18 }: Props) => (
  <Icon size={size}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);
export const MinusIcon = ({ size = 18 }: Props) => (
  <Icon size={size}>
    <path d="M5 12h14" />
  </Icon>
);
export const TickIcon = ({ size = 16 }: Props) => (
  <Icon size={size}>
    <path d="M5 12.5l4.5 4.5L19 7.5" strokeWidth="2" />
  </Icon>
);
export const ArrowIcon = ({ size = 20 }: Props) => (
  <Icon size={size}>
    <path d="M4.5 12h15M13.5 6l6 6-6 6" />
  </Icon>
);
export const BackIcon = ({ size = 20 }: Props) => (
  <Icon size={size}>
    <path d="M14.5 5.5 8 12l6.5 6.5" />
  </Icon>
);
export const NextIcon = ({ size = 20 }: Props) => (
  <Icon size={size}>
    <path d="M9.5 5.5 16 12l-6.5 6.5" />
  </Icon>
);
export const DownIcon = ({ size = 20 }: Props) => (
  <Icon size={size}>
    <path d="M5.5 9.5 12 16l6.5-6.5" />
  </Icon>
);
export const MoveUpIcon = ({ size = 20 }: Props) => (
  <Icon size={size}>
    <path d="M12 19V5.5M6.5 11 12 5.5l5.5 5.5" />
  </Icon>
);
export const MoveDownIcon = ({ size = 20 }: Props) => (
  <Icon size={size}>
    <path d="M12 5v13.5M6.500 13l5.5 5.5 5.5-5.5" />
  </Icon>
);
export const TrashIcon = ({ size = 18 }: Props) => (
  <Icon size={size}>
    <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5" />
  </Icon>
);
export const DownloadIcon = ({ size = 20 }: Props) => (
  <Icon size={size}>
    <path d="M12 4v11M7.5 11l4.5 4.5 4.5-4.5M4.5 15.5v3A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-3" />
  </Icon>
);
export const UploadIcon = ({ size = 20 }: Props) => (
  <Icon size={size}>
    <path d="M12 15.5v-11M7.5 8.5 12 4l4.5 4.5M4.5 15.5v3A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-3" />
  </Icon>
);
export const EditPenIcon = ({ size = 18 }: Props) => (
  <Icon size={size}>
    <path d="M4.5 19.5l1-4L16 5l3 3L8.5 18.500z" />
  </Icon>
);
export const HeartIcon = ({ size = 24, on }: Props) => (
  <Icon size={size}>
    <path
      fill={fill(on)}
      d="M12 20s-7.500-4.600-7.500-10.200A4.300 4.300 0 0 1 12 7.200a4.300 4.300 0 0 1 7.500 2.600C19.500 15.400 12 20 12 20z"
    />
  </Icon>
);
export const SearchIcon = ({ size = 20 }: Props) => (
  <Icon size={size}>
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="M15 15l5 5" />
  </Icon>
);
export const CropIcon = ({ size = 20 }: Props) => (
  <Icon size={size}>
    <path d="M7 3v14h14M3 7h14v14" />
  </Icon>
);
