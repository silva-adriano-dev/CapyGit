import { Component, inject, OnInit } from '@angular/core';
import { AskpassService } from './core/askpass/askpass.service';
import { AppInfoStore } from './core/app-info/app-info.store';
import { UpdateStore } from './core/update/update.store';
import { CommandLogStore } from './core/command-log/command-log.store';
import { ProgressStore } from './core/progress/progress.store';
import { RepositoryStore } from './core/state/repository.store';
import { WhatsNewService } from './features/whats-new/whats-new.service';
import { Shell } from './layout/shell/shell';

@Component({
  selector: 'app-root',
  imports: [Shell],
  template: '<app-shell />',
  styles: ':host { display: block; }',
})
export class App implements OnInit {
  private readonly appInfo = inject(AppInfoStore);
  private readonly updates = inject(UpdateStore);
  private readonly repository = inject(RepositoryStore);
  private readonly whatsNew = inject(WhatsNewService);

  constructor() {
    // Começam a ouvir os eventos do main desde o início, antes de qualquer aba usá-los.
    inject(AskpassService);
    inject(CommandLogStore);
    inject(ProgressStore);
  }

  ngOnInit(): void {
    void this.appInfo.load().then(() => this.whatsNew.showIfNew(this.appInfo.info()));
    void this.updates.load();
    void this.repository.loadRecent().then(() => this.repository.restoreTabs());
  }
}
