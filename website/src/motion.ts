// GPU-composited motion choreography & micro-interaction controller
// Built on ui-ux-pro-max motion tokens and strict prefers-reduced-motion compliance.

export interface MotionHandle {
  teardown: () => void;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function supportsFinePointer(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: fine) and (hover: hover)').matches
  );
}

export function initPageMotion(): MotionHandle {
  const cleanups: Array<() => void> = [];

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { teardown: () => {} };
  }

  const reduced = prefersReducedMotion();
  const revealNodes = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'));

  if (reduced || typeof IntersectionObserver === 'undefined') {
    document.documentElement.classList.remove('js-motion-ready');
    revealNodes.forEach((node) => node.classList.add('reveal-visible'));
    return { teardown: () => {} };
  }

  document.documentElement.classList.add('js-motion-ready');

  const viewportHeight = window.innerHeight || 900;

  // Reveal elements already within or above the initial viewport immediately on next frame
  const initiallyVisible: HTMLElement[] = [];
  const deferredNodes: HTMLElement[] = [];

  revealNodes.forEach((node) => {
    if (node.classList.contains('reveal-visible')) return;
    const rect = node.getBoundingClientRect();
    if (rect.top < viewportHeight * 0.96) {
      initiallyVisible.push(node);
    } else {
      deferredNodes.push(node);
    }
  });

  const rafInitial = window.requestAnimationFrame(() => {
    initiallyVisible.forEach((node) => node.classList.add('reveal-visible'));
  });
  cleanups.push(() => window.cancelAnimationFrame(rafInitial));

  // Scroll-triggered staggered reveal via IntersectionObserver
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const target = entry.target as HTMLElement;
        target.classList.add('reveal-visible');
        observer.unobserve(target);
      }
    },
    {
      threshold: 0.08,
      rootMargin: '0px 0px -36px 0px',
    }
  );

  deferredNodes.forEach((node) => observer.observe(node));
  cleanups.push(() => observer.disconnect());

  // Safety pass: ensure any element scrolled past is never left hidden
  const revealPassedNodes = (): void => {
    const vh = window.innerHeight || 900;
    for (const node of deferredNodes) {
      if (node.classList.contains('reveal-visible')) continue;
      const rect = node.getBoundingClientRect();
      if (rect.top <= vh + 24) {
        node.classList.add('reveal-visible');
        observer.unobserve(node);
      }
    }
  };

  // Top scroll progress hairline bar (compositor-only scaleX)
  const progressBar = document.getElementById('scroll-progress-bar');
  let scrollTicking = false;

  const updateScrollProgress = (): void => {
    scrollTicking = false;
    const doc = document.documentElement;
    const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
    const ratio = Math.min(1, Math.max(0, window.scrollY / maxScroll));
    if (progressBar) {
      progressBar.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }
    revealPassedNodes();
  };

  const onScroll = (): void => {
    if (scrollTicking) return;
    scrollTicking = true;
    window.requestAnimationFrame(updateScrollProgress);
  };

  updateScrollProgress();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  cleanups.push(() => {
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onScroll);
  });

  // Subtle pointer spotlight hairline sheen & clamped magnetic CTA (desktop fine pointer only)
  if (supportsFinePointer()) {
    const spotlightCards = Array.from(document.querySelectorAll<HTMLElement>('.spotlight-card'));
    for (const card of spotlightCards) {
      let frameId: number | null = null;
      const onMove = (event: PointerEvent): void => {
        if (frameId !== null) return;
        const clientX = event.clientX;
        const clientY = event.clientY;
        frameId = window.requestAnimationFrame(() => {
          frameId = null;
          const rect = card.getBoundingClientRect();
          card.style.setProperty('--mx', `${(clientX - rect.left).toFixed(1)}px`);
          card.style.setProperty('--my', `${(clientY - rect.top).toFixed(1)}px`);
        });
      };
      const onLeave = (): void => {
        if (frameId !== null) {
          window.cancelAnimationFrame(frameId);
          frameId = null;
        }
      };
      card.addEventListener('pointermove', onMove, { passive: true });
      card.addEventListener('pointerleave', onLeave, { passive: true });
      cleanups.push(() => {
        if (frameId !== null) window.cancelAnimationFrame(frameId);
        card.removeEventListener('pointermove', onMove);
        card.removeEventListener('pointerleave', onLeave);
      });
    }

    const magneticNodes = Array.from(document.querySelectorAll<HTMLElement>('[data-magnetic]'));
    for (const node of magneticNodes) {
      let magFrame: number | null = null;
      const onMove = (event: PointerEvent): void => {
        if (magFrame !== null) return;
        const clientX = event.clientX;
        const clientY = event.clientY;
        magFrame = window.requestAnimationFrame(() => {
          magFrame = null;
          const rect = node.getBoundingClientRect();
          const dx = ((clientX - (rect.left + rect.width / 2)) / Math.max(1, rect.width / 2)) * 3.5;
          const dy = ((clientY - (rect.top + rect.height / 2)) / Math.max(1, rect.height / 2)) * 2.5;
          node.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)`;
        });
      };
      const onLeave = (): void => {
        if (magFrame !== null) {
          window.cancelAnimationFrame(magFrame);
          magFrame = null;
        }
        node.style.transform = '';
      };
      node.addEventListener('pointermove', onMove, { passive: true });
      node.addEventListener('pointerleave', onLeave, { passive: true });
      cleanups.push(() => {
        if (magFrame !== null) window.cancelAnimationFrame(magFrame);
        node.removeEventListener('pointermove', onMove);
        node.removeEventListener('pointerleave', onLeave);
      });
    }
  }

  return {
    teardown: () => {
      for (const fn of cleanups) {
        fn();
      }
    },
  };
}
