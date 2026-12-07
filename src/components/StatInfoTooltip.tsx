import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';

interface StatInfoTooltipProps {
  title?: string;
  description: string;
  size?: 'sm' | 'xs';
  className?: string;
}

interface TooltipCoords {
  top: number;
  left: number;
  arrowLeft: number;
  placement: 'top' | 'bottom';
}

export function StatInfoTooltip({
  title,
  description,
  size = 'sm',
  className = '',
}: StatInfoTooltipProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<TooltipCoords | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const tooltipId = useId();

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl) return;

    const rect = triggerEl.getBoundingClientRect();
    const tooltipEl = tooltipRef.current;
    const tooltipW = tooltipEl ? tooltipEl.offsetWidth : 248;
    const tooltipH = tooltipEl ? tooltipEl.offsetHeight : 72;
    const margin = 12;
    const gap = 8;

    const centerX = rect.left + rect.width / 2;
    let left = centerX - tooltipW / 2;
    left = Math.max(margin, Math.min(left, window.innerWidth - tooltipW - margin));

    const placement: 'top' | 'bottom' =
      rect.top - tooltipH - gap >= margin ? 'top' : 'bottom';
    const top =
      placement === 'top' ? rect.top - tooltipH - gap : rect.bottom + gap;

    const arrowLeft = Math.max(14, Math.min(tooltipW - 14, centerX - left));

    setCoords({ top, left, arrowLeft, placement });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition, title, description]);

  useEffect(() => {
    if (!open) return;
    const handleReposition = () => updatePosition();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const handlePointerDown = (e: MouseEvent) => {
      if (triggerRef.current && !triggerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    window.addEventListener('scroll', handleReposition, true);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);

    return () => {
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open, updatePosition]);

  const iconSizeClass = size === 'xs' ? 'w-3 h-3' : 'w-3.5 h-3.5';

  return (
    <span className={`inline-flex items-center align-middle ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={title ? `Info: ${title}` : 'Stat explanation'}
        aria-describedby={open ? tooltipId : undefined}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className="inline-flex items-center justify-center rounded-full text-[#8DA398] hover:text-[#F5C451] focus-visible:text-[#F5C451] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#F5C451] transition-colors cursor-help"
      >
        <Info className={iconSizeClass} aria-hidden="true" />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={tooltipRef}
            id={tooltipId}
            role="tooltip"
            style={{
              position: 'fixed',
              top: coords ? `${coords.top}px` : '-9999px',
              left: coords ? `${coords.left}px` : '-9999px',
              opacity: coords ? 1 : 0,
            }}
            className="z-[100] pointer-events-none w-[248px] max-w-[calc(100vw-24px)] rounded-lg bg-[#081C15] border border-[#2A5E49] px-3 py-2 text-left shadow-xl transition-opacity duration-100"
          >
            {title && (
              <div className="text-[11px] font-semibold text-[#F5C451] mb-0.5 leading-snug">
                {title}
              </div>
            )}
            <p className="text-[11px] font-normal text-[#E6ECE9] leading-relaxed">
              {description}
            </p>
            {coords && (
              <span
                aria-hidden="true"
                style={{ left: `${coords.arrowLeft}px` }}
                className={`absolute w-2 h-2 -ml-1 rotate-45 bg-[#081C15] border-[#2A5E49] ${
                  coords.placement === 'top'
                    ? '-bottom-1 border-r border-b'
                    : '-top-1 border-l border-t'
                }`}
              />
            )}
          </div>,
          document.body,
        )}
    </span>
  );
}
