import { MoreHorizontal } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export interface OverflowMenuItem {
  key: string;
  label: string;
  icon?: ReactNode;
  /** Secondary text shown at the right (e.g. a version or current value). */
  hint?: string;
  onSelect?: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** Renders a check mark; for on/off options such as "Review all lines". */
  checked?: boolean;
  /** Draws a divider above this item. */
  dividerBefore?: boolean;
  /** Custom content instead of a button (e.g. a slider or text field); `close` dismisses the menu. */
  render?: (close: () => void) => ReactNode;
}

interface OverflowMenuProps {
  items: OverflowMenuItem[];
  label: string;
  /** Custom trigger content; defaults to a ⋯ icon. */
  trigger?: ReactNode;
  triggerClassName?: string;
  id?: string;
  disabled?: boolean;
}

/** Text inputs (not buttons, checkboxes or sliders): focusing one opens the on-screen keyboard. */
function isTextField(el: Element): boolean {
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !/^(button|submit|reset|checkbox|radio|range|color|file|image)$/.test(el.type);
  return (el as HTMLElement).isContentEditable === true;
}

/**
 * Compact "⋯" menu for secondary actions. Positioned with `position: fixed` so it is never
 * clipped by scrolling panes, and closes on outside tap, Escape, or selection.
 */
export function OverflowMenu({
  items,
  label,
  trigger,
  triggerClassName = 'btn btn-ghost btn-icon',
  id,
  disabled = false,
}: OverflowMenuProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{
    top: number;
    left?: number;
    right?: number;
    maxHeight: number;
  } | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  const close = useCallback(() => setOpen(false), []);

  /** When a text field inside the menu was last touched (ms); see isTypingInMenu. */
  const fieldTouchedAtRef = useRef(0);

  /**
   * True while a text field inside the open menu has focus (the on-screen keyboard is up), or
   * was tapped in the last 1.5 s: iPad/iPhone Safari may scroll and resize the page for the
   * keyboard before the field reports focus.
   */
  const isTypingInMenu = () => {
    if (Date.now() - fieldTouchedAtRef.current < 1500) return true;
    const active = document.activeElement;
    return !!active && !!menuRef.current?.contains(active) && isTextField(active);
  };

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;
    const place = () => {
      // The on-screen keyboard resizes the viewport: keep the menu where it is while typing
      if (isTypingInMenu()) return;
      const r = buttonRef.current!.getBoundingClientRect();
      const top = r.bottom + 6;
      const maxHeight = Math.max(160, window.innerHeight - top - 12);
      // Right-align to the trigger when there is room (⋯ buttons); otherwise left-align
      // (e.g. a flagged word near the left edge) so the menu never leaves the screen.
      const approxWidth = Math.min(320, window.innerWidth - 16);
      if (r.right - approxWidth >= 8) {
        setPos({ top, right: Math.max(8, window.innerWidth - r.right), maxHeight });
      } else {
        setPos({ top, left: Math.max(8, Math.min(r.left, window.innerWidth - approxWidth - 8)), maxHeight });
      }
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      const t = e.target;
      if (t instanceof Node && menuRef.current?.contains(t)) {
        if (t instanceof Element && isTextField(t)) fieldTouchedAtRef.current = Date.now();
        return;
      }
      if (t instanceof Node && buttonRef.current?.contains(t)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
        buttonRef.current?.focus();
      }
    };
    const onScroll = (e: Event) => {
      // Scroll events can come from window/visualViewport, which are not DOM nodes
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) return;
      // Typing in a field inside the menu (e.g. "Replace with…"): iPad/iPhone Safari scrolls the
      // page to keep the field above the on-screen keyboard. Closing here would remove the
      // field and dismiss the keyboard immediately, so stay open while the field has focus.
      if (isTypingInMenu()) return;
      close();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    // Focus first enabled item for keyboard users (without scrolling, which would close the menu)
    requestAnimationFrame(() => {
      menuRef.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus({ preventScroll: true });
    });
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      fieldTouchedAtRef.current = 0;
    };
  }, [open, close]);

  const onMenuKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const buttons = [
      ...(menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? []),
    ];
    const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'ArrowDown' ? idx + 1 : idx - 1;
    buttons[(next + buttons.length) % buttons.length]?.focus();
  };

  return (
    <>
      <button
        ref={buttonRef}
        id={id}
        type="button"
        className={triggerClassName}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        {trigger ?? <MoreHorizontal size={18} />}
      </button>

      {open && pos && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          className="overflow-menu"
          style={{ top: pos.top, left: pos.left, right: pos.right, maxHeight: pos.maxHeight }}
          onKeyDown={onMenuKeyDown}
        >
          {items.map((item) => (
            <div key={item.key}>
              {item.dividerBefore && <div className="overflow-menu-divider" role="separator" />}
              {item.render ? (
                <div className="overflow-menu-custom">{item.render(close)}</div>
              ) : (
                <button
                  type="button"
                  role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                  aria-checked={item.checked}
                  className={`overflow-menu-item ${item.danger ? 'danger' : ''}`}
                  disabled={item.disabled}
                  onClick={() => {
                    close();
                    item.onSelect?.();
                  }}
                >
                  <span className="overflow-menu-icon" aria-hidden="true">
                    {item.checked !== undefined ? (item.checked ? '✓' : '') : item.icon}
                  </span>
                  <span className="overflow-menu-label">{item.label}</span>
                  {item.hint && <span className="overflow-menu-hint">{item.hint}</span>}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
