import { Component, computed, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { environmentOfBranch, environmentOfName } from '../../../../shared/env/environments';
import { CommandLogStore } from '../../core/command-log/command-log.store';
import { RepositoryStore } from '../../core/state/repository.store';
import { ConflictsView } from '../../features/conflicts/conflicts-view';
import { ConsoleView } from '../../features/console/console-view';
import { JenkinsGroup, JenkinsStore } from '../../features/jenkins/jenkins.store';
import { JenkinsView } from '../../features/jenkins/jenkins-view';
import { GrafanaView } from '../../features/grafana/grafana-view';
import { TerminalView } from '../../features/terminal/terminal-view';
import { Icon } from '../../shared/icon/icon';
import { IconName } from '../../shared/icon/icons';
import { BottomPanelStore, BottomTabId } from './bottom-panel.store';

interface BottomTab {
  readonly id: BottomTabId;
  readonly label: string;
  readonly icon: IconName;
  /** Abas do Jenkins: os jobs da branch (ou `null` na aba única, sem jobs). */
  readonly group?: JenkinsGroup | null;
  /** Abas do Grafana: a branch cujos logs a aba mostra. */
  readonly branch?: string;
}

/** "Grafana · develop (hmg)": a branch e o ambiente dos jobs do Jenkins dela. */
function grafanaLabel(group: JenkinsGroup): string {
  const branch = group.branch ?? '';
  const env =
    group.jobs.map((job) => environmentOfName(job.name)).find((found) => found !== null) ??
    environmentOfBranch(branch);
  return env ? `Grafana · ${branch} (${env})` : `Grafana · ${branch}`;
}

const TABS: readonly BottomTab[] = [
  { id: 'conflicts', label: 'Conflitos', icon: 'merge' },
  { id: 'history', label: 'Histórico do arquivo', icon: 'history' },
  { id: 'console', label: 'Console', icon: 'terminal' },
  { id: 'terminal', label: 'Terminal', icon: 'monitor' },
];

@Component({
  selector: 'app-bottom-panel',
  imports: [ConflictsView, ConsoleView, GrafanaView, Icon, JenkinsView, TerminalView],
  styleUrl: './bottom-panel.scss',
  template: `
    <div class="bottom-panel__tabs" role="tablist" aria-label="Painel inferior">
      @for (tab of tabs(); track tab.id; let index = $index) {
        <button
          type="button"
          role="tab"
          class="bottom-panel__tab"
          [id]="'bottom-tab-' + tab.id"
          [attr.aria-selected]="tab.id === active()"
          aria-controls="bottom-tabpanel"
          [tabindex]="tab.id === active() ? 0 : -1"
          [class.bottom-panel__tab--flash]="tab.id === flashing()"
          (click)="panel.show(tab.id)"
          (keydown)="moveFocus($event, index)"
        >
          <app-icon [name]="tab.icon" [size]="14" />
          {{ tab.label }}
          @if (tab.id === 'conflicts' && conflictCount()) {
            <span class="badge badge--danger">{{ conflictCount() }}</span>
          }
          @if (tab.id === 'console' && commandCount()) {
            <span class="badge">{{ commandCount() }}</span>
          }
          @if (tab.group?.running) {
            <span class="bottom-panel__dot bottom-panel__dot--running" title="Build rodando"></span>
          } @else if (tab.group?.failed) {
            <span
              class="bottom-panel__dot bottom-panel__dot--failed"
              title="Último build falhou"
            ></span>
          }
        </button>
      }
    </div>
    <div
      id="bottom-tabpanel"
      class="bottom-panel__content"
      role="tabpanel"
      [attr.aria-labelledby]="'bottom-tab-' + active()"
    >
      @switch (activeKind()) {
        @case ('conflicts') {
          <app-conflicts-view />
        }
        @case ('history') {
          <p class="bottom-panel__placeholder">
            O histórico por arquivo e o blame chegam na Fase 7.
          </p>
        }
        @case ('console') {
          <app-console-view />
        }
        @case ('terminal') {
          <app-terminal-view />
        }
        @case ('jenkins') {
          <app-jenkins-view [group]="activeTab()?.group ?? null" />
        }
        @case ('grafana') {
          <app-grafana-view [branch]="activeTab()?.branch ?? ''" />
        }
      }
    </div>
  `,
})
export class BottomPanel {
  protected readonly panel = inject(BottomPanelStore);
  private readonly store = inject(RepositoryStore);
  private readonly log = inject(CommandLogStore);

  private readonly jenkins = inject(JenkinsStore);

  /**
   * Fixas + uma aba "Jenkins · branch" por branch com jobs (ou "Jenkins", se não há nenhum) e,
   * para cada uma dessas branches, uma aba "Grafana · branch" com os logs.
   */
  protected readonly tabs = computed<readonly BottomTab[]>(() => {
    if (!this.store.repo()) return TABS;
    const groups = this.jenkins.groups();
    const jenkinsTabs: BottomTab[] = groups.length
      ? groups.map((group) => ({
          id: `jenkins:${group.branch ?? '*'}`,
          label: group.label,
          icon: 'layers',
          group,
        }))
      : [{ id: 'jenkins', label: 'Jenkins', icon: 'layers', group: null }];
    const grafanaTabs: BottomTab[] = groups
      .filter((group) => group.branch !== null)
      .map((group) => ({
        id: `grafana:${group.branch}`,
        label: grafanaLabel(group),
        icon: 'logs',
        branch: group.branch as string,
      }));
    return [...TABS, ...jenkinsTabs, ...grafanaTabs];
  });
  /** Se a aba escolhida sumiu (outro repositório, outra branch), volta ao console. */
  protected readonly activeTab = computed(
    () =>
      this.tabs().find((tab) => tab.id === this.panel.active()) ??
      this.tabs().find((tab) => tab.id === 'console'),
  );
  protected readonly active = computed(() => this.activeTab()?.id ?? 'console');
  protected readonly activeKind = computed(() => {
    const id = this.active();
    if (id.startsWith('jenkins')) return 'jenkins';
    return id.startsWith('grafana') ? 'grafana' : id;
  });
  /** Aba que pisca depois de trocar de branch, para chamar a atenção. */
  protected readonly flashing = signal<BottomTabId | null>(null);
  private flashTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly conflictCount = computed(() => this.store.status()?.conflicted.length ?? 0);
  protected readonly commandCount = computed(() => this.log.entries().length);

  constructor() {
    // Trocou de branch no mesmo repositório: pede para abrir a aba do Jenkins dela.
    let last: { repoId: string; branch: string | null } | null = null;
    effect(() => {
      const repo = this.store.repo();
      const current = repo ? { repoId: repo.id, branch: repo.currentBranch ?? null } : null;
      const changed =
        !!last &&
        !!current?.branch &&
        last.repoId === current.repoId &&
        last.branch !== current.branch;
      last = current;
      if (changed && current?.branch)
        untracked(() => this.panel.revealJenkins(current.branch as string));
    });
    // Abre a aba quando ela existe; se uma consulta ao Jenkins termina sem ela, desiste.
    effect(() => {
      const pending = this.panel.jenkinsRequest();
      if (!pending) return;
      const id: BottomTabId = `jenkins:${pending.branch}`;
      const found = this.tabs().some((tab) => tab.id === id);
      const checkedAt = this.jenkins.checkedAt();
      untracked(() => {
        if (found) {
          this.panel.jenkinsRequest.set(null);
          this.panel.show(id);
          this.flash(id);
        } else if (checkedAt && checkedAt > pending.since) {
          this.panel.jenkinsRequest.set(null);
        }
      });
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.flashTimer));
  }

  private flash(id: BottomTabId): void {
    clearTimeout(this.flashTimer);
    this.flashing.set(null);
    // Um quadro depois, para a animação recomeçar se a mesma aba piscar de novo.
    requestAnimationFrame(() => this.flashing.set(id));
    this.flashTimer = setTimeout(() => this.flashing.set(null), 2400);
  }

  /** Setas esquerda/direita percorrem as abas, como pede o padrão WAI-ARIA de tabs. */
  protected moveFocus(event: KeyboardEvent, index: number): void {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const tabs = this.tabs();
    const next = (index + step + tabs.length) % tabs.length;
    this.panel.show(tabs[next].id);
    const tabList = (event.currentTarget as HTMLElement).parentElement;
    (tabList?.children[next] as HTMLElement | undefined)?.focus();
  }
}
