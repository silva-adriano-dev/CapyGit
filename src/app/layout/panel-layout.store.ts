import { Injectable, signal } from '@angular/core';
import { preferences } from '../core/preferences/preferences';

export type PanelId = 'sidebar' | 'details' | 'bottom' | 'tabs';

/** Onde ficam as abas dos repositórios abertos: barra no topo ou lista na lateral esquerda. */
export type TabsPosition = 'top' | 'side';

interface PanelLimits {
  readonly initial: number;
  readonly min: number;
  readonly max: number;
}

export const PANEL_LIMITS: Readonly<Record<PanelId, PanelLimits>> = {
  sidebar: { initial: 240, min: 160, max: 480 },
  details: { initial: 340, min: 240, max: 640 },
  bottom: { initial: 180, min: 120, max: 600 },
  tabs: { initial: 200, min: 140, max: 400 },
};

const STORAGE_KEY = 'capygit.panels';
const TABS_POSITION_KEY = 'capygit.tabsPosition';

export function clampPanelSize(panel: PanelId, size: number): number {
  const { min, max } = PANEL_LIMITS[panel];
  return Math.round(Math.min(max, Math.max(min, size)));
}

/** Tamanhos (px) dos painéis redimensionáveis, lembrados entre sessões. */
@Injectable({ providedIn: 'root' })
export class PanelLayoutStore {
  private readonly sizes = signal<Record<PanelId, number>>(readStoredSizes());

  readonly sidebar = () => this.sizes().sidebar;
  readonly details = () => this.sizes().details;
  readonly bottom = () => this.sizes().bottom;
  readonly tabs = () => this.sizes().tabs;

  private readonly position = signal<TabsPosition>(readStoredPosition());
  readonly tabsPosition = this.position.asReadonly();

  setTabsPosition(position: TabsPosition): void {
    this.position.set(position);
    preferences.set(TABS_POSITION_KEY, position);
  }

  resize(panel: PanelId, size: number): void {
    this.sizes.update((sizes) => ({ ...sizes, [panel]: clampPanelSize(panel, size) }));
    preferences.set(STORAGE_KEY, JSON.stringify(this.sizes()));
  }

  size(panel: PanelId): number {
    return this.sizes()[panel];
  }
}

function readStoredSizes(): Record<PanelId, number> {
  const defaults = {
    sidebar: PANEL_LIMITS.sidebar.initial,
    details: PANEL_LIMITS.details.initial,
    bottom: PANEL_LIMITS.bottom.initial,
    tabs: PANEL_LIMITS.tabs.initial,
  };
  try {
    const stored = JSON.parse(preferences.get(STORAGE_KEY) ?? '{}') as Partial<
      Record<PanelId, unknown>
    >;
    for (const panel of Object.keys(defaults) as PanelId[]) {
      const value = stored[panel];
      if (typeof value === 'number') defaults[panel] = clampPanelSize(panel, value);
    }
  } catch {
    // Valor corrompido: volta aos tamanhos padrão.
  }
  return defaults;
}

function readStoredPosition(): TabsPosition {
  return preferences.get(TABS_POSITION_KEY) === 'side' ? 'side' : 'top';
}
