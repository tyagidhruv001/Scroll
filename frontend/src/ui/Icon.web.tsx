import React, { memo } from 'react';
import type { IconName } from './Icon';

interface IconProps {
  name: IconName;
  size?: number;
  color: string;
  filled?: boolean;
}

/**
 * Zero-dependency monochrome inline SVG icons matching the Stitch navigation & reader controls.
 */
export const Icon = memo(function Icon({ name, size = 18, color, filled = false }: IconProps) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: color,
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    style: { display: 'block', flexShrink: 0 } as React.CSSProperties,
    'aria-hidden': true as const,
  };

  let body: React.ReactNode;
  switch (name) {
    case 'reels':
      body = (
        <>
          <rect x="4" y="6.5" width="16" height="11" rx="2.2" fill={filled ? color : 'none'} />
          <line x1="6" y1="3" x2="18" y2="3" />
          <line x1="6" y1="21" x2="18" y2="21" />
        </>
      );
      break;
    case 'book':
    case 'library':
      body = filled ? (
        <>
          <path d="M2.5 5.5A2.5 2.5 0 0 1 5 3h6v17H5a2.5 2.5 0 0 0-2.5 2.5z" fill={color} stroke={color} />
          <path d="M21.5 5.5A2.5 2.5 0 0 0 19 3h-6v17h6a2.5 2.5 0 0 1 2.5 2.5z" fill={color} stroke={color} />
        </>
      ) : (
        <>
          <path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H12v17H4.5A2.5 2.5 0 0 0 2 22z" />
          <path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H12v17h7.5a2.5 2.5 0 0 1 2.5 2z" />
        </>
      );
      break;
    case 'convert':
      body = (
        <>
          <path d="M14 2.5H7a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7.5z" fill={filled ? color : 'none'} />
          {!filled ? (
            <>
              <polyline points="14 2.5 14 7.5 19 7.5" />
              <path d="M12 17v-6" />
              <polyline points="9.2 13.8 12 11 14.8 13.8" />
            </>
          ) : null}
        </>
      );
      break;
    case 'saved':
      body = (
        <>
          <path d="M9 4.5h9a1.5 1.5 0 0 1 1.5 1.5v13.5" />
          <path d="M5 7.5h10a1.5 1.5 0 0 1 1.5 1.5v12.5l-5-3.2-5 3.2V9A1.5 1.5 0 0 1 5 7.5z" fill={filled ? color : 'none'} />
        </>
      );
      break;
    case 'offline':
      body = (
        <>
          <circle cx="12" cy="12" r="9" />
          <polyline points="8.2 12.2 10.9 14.9 15.8 9.6" />
        </>
      );
      break;
    case 'plus':
      body = (<><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>);
      break;
    case 'heart':
    case 'spark':
      body = <path d="M12 2.8l2.5 6.7 6.7 2.5-6.7 2.5L12 21.2l-2.5-6.7L2.8 12l6.7-2.5z" fill={filled ? color : 'none'} />;
      break;
    case 'bookmark':
      body = <path d="M6.5 3.5h11a1.5 1.5 0 0 1 1.5 1.5v16l-7-4.3-7 4.3V5a1.5 1.5 0 0 1 1.5-1.5z" fill={filled ? color : 'none'} />;
      break;
    case 'note':
      body = filled ? (
        <path d="M4.5 5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2z" fill={color} />
      ) : (
        <>
          <rect x="4.5" y="3.5" width="15" height="17" rx="2" />
          <line x1="8.5" y1="9" x2="15.5" y2="9" />
          <line x1="8.5" y1="13" x2="15.5" y2="13" />
          <line x1="8.5" y1="17" x2="12.5" y2="17" />
        </>
      );
      break;
    case 'pdf':
      body = (
        <>
          <path d="M14 2.5H7a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7.5z" />
          <polyline points="14 2.5 14 7.5 19 7.5" />
          <line x1="8.5" y1="12.5" x2="15.5" y2="12.5" />
          <line x1="8.5" y1="16" x2="13" y2="16" />
        </>
      );
      break;
    case 'share':
      body = (<><path d="M4 13v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6" /><polyline points="8 7 12 3 16 7" /><line x1="12" y1="3" x2="12" y2="15" /></>);
      break;
    case 'play':
      body = <polygon points="7 4.5 19.5 12 7 19.5" fill={color} />;
      break;
    case 'pause':
      body = (<><rect x="6.5" y="4.5" width="3.8" height="15" rx="1" fill={color} /><rect x="13.7" y="4.5" width="3.8" height="15" rx="1" fill={color} /></>);
      break;
    case 'grid':
      body = (
        <>
          <rect x="3.5" y="3.5" width="7" height="7" rx="1.4" fill={filled ? color : 'none'} />
          <rect x="13.5" y="3.5" width="7" height="7" rx="1.4" fill={filled ? color : 'none'} />
          <rect x="3.5" y="13.5" width="7" height="7" rx="1.4" fill={filled ? color : 'none'} />
          <rect x="13.5" y="13.5" width="7" height="7" rx="1.4" fill={filled ? color : 'none'} />
        </>
      );
      break;
    case 'settings':
      body = (
        <>
          <line x1="4" y1="7" x2="13" y2="7" /><circle cx="16" cy="7" r="2.2" fill={filled ? color : 'none'} /><line x1="18.2" y1="7" x2="20" y2="7" />
          <line x1="4" y1="17" x2="5.8" y2="17" /><circle cx="8" cy="17" r="2.2" fill={filled ? color : 'none'} /><line x1="10.2" y1="17" x2="20" y2="17" />
        </>
      );
      break;
    case 'search':
      body = (<><circle cx="10.8" cy="10.8" r="6.8" /><line x1="16" y1="16" x2="20.5" y2="20.5" /></>);
      break;
    case 'back':
      body = <polyline points="14.5 5.5 8 12 14.5 18.5" />;
      break;
    case 'chevronRight':
      body = <polyline points="9.5 5.5 16 12 9.5 18.5" />;
      break;
    case 'arrowRight':
      body = (<><line x1="5" y1="12" x2="19" y2="12" /><polyline points="13 6 19 12 13 18" /></>);
      break;
    case 'up':
      body = <polyline points="6 14.5 12 8.5 18 14.5" />;
      break;
    case 'down':
      body = <polyline points="6 9.5 12 15.5 18 9.5" />;
      break;
    case 'close':
      body = (<><line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" /></>);
      break;
    case 'quote':
      body = (<><path d="M5.5 11.5h4.5v5H5.5z" fill={color} /><path d="M5.5 11.5c0-3 1.4-4.8 4-5.5" /><path d="M14 11.5h4.5v5H14z" fill={color} /><path d="M14 11.5c0-3 1.4-4.8 4-5.5" /></>);
      break;
    case 'sun':
      body = (
        <>
          <circle cx="12" cy="12" r="4.2" fill={filled ? color : 'none'} />
          <line x1="12" y1="2.5" x2="12" y2="5" /><line x1="12" y1="19" x2="12" y2="21.5" />
          <line x1="2.5" y1="12" x2="5" y2="12" /><line x1="19" y1="12" x2="21.5" y2="12" />
          <line x1="5.3" y1="5.3" x2="7.1" y2="7.1" /><line x1="16.9" y1="16.9" x2="18.7" y2="18.7" />
          <line x1="5.3" y1="18.7" x2="7.1" y2="16.9" /><line x1="16.9" y1="7.1" x2="18.7" y2="5.3" />
        </>
      );
      break;
    case 'moon':
      body = <path d="M20.2 14.8A8.3 8.3 0 0 1 9.2 3.8a8.4 8.4 0 1 0 11 11z" fill={filled ? color : 'none'} />;
      break;
    case 'type':
      body = (<><polyline points="4.5 7.5 4.5 4.5 19.5 4.5 19.5 7.5" /><line x1="12" y1="4.5" x2="12" y2="19.5" /><line x1="8.5" y1="19.5" x2="15.5" y2="19.5" /></>);
      break;
    case 'trash':
      body = (<><polyline points="4 7 20 7" /><path d="M9 7V4.5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1V7" /><path d="M6.5 7l1 12.5a1.5 1.5 0 0 0 1.5 1.4h6a1.5 1.5 0 0 0 1.5-1.4L17.5 7" /></>);
      break;
    case 'copy':
      body = (<><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5" /></>);
      break;
  }

  return React.createElement('svg', common, body);
});