import { connect } from 'node:net';

/**
 * Programa que o Git chama (via GIT_ASKPASS) quando precisa de usuário ou senha. Roda como
 * Node puro, fora do Electron: repassa a pergunta ao CapyGit pelo socket local e imprime a
 * resposta. Sair com código diferente de 0 faz o Git desistir da operação.
 */
const handle = process.env['CAPYGIT_ASKPASS_HANDLE'];
const token = process.env['CAPYGIT_ASKPASS_TOKEN'];
const prompt = process.argv[2] ?? '';

if (!handle || !token) process.exit(1);

const socket = connect(handle, () => {
  socket.end(JSON.stringify({ token, prompt }) + '\n');
});

let response = '';
socket.setEncoding('utf8');
socket.on('data', (chunk: string) => (response += chunk));
socket.on('error', () => process.exit(1));
socket.on('end', () => {
  try {
    const { answer } = JSON.parse(response) as { answer: unknown };
    if (typeof answer !== 'string') process.exit(1);
    process.stdout.write(answer + '\n', () => process.exit(0));
  } catch {
    process.exit(1);
  }
});
