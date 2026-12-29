// Seção "Novidades" da página da release, tirada do arquivo de novidades do app. O CapyGit
// instalado lê essa seção para mostrar o que vem na versão nova antes de atualizar.
//   node build/novidades.mts 0.20.0
import { RELEASE_NOTES } from '../src/app/features/whats-new/release-notes.ts';

const version = process.argv[2];
const notes = RELEASE_NOTES.find((entry) => entry.version === version);
if (!notes) {
  console.error(`Sem novidades para a versão ${version} em release-notes.ts.`);
  process.exit(1);
}
console.log(['## Novidades', '', ...notes.changes.map((change) => `- ${change}`), ''].join('\n'));
