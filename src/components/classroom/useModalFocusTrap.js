import { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * خطاف موحّد لحبس التركيز (Focus Trap) ودعم زر الإغلاق (Escape) وإعادة التركيز
 * لجميع النوافذ والأدراج الحوارية داخل غرفة الحلقة المباشرة.
 */
export default function useModalFocusTrap(isOpen, onClose, { disableEscape = false } = {}) {
  const containerRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const disableEscapeRef = useRef(disableEscape);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    disableEscapeRef.current = disableEscape;
  }, [disableEscape]);

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return undefined;

    const previousFocus = document.activeElement;

    const rafId = window.requestAnimationFrame(() => {
      const dialog = containerRef.current;
      if (!dialog) return;
      if (dialog.contains(document.activeElement)) return;
      const focusables = Array.from(dialog.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
        (el) => el.offsetParent !== null
      );
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        dialog.focus?.();
      }
    });

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (!disableEscapeRef.current && onCloseRef.current) {
          e.preventDefault();
          e.stopPropagation();
          onCloseRef.current();
        }
        return;
      }

      if (e.key !== 'Tab') return;
      const dialog = containerRef.current;
      if (!dialog) return;

      const focusables = Array.from(dialog.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement
      );
      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];

      if (e.shiftKey) {
        if (document.activeElement === first || !dialog.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !dialog.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', handleKeyDown);
      if (previousFocus && typeof previousFocus.focus === 'function') {
        try {
          previousFocus.focus();
        } catch {
          // ignore unmounted element
        }
      }
    };
  }, [isOpen]);

  return containerRef;
}
