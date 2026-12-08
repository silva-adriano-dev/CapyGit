import { Component, inject, OnInit } from '@angular/core';
import { AppInfoStore } from './core/app-info/app-info.store';
import { CommandLogStore } from './core/command-log/command-log.store';
import { ProgressStore } from './core/progress/progress.store';
import { RepositoryStore } from './core/state/repository.store';
import { Shell } from './layout/shell/shell';

@Component({
  selector: 'app-root',
  imports: [Shell],
  template: '<app-shell />',
  styles: ':host { display: block; }',
})
export class App implements OnInit {
  private readonly appInfo = inject(AppInfoStore);
  private readonly repository = inject(RepositoryStore);

  constructor() {
    // Começam a ouvir os eventos do main desde o início, antes de qualquer aba usá-los.
    inject(CommandLogStore);
    inject(ProgressStore);
  }

  ngOnInit(): void {
    void this.appInfo.load();
    void this.repository.loadRecent();
  }
}
