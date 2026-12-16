import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

/**
 * Custom dropdowns for the admin dashboard.
 *
 * - `Select`: a single-choice listbox (WAI-ARIA "select-only combobox").
 * - `Combobox`: a free-text input with suggestions.
 *
 * The menu renders in a portal with fixed positioning, so scrolling panels
 * (the project editor) never clip it; it flips above the trigger near the
 * bottom of the screen. On phones the Select opens as a bottom sheet with
 * large touch targets instead of a small popover.
 */

export type SelectOption<T extends string = string> = {
  value: T;
  label: string;
  description?: string;
  disabled?: boolean;
  /** Small trailing text, e.g. a count or "occupied". */
  meta?: string;
};

const MOBILE_QUERY = "(max-width: 639px)";

function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(() => typeof window !== "undefined" && window.matchMedia(MOBILE_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(MOBILE_QUERY);
    const update = () => setMobile(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return mobile;
}

type MenuPosition = { left: number; width: number; top?: number; bottom?: number; maxHeight: number };

/** Keeps a fixed-position menu attached to its trigger while the page or any panel scrolls. */
function useAnchoredPosition(anchor: RefObject<HTMLElement | null>, open: boolean, preferredHeight = 320): MenuPosition | null {
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const update = useCallback(() => {
    const element = anchor.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const gap = 6;
    const margin = 12;
    const below = window.innerHeight - rect.bottom - gap - margin;
    const above = rect.top - gap - margin;
    const width = Math.max(rect.width, 200);
    const left = Math.min(Math.max(margin, rect.left), window.innerWidth - width - margin);
    if (below >= Math.min(preferredHeight, 200) || below >= above) {
      setPosition({ left, width, top: rect.bottom + gap, maxHeight: Math.max(120, Math.min(preferredHeight, below)) });
    } else {
      setPosition({ left, width, bottom: window.innerHeight - rect.top + gap, maxHeight: Math.max(120, Math.min(preferredHeight, above)) });
    }
  }, [anchor, preferredHeight]);

  useLayoutEffect(() => {
    if (!open) return;
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, update]);

  return open ? position : null;
}

/** Closes when a pointer goes down outside every given element. */
function useOutsidePointer(refs: RefObject<HTMLElement | null>[], active: boolean, onOutside: () => void) {
  useEffect(() => {
    if (!active) return;
    const handler = (event: PointerEvent) => {
      const target = event.target as Node;
      if (refs.some((ref) => ref.current?.contains(target))) return;
      onOutside();
    };
    document.addEventListener("pointerdown", handler);
    return () => document.removeEventListener("pointerdown", handler);
  }, [refs, active, onOutside]);
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className={`h-4 w-4 shrink-0 text-neutral-500 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path d="M5 7.5 10 12.5 15 7.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Check() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M4.5 10.5 8.5 14.5 15.5 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const triggerBase =
  "group flex w-full items-center justify-between gap-3 rounded-xl border bg-white/[0.03] px-4 text-left text-base text-white transition-colors sm:text-sm focus:outline-none focus-visible:border-white/50 focus-visible:ring-2 focus-visible:ring-white/10 disabled:cursor-not-allowed disabled:opacity-40";

export function Select<T extends string>({
  value,
  options,
  onChange,
  label,
  placeholder = "Select…",
  className = "",
  id,
  disabled,
  size = "md",
}: {
  value: T | "";
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  /** Accessible name; also the bottom-sheet title on phones. */
  label: string;
  placeholder?: string;
  className?: string;
  id?: string;
  disabled?: boolean;
  size?: "sm" | "md";
}) {
  const autoId = useId();
  const triggerId = id ?? `${autoId}-trigger`;
  const listId = `${autoId}-list`;
  const optionId = (index: number) => `${autoId}-opt-${index}`;

  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const typeahead = useRef({ text: "", timer: 0 });
  const mobile = useIsMobile();
  const position = useAnchoredPosition(triggerRef, open && !mobile);

  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const enabledIndexes = useMemo(() => options.flatMap((option, index) => (option.disabled ? [] : [index])), [options]);

  const close = useCallback((refocus = true) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus({ preventScroll: true });
  }, []);

  const openMenu = (start?: number) => {
    if (disabled || options.length === 0) return;
    setActive(start ?? (selectedIndex >= 0 ? selectedIndex : (enabledIndexes[0] ?? -1)));
    setOpen(true);
  };

  const choose = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    onChange(option.value);
    close();
  };

  const closeOutside = useCallback(() => close(false), [close]);
  const outsideRefs = useMemo(() => [triggerRef, menuRef], []);
  useOutsidePointer(outsideRefs, open, closeOutside);

  // Focus the list when it opens so arrow keys and typeahead work immediately.
  useEffect(() => {
    if (open) listRef.current?.focus({ preventScroll: true });
  }, [open, mobile]);

  // Keep the active option in view.
  useEffect(() => {
    if (!open || active < 0) return;
    document.getElementById(optionId(active))?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active]);

  // Lock page scroll behind the mobile sheet.
  useEffect(() => {
    if (!open || !mobile) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open, mobile]);

  const step = (delta: number) => {
    if (enabledIndexes.length === 0) return;
    const current = enabledIndexes.indexOf(active);
    const next = current < 0 ? (delta > 0 ? 0 : enabledIndexes.length - 1) : Math.min(enabledIndexes.length - 1, Math.max(0, current + delta));
    setActive(enabledIndexes[next]);
  };

  const onTypeahead = (key: string) => {
    window.clearTimeout(typeahead.current.timer);
    typeahead.current.text += key.toLowerCase();
    typeahead.current.timer = window.setTimeout(() => (typeahead.current.text = ""), 600);
    const match = enabledIndexes.find((index) => options[index].label.toLowerCase().startsWith(typeahead.current.text));
    if (match !== undefined) setActive(match);
  };

  const onTriggerKey = (event: ReactKeyboardEvent) => {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
      event.preventDefault();
      openMenu(event.key === "ArrowUp" ? enabledIndexes[enabledIndexes.length - 1] : undefined);
    }
  };

  const onListKey = (event: ReactKeyboardEvent) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        step(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        step(-1);
        break;
      case "Home":
        event.preventDefault();
        setActive(enabledIndexes[0] ?? -1);
        break;
      case "End":
        event.preventDefault();
        setActive(enabledIndexes[enabledIndexes.length - 1] ?? -1);
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        choose(active);
        break;
      case "Escape":
        event.preventDefault();
        // Keep the Escape from also closing a dialog behind the menu.
        event.stopPropagation();
        close();
        break;
      case "Tab":
        close(false);
        break;
      default:
        if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) onTypeahead(event.key);
    }
  };

  const list = (
    <ul
      ref={listRef}
      id={listId}
      role="listbox"
      tabIndex={-1}
      aria-labelledby={triggerId}
      aria-activedescendant={active >= 0 ? optionId(active) : undefined}
      onKeyDown={onListKey}
      className={`overflow-y-auto overscroll-contain focus:outline-none ${mobile ? "px-2 pb-2" : "p-1.5"}`}
      style={mobile ? undefined : { maxHeight: position?.maxHeight }}
    >
      {options.map((option, index) => {
        const isSelected = index === selectedIndex;
        const isActive = index === active;
        return (
          <li
            key={option.value || `empty-${index}`}
            id={optionId(index)}
            role="option"
            aria-selected={isSelected}
            aria-disabled={option.disabled || undefined}
            onPointerMove={() => !option.disabled && setActive(index)}
            onClick={() => choose(index)}
            className={`flex cursor-pointer items-start gap-3 rounded-lg transition-colors ${mobile ? "px-3 py-3.5" : "px-3 py-2"} ${
              option.disabled ? "cursor-not-allowed opacity-40" : isActive ? "bg-white/10" : ""
            }`}
          >
            <span className={`mt-0.5 ${isSelected ? "text-white" : "text-transparent"}`}>
              <Check />
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block ${mobile ? "text-base" : "text-sm"} ${isSelected ? "text-white" : "text-neutral-200"}`}>{option.label}</span>
              {option.description && <span className="mt-0.5 block text-xs leading-snug text-neutral-500">{option.description}</span>}
            </span>
            {option.meta && <span className="mt-0.5 shrink-0 text-[10px] uppercase tracking-widest text-neutral-500">{option.meta}</span>}
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={label}
        disabled={disabled}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={onTriggerKey}
        className={`${triggerBase} ${size === "sm" ? "min-h-10 py-2" : "min-h-11 py-2.5"} ${
          open ? "border-white/40 bg-white/[0.06]" : "border-white/10 hover:border-white/25"
        } ${className}`}
      >
        <span className={`min-w-0 truncate ${selected ? "" : "text-neutral-500"}`}>{selected?.label ?? placeholder}</span>
        <Chevron open={open} />
      </button>

      {open &&
        createPortal(
          mobile ? (
            <div className="fixed inset-0 z-[130] flex items-end bg-black/70 backdrop-blur-sm animate-[admin-fade_150ms_ease-out]">
              <div
                ref={menuRef}
                className="flex max-h-[75vh] w-full flex-col rounded-t-3xl border-t border-white/10 bg-neutral-950 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-2xl animate-[admin-sheet_220ms_cubic-bezier(0.2,0.8,0.2,1)]"
              >
                <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-white/20" aria-hidden="true" />
                <div className="flex items-center justify-between px-5 pb-2 pt-3">
                  <p className="text-[11px] uppercase tracking-[0.25em] text-neutral-400">{label}</p>
                  <button type="button" onClick={() => close()} className="min-h-10 px-2 text-xs uppercase tracking-widest text-neutral-400">
                    Done
                  </button>
                </div>
                {list}
              </div>
            </div>
          ) : (
            position && (
              <div
                ref={menuRef}
                className="fixed z-[130] overflow-hidden rounded-xl border border-white/10 bg-neutral-950/95 shadow-2xl shadow-black/60 backdrop-blur-xl animate-[admin-pop_120ms_ease-out]"
                style={{ left: position.left, width: position.width, top: position.top, bottom: position.bottom }}
              >
                {list}
              </div>
            )
          ),
          document.body,
        )}
    </>
  );
}

/** Free-text input with a suggestion list (replaces the native datalist, which is unstyled and awkward on phones). */
export function Combobox({
  id,
  value,
  onChange,
  suggestions,
  placeholder,
  maxLength,
  required,
  className = "",
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  suggestions: string[];
  placeholder?: string;
  maxLength?: number;
  required?: boolean;
  className?: string;
}) {
  const listId = `${id}-suggestions`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const position = useAnchoredPosition(inputRef, open, 260);

  const matches = useMemo(() => {
    const needle = value.trim().toLowerCase();
    const unique = [...new Set(suggestions.filter(Boolean))].sort((a, b) => a.localeCompare(b));
    return unique.filter((entry) => !needle || (entry.toLowerCase().includes(needle) && entry.toLowerCase() !== needle));
  }, [suggestions, value]);

  const showMenu = open && matches.length > 0;
  const closeMenu = useCallback(() => setOpen(false), []);
  const outsideRefs = useMemo(() => [inputRef, menuRef], []);
  useOutsidePointer(outsideRefs, showMenu, closeMenu);

  const pick = (entry: string) => {
    onChange(entry);
    setOpen(false);
    setActive(-1);
    inputRef.current?.focus();
  };

  const onKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((current) => Math.min(matches.length - 1, current + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current) => Math.max(0, current - 1));
    } else if (event.key === "Enter" && showMenu && active >= 0) {
      event.preventDefault();
      pick(matches[active]);
    } else if (event.key === "Escape" && showMenu) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <>
      <input
        ref={inputRef}
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showMenu}
        aria-controls={showMenu ? listId : undefined}
        aria-activedescendant={showMenu && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        className={className}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        required={required}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKey}
      />
      {showMenu &&
        position &&
        createPortal(
          <div
            ref={menuRef}
            className="fixed z-[130] overflow-hidden rounded-xl border border-white/10 bg-neutral-950/95 shadow-2xl shadow-black/60 backdrop-blur-xl animate-[admin-pop_120ms_ease-out]"
            style={{ left: position.left, width: position.width, top: position.top, bottom: position.bottom }}
          >
            <p className="px-4 pb-1 pt-2.5 text-[10px] uppercase tracking-[0.2em] text-neutral-500">Used before</p>
            <ul id={listId} role="listbox" className="overflow-y-auto overscroll-contain p-1.5" style={{ maxHeight: position.maxHeight - 30 }}>
              {matches.map((entry, index) => (
                <li
                  key={entry}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === active}
                  // Keep focus in the input while choosing.
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => pick(entry)}
                  onPointerMove={() => setActive(index)}
                  className={`cursor-pointer rounded-lg px-3 py-2.5 text-base text-neutral-200 sm:py-2 sm:text-sm ${index === active ? "bg-white/10 text-white" : ""}`}
                >
                  {entry}
                </li>
              ))}
            </ul>
          </div>,
          document.body,
        )}
    </>
  );
}

/** Accessible on/off switch. */
export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group flex min-h-11 w-full items-center justify-between gap-4 text-left disabled:cursor-not-allowed disabled:opacity-40"
    >
      <span className="min-w-0">
        <span className="block text-sm text-neutral-200">{label}</span>
        {description && <span className="block text-xs text-neutral-500">{description}</span>}
      </span>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-200 ${
          checked ? "border-white bg-white" : "border-white/20 bg-white/[0.06] group-hover:border-white/40"
        }`}
      >
        <span
          className={`absolute h-4.5 w-4.5 rounded-full shadow transition-transform duration-200 ${
            checked ? "translate-x-[22px] bg-black" : "translate-x-[3px] bg-neutral-400"
          }`}
        />
      </span>
    </button>
  );
}
