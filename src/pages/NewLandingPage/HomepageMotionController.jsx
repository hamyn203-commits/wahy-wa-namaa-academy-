import { useEffect } from 'react';

export default function HomepageMotionController() {
  useEffect(() => {
    const root = document.querySelector('.wn-approved-home');
    if (!root) return undefined;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const finePointer = window.matchMedia('(pointer: fine)').matches;
    const sections = Array.from(root.querySelectorAll(':scope > section'));
    const heroVisual = root.querySelector('.wn-approved-hero__visual');

    sections.forEach((section) => section.classList.add('wn-motion-ready'));

    if (reduceMotion) {
      sections.forEach((section) => section.classList.add('is-visible'));
      return undefined;
    }

    const hashId = window.location.hash ? decodeURIComponent(window.location.hash.slice(1)) : '';
    const hashTarget = hashId ? document.getElementById(hashId) : null;
    const hashSection = hashTarget?.closest?.('.wn-approved-home > section') || null;
    const hashIndex = hashSection ? sections.indexOf(hashSection) : -1;

    const revealObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            revealObserver.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.06, rootMargin: '0px 0px -4% 0px' },
    );

    const initialCutoff = window.innerHeight * 1.08;
    sections.forEach((section, index) => {
      const rect = section.getBoundingClientRect();
      if (index === 0 || rect.top < initialCutoff || (hashIndex >= 0 && index <= hashIndex)) {
        section.classList.add('is-visible');
      } else {
        revealObserver.observe(section);
      }
    });

    // Ensure keyboard focus (Tab) never lands on an unrevealed section
    const onFocusIn = (event) => {
      const focusedSection = event.target?.closest?.('.wn-approved-home > section.wn-motion-ready');
      if (focusedSection && !focusedSection.classList.contains('is-visible')) {
        focusedSection.classList.add('is-visible');
        revealObserver.unobserve(focusedSection);
      }
    };
    root.addEventListener('focusin', onFocusIn);

    let rafId = 0;
    const onScroll = () => {
      if (!heroVisual) return;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const shift = Math.min(window.scrollY * 0.035, 16);
        heroVisual.style.setProperty('--wn-parallax-y', `${shift}px`);
      });
    };

    let onPointerMove;
    let onPointerLeave;
    let onPointerEnter;
    let onResize;
    let pointerRafId = 0;
    let cachedRect = null;

    if (heroVisual && finePointer) {
      const updateRect = () => {
        if (heroVisual) cachedRect = heroVisual.getBoundingClientRect();
      };

      onPointerEnter = updateRect;
      onResize = updateRect;

      onPointerMove = (event) => {
        if (!cachedRect) updateRect();
        cancelAnimationFrame(pointerRafId);
        pointerRafId = requestAnimationFrame(() => {
          if (!cachedRect || cachedRect.width === 0 || cachedRect.height === 0) return;
          const x = (event.clientX - cachedRect.left) / cachedRect.width - 0.5;
          const y = (event.clientY - cachedRect.top) / cachedRect.height - 0.5;
          heroVisual.style.setProperty('--wn-tilt-x', `${(-y * 3.2).toFixed(2)}deg`);
          heroVisual.style.setProperty('--wn-tilt-y', `${(x * 4.2).toFixed(2)}deg`);
          heroVisual.style.setProperty('--wn-glow-x', `${((x + 0.5) * 100).toFixed(1)}%`);
          heroVisual.style.setProperty('--wn-glow-y', `${((y + 0.5) * 100).toFixed(1)}%`);
        });
      };

      onPointerLeave = () => {
        cancelAnimationFrame(pointerRafId);
        heroVisual.style.setProperty('--wn-tilt-x', '0deg');
        heroVisual.style.setProperty('--wn-tilt-y', '0deg');
        heroVisual.style.setProperty('--wn-glow-x', '50%');
        heroVisual.style.setProperty('--wn-glow-y', '38%');
        cachedRect = null;
      };

      heroVisual.addEventListener('pointerenter', onPointerEnter, { passive: true });
      heroVisual.addEventListener('pointermove', onPointerMove, { passive: true });
      heroVisual.addEventListener('pointerleave', onPointerLeave);
      window.addEventListener('resize', onResize, { passive: true });
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    return () => {
      revealObserver.disconnect();
      root.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(rafId);

      if (heroVisual && onPointerMove && onPointerLeave) {
        cancelAnimationFrame(pointerRafId);
        heroVisual.removeEventListener('pointerenter', onPointerEnter);
        heroVisual.removeEventListener('pointermove', onPointerMove);
        heroVisual.removeEventListener('pointerleave', onPointerLeave);
        window.removeEventListener('resize', onResize);
      }
    };
  }, []);

  return null;
}
