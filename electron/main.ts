import { app, BrowserWindow, dialog, net, safeStorage, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import { join, sep } from 'node:path';
import { registerAppIpc } from './ipc/app.ipc';
import { PreferencesFile } from './services/app/preferences';
import { registerAskpassIpc } from './ipc/askpass.ipc';
import { emit } from './ipc/emit';
import { registerGitIpc } from './ipc/git.ipc';
import { registerJenkinsIpc } from './ipc/jenkins.ipc';
import { registerTerminalIpc } from './ipc/terminal.ipc';
import { TerminalService } from './services/terminal/terminal-service';
import { detectShells, findClaudeDir } from './services/terminal/terminal-shells';
import { spawnPty } from './services/terminal/node-pty';
import { registerRepoIpc } from './ipc/repo.ipc';
import { registerUpdateIpc } from './ipc/update.ipc';
import { AppVariants, systemVariant } from './services/app/app-variant';
import { AskpassBroker } from './services/askpass/askpass-broker';
import { AskpassServer } from './services/askpass/askpass-server';
import { onGitCommand, setGitEnvironment } from './services/git/git-runner';
import { RepoQueue } from './services/git/repo-queue';
import { systemKeyring } from './services/credentials/secret-config';
import { JenkinsConfigStore } from './services/jenkins/jenkins-config';
import { JenkinsService } from './services/jenkins/jenkins-service';
import { RecentRepos } from './services/repo/recent-repos';
import { GrafanaConfigStore } from './services/grafana/grafana-config';
import { GrafanaService } from './services/grafana/grafana-service';
import { registerGrafanaIpc } from './ipc/grafana.ipc';
import { registerTransferIpc } from './ipc/transfer.ipc';
import { RepoRegistry } from './services/repo/repo-registry';
import { UpdateService } from './services/update/update-service';
import { APP_ORIGIN, registerAppScheme, serveAngularBuild } from './utils/app-protocol';
import { isTrustedSender, trustDevServer } from './utils/trusted-sender';

const DEV_SERVER_FLAG = '--dev-server=';
const RENDERER_DIR = join(__dirname, '..', '..', 'dist', 'capygit', 'browser');
const WINDOW_ICON = 'icon-512.png';
const PRELOAD_PATH = join(__dirname, 'preload.js');
const PROJECT_ROOT = join(__dirname, '..', '..');
// O helper roda como Node puro, fora do Electron, então precisa estar fora do app.asar.
const ASKPASS_HELPER = join(__dirname, 'askpass-helper.js').replace(
  `app.asar${sep}`,
  `app.asar.unpacked${sep}`,
);

const devServerUrl = process.argv
  .find((argument) => argument.startsWith(DEV_SERVER_FLAG))
  ?.slice(DEV_SERVER_FLAG.length);

registerAppScheme();

// No Linux, o cofre padrão do Electron no KDE (KWallet direto) costuma falhar. O Secret Service
// (libsecret) é atendido tanto pelo GNOME Keyring quanto pelo KWallet 6, então serve aos dois.
if (process.platform === 'linux' && !app.commandLine.hasSwitch('password-store')) {
  app.commandLine.appendSwitch('password-store', 'gnome-libsecret');
}

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'CapyGit',
    show: false,
    backgroundColor: '#14171c',
    // No Windows e no macOS o ícone vem do executável; no Linux a janela precisa recebê-lo.
    icon: join(devServerUrl ? join(PROJECT_ROOT, 'public') : RENDERER_DIR, WINDOW_ICON),
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  window.once('ready-to-show', () => window.show());
  blockUntrustedNavigation(window);
  void window.loadURL(devServerUrl ?? `${APP_ORIGIN}/`);
  return window;
}

/** Links externos abrem no navegador do sistema; o app nunca navega para fora da própria origem. */
function blockUntrustedNavigation(window: BrowserWindow): void {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedSender(url)) event.preventDefault();
  });
}

const variants = new AppVariants(
  systemVariant({
    packaged: app.isPackaged,
    configDir: app.getPath('appData'),
    execPath: process.execPath,
  }),
);

/**
 * Antes de abrir a janela: se a versão padrão é a Rust, abre ela e fecha esta. Com as duas
 * instaladas e nenhuma escolhida, pergunta qual será a padrão. `true` = seguir abrindo esta.
 */
async function chooseVariant(): Promise<boolean> {
  variants.recordSelf();
  if (variants.redirectOnStart()) return false;
  if (!variants.needsChoice()) return true;
  const { response } = await dialog.showMessageBox({
    type: 'question',
    title: 'CapyGit: versão padrão',
    message:
      'As versões Electron e Rust do CapyGit estão instaladas. Qual delas os atalhos devem abrir?',
    detail: 'Dá para trocar depois pelo botão ao lado da versão, na barra de status.',
    buttons: ['Usar a Electron', 'Usar a Rust'],
    defaultId: 0,
    cancelId: 0,
  });
  if (response === 1) {
    try {
      variants.switchToOther();
      return false;
    } catch {
      // A Rust não abriu: segue com esta.
    }
  }
  variants.setDefault('electron');
  return true;
}

void app.whenReady().then(async () => {
  if (!(await chooseVariant())) {
    app.quit();
    return;
  }
  if (devServerUrl) trustDevServer(devServerUrl);
  else serveAngularBuild(RENDERER_DIR);

  const registry = new RepoRegistry((repoId) => emit('repo:changed', { repoId }));
  const recent = new RecentRepos(join(app.getPath('userData'), 'recent-repos.json'));
  onGitCommand((entry) => emit('git:command', entry));
  app.on('before-quit', () => void registry.closeAll());

  const askpass = new AskpassBroker((request) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (!window) return false;
    window.webContents.send('askpass:request', request);
    return true;
  });
  const askpassServer = new AskpassServer(ASKPASS_HELPER, (prompt) => askpass.ask(prompt));
  void askpassServer.start().then(() => setGitEnvironment(askpassServer.env()));
  app.on('will-quit', () => void askpassServer.stop());

  const updates = new UpdateService(
    autoUpdater,
    {
      packaged: app.isPackaged,
      platform: process.platform,
      portable: !!process.env['PORTABLE_EXECUTABLE_DIR'],
    },
    (state) => emit('update:state', state),
  );
  updates.start();
  app.on('will-quit', () => updates.stop());

  registerAppIpc(variants, new PreferencesFile(join(app.getPath('userData'), 'preferencias.json')));
  registerUpdateIpc(updates);
  registerAskpassIpc(askpass);
  registerRepoIpc({ registry, recent });
  registerGitIpc({ registry, queue: new RepoQueue() });
  // Pasta e cofre comuns com a versão Rust: trocar de versão não pede a senha de novo.
  const keyring = systemKeyring();
  const jenkinsConfig = new JenkinsConfigStore(
    join(app.getPath('userData'), 'jenkins.json'),
    keyring,
    safeStorage,
  );
  registerJenkinsIpc({
    registry,
    config: jenkinsConfig,
    jenkins: new JenkinsService(jenkinsConfig, (url, init) => net.fetch(url, init)),
  });
  const grafanaConfig = new GrafanaConfigStore(
    join(app.getPath('userData'), 'grafana.json'),
    keyring,
    safeStorage,
  );
  registerGrafanaIpc({
    registry,
    config: grafanaConfig,
    grafana: new GrafanaService(grafanaConfig, (url, init) => net.fetch(url, init)),
  });
  registerTransferIpc({ recent, jenkinsConfig, grafanaConfig });
  const terminals = new TerminalService(
    spawnPty,
    () => detectShells(),
    process.env,
    () => findClaudeDir(),
  );
  app.on('will-quit', () => terminals.killAll());
  registerTerminalIpc({ registry, terminals });
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
