import { t, tf, i18n } from '../i18n';
import { el, button } from '../ui';

/**
 * Guided tour: a spotlight ring over one area of the workbench at a time and a
 * floating card that explains it. Targets are found through `data-tour`
 * attributes; a stop whose target is not showing in the current layout is
 * skipped, or shown centered when it has `centerIfMissing`.
 */
export interface TourStop {
  /** Value of the target's `data-tour` attribute. Absent: a centered card. */
  target?: string;
  titleKey: string;
  textKey: string;
  centerIfMissing?: boolean;
}

export const TOUR_STOPS: TourStop[] = [
  { titleKey: 'tourWelcomeTitle', textKey: 'tourWelcomeText' },
  { target: 'book-panel', titleKey: 'tourBookPanelTitle', textKey: 'tourBookPanelText' },
  { target: 'pages', titleKey: 'tourPagesTitle', textKey: 'tourPagesText' },
  { target: 'inspector', titleKey: 'tourInspectorTitle', textKey: 'tourInspectorText' },
  { target: 'work-modes', titleKey: 'tourModesTitle', textKey: 'tourModesText' },
  { target: 'command-search', titleKey: 'tourCommandsTitle', textKey: 'tourCommandsText' },
  { target: 'preflight', titleKey: 'tourPreflightTitle', textKey: 'tourPreflightText' },
  { target: 'text-cleanup', titleKey: 'tourCleanupTitle', textKey: 'tourCleanupText', centerIfMissing: true },
  { target: 'export', titleKey: 'tourExportTitle', textKey: 'tourExportText' },
  { target: 'file-menu', titleKey: 'tourFileMenuTitle', textKey: 'tourFileMenuText' },
  { target: 'tour', titleKey: 'tourDoneTitle', textKey: 'tourDoneText' }
];

export const TOUR_SEEN_KEY = 'tok_tour_seen';
const FIRST_RUN_DELAY_MS = 600;
const BLOCKED_RETRY_MS = 1000;
const BLOCKED_GIVE_UP_MS = 60000;
const RING_PAD = 4;
const CARD_GAP = 12;
const EDGE = 8;

export function tourTarget(name: string): HTMLElement | null {
  const nodes = document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`);
  for (const n of Array.from(nodes)) if (isShowing(n)) return n;
  return null;
}

function isShowing(node: Element | null): node is HTMLElement {
  if (!node) return false;
  const r = node.getBoundingClientRect();
  return r.width > 4 && r.height > 4;
}

/** True while another dialog (welcome screen, wizard, settings, update notes) covers the workbench. */
function otherDialogOpen(own: HTMLElement | null): boolean {
  return Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"]')).some((d) => {
    if (d === own || !isShowing(d)) return false;
    // Closed overlays stay in the layout, faded out and click-through.
    const cs = getComputedStyle(d);
    return cs.visibility !== 'hidden' && cs.pointerEvents !== 'none' && parseFloat(cs.opacity) > 0.05;
  });
}

/** Card position next to the ring: below, above, start side, end side, then inside a large target. */
export function placeCard(
  r: { left: number; top: number; right: number; bottom: number; width: number; height: number },
  card: { w: number; h: number },
  view: { w: number; h: number }
): { left: number; top: number } {
  const clampX = (v: number) => Math.min(Math.max(EDGE, v), view.w - card.w - EDGE);
  const clampY = (v: number) => Math.min(Math.max(EDGE, v), view.h - card.h - EDGE);
  const centerX = clampX(r.left + r.width / 2 - card.w / 2);
  const centerY = clampY(r.top + r.height / 2 - card.h / 2);
  if (r.bottom + CARD_GAP + card.h < view.h - EDGE) return { left: centerX, top: r.bottom + CARD_GAP };
  if (r.top - CARD_GAP - card.h > EDGE) return { left: centerX, top: r.top - CARD_GAP - card.h };
  if (r.left - CARD_GAP - card.w > EDGE) return { left: r.left - CARD_GAP - card.w, top: centerY };
  if (r.right + CARD_GAP + card.w < view.w - EDGE) return { left: r.right + CARD_GAP, top: centerY };
  return { left: centerX, top: clampY(r.top + 60) };
}

export class GuidedTour {
  private shade: HTMLElement | null = null;
  private ring: HTMLElement | null = null;
  private card: HTMLElement | null = null;
  private stops: TourStop[] = [];
  private index = 0;
  private firstRunTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly onKey = (e: KeyboardEvent) => this.handleKey(e);
  private readonly onResize = () => this.place();

  public isOpen(): boolean {
    return this.card !== null;
  }

  /**
   * Starts the tour once, the first time a book is open. Waits while another
   * dialog is showing (the welcome screen, release notes) and gives up after a minute.
   */
  public scheduleFirstRun(): void {
    if (this.seen() || this.firstRunTimer || this.isOpen()) return;
    const startedAt = Date.now();
    const attempt = () => {
      this.firstRunTimer = null;
      if (this.seen() || this.isOpen()) return;
      if (otherDialogOpen(null)) {
        if (Date.now() - startedAt < BLOCKED_GIVE_UP_MS) this.firstRunTimer = setTimeout(attempt, BLOCKED_RETRY_MS);
        return;
      }
      this.start();
    };
    this.firstRunTimer = setTimeout(attempt, FIRST_RUN_DELAY_MS);
  }

  public start(): void {
    if (otherDialogOpen(this.card)) return;
    this.finish();
    this.stops = TOUR_STOPS.filter((s) => !s.target || s.centerIfMissing || tourTarget(s.target));
    this.index = 0;
    this.shade = el('div', 'tok-tour-shade');
    this.ring = el('div', 'tok-tour-ring', { 'aria-hidden': 'true' });
    this.card = el('div', 'tok-tour-card', { role: 'dialog', 'aria-modal': 'true', 'aria-live': 'polite' });
    document.body.append(this.shade, this.ring, this.card);
    try {
      localStorage.setItem(TOUR_SEEN_KEY, '1');
    } catch {
      /* without storage the tour simply starts again next time */
    }
    window.addEventListener('keydown', this.onKey, true);
    window.addEventListener('resize', this.onResize);
    this.draw();
  }

  public finish(): void {
    if (!this.card) return;
    this.shade?.remove();
    this.ring?.remove();
    this.card.remove();
    this.shade = this.ring = this.card = null;
    window.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('resize', this.onResize);
  }

  private seen(): boolean {
    try {
      return localStorage.getItem(TOUR_SEEN_KEY) === '1';
    } catch {
      return true;
    }
  }

  private go(n: number): void {
    if (n < 0) return;
    if (n >= this.stops.length) {
      this.finish();
      return;
    }
    this.index = n;
    this.draw();
  }

  private draw(): void {
    const card = this.card;
    if (!card) return;
    const stop = this.stops[this.index];
    const last = this.index === this.stops.length - 1;
    const title = t(stop.titleKey);
    card.setAttribute('aria-label', title);

    const head = el('div', 'tok-tour-head');
    head.append(
      el('strong', undefined, undefined, title),
      el('span', 'tok-tour-count', undefined, tf('tourCounter', { n: this.index + 1, total: this.stops.length }))
    );

    const foot = el('div', 'tok-tour-foot');
    foot.appendChild(
      last
        ? el('span')
        : button(t('tourSkip'), { className: 'tok-btn tok-btn-ghost tok-btn-sm', onClick: () => this.finish() })
    );
    const nav = el('div', 'tok-tour-nav');
    if (this.index > 0) {
      nav.appendChild(button(t('tourPrev'), { className: 'tok-btn tok-btn-sm', onClick: () => this.go(this.index - 1) }));
    }
    const next = button(last ? t('tourFinish') : t('tourNext'), {
      className: 'tok-btn tok-btn-primary tok-btn-sm',
      onClick: () => this.go(this.index + 1)
    });
    nav.appendChild(next);
    foot.appendChild(nav);

    card.replaceChildren(head, el('p', 'tok-tour-text', undefined, t(stop.textKey)), foot);
    this.place();
    next.focus();
  }

  private place(): void {
    const { card, ring, shade } = this;
    if (!card || !ring || !shade) return;
    const stop = this.stops[this.index];
    const target = stop.target ? tourTarget(stop.target) : null;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;
    if (!target) {
      ring.hidden = true;
      shade.classList.add('tok-tour-dim');
      card.style.left = `${Math.max(EDGE, (vw - cw) / 2)}px`;
      card.style.top = `${Math.max(EDGE, (vh - ch) / 2)}px`;
      return;
    }
    shade.classList.remove('tok-tour-dim');
    ring.hidden = false;
    const r = target.getBoundingClientRect();
    const x = Math.max(2, r.left - RING_PAD);
    const y = Math.max(2, r.top - RING_PAD);
    ring.style.left = `${x}px`;
    ring.style.top = `${y}px`;
    ring.style.width = `${Math.min(vw - 2, r.right + RING_PAD) - x}px`;
    ring.style.height = `${Math.min(vh - 2, r.bottom + RING_PAD) - y}px`;
    const pos = placeCard(r, { w: cw, h: ch }, { w: vw, h: vh });
    card.style.left = `${pos.left}px`;
    card.style.top = `${pos.top}px`;
  }

  /** The tour owns the keyboard while open, so shortcuts cannot change the screen under it. */
  private handleKey(e: KeyboardEvent): void {
    const card = this.card;
    if (!card) return;
    const k = e.key;
    const onButton = document.activeElement instanceof HTMLButtonElement && card.contains(document.activeElement);
    if ((k === 'Enter' || k === ' ') && onButton) {
      e.stopPropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const rtl = i18n.getDirection() === 'rtl';
    const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
    const back = rtl ? 'ArrowRight' : 'ArrowLeft';
    if (k === 'Escape') this.finish();
    else if (k === forward || k === 'PageDown' || k === 'Enter') this.go(this.index + 1);
    else if (k === back || k === 'PageUp') this.go(this.index - 1);
    else if (k === 'Tab') {
      const buttons = Array.from(card.querySelectorAll<HTMLButtonElement>('button'));
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(at + (e.shiftKey ? buttons.length - 1 : 1)) % buttons.length]?.focus();
    }
  }
}
