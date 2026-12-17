// Ponte entre o Angular e o Rust: define o mesmo `window.api` que o preload do Electron expõe
// (`electron/preload.ts`), para o Angular rodar sem nenhuma alteração. Roda antes da página.
(() => {
  const tauri = () => window.__TAURI__;
  // Os erros do Rust chegam como texto: viram `Error`, como os do Electron.
  const asError = (error) =>
    error instanceof Error ? error : new Error(typeof error === 'string' ? error : JSON.stringify(error));

  const api = {
    invoke: (channel, payload) =>
      tauri()
        .core.invoke('ipc', { channel, payload: payload === undefined ? null : payload })
        .catch((error) => Promise.reject(asError(error))),
    on: (event, listener) => {
      let stopped = false;
      let unlisten = null;
      tauri()
        .event.listen(event, (message) => listener(message.payload))
        .then((stop) => {
          if (stopped) stop();
          else unlisten = stop;
        });
      return () => {
        stopped = true;
        if (unlisten) unlisten();
      };
    },
  };
  Object.defineProperty(window, 'api', { value: Object.freeze(api), writable: false });
})();
