// Chunk carregado sob demanda: as linguagens mais comuns mais algumas que o pacote "common" não traz.
import hljs from 'highlight.js/lib/common';
import dart from 'highlight.js/lib/languages/dart';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import powershell from 'highlight.js/lib/languages/powershell';
import scss from 'highlight.js/lib/languages/scss';

hljs.registerLanguage('dart', dart);
hljs.registerLanguage('dockerfile', dockerfile);
hljs.registerLanguage('powershell', powershell);
hljs.registerLanguage('scss', scss);

export default hljs;
