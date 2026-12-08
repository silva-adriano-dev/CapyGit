import { describe, expect, it } from 'vitest';
import { parseUnifiedDiff } from './diff';

const PATCH = `diff --git a/a.txt b/a.txt
index 1..2 100644
--- a/a.txt
+++ b/a.txt
@@ -1,3 +1,3 @@ titulo
 um
-dois
+DOIS
 tres
\\ No newline at end of file
`;

describe('parseUnifiedDiff', () => {
  it('numera as linhas e conta adições e remoções', () => {
    const diff = parseUnifiedDiff(PATCH);

    expect(diff.hunks).toHaveLength(1);
    expect(diff.hunks[0].lines.map((line) => [line.kind, line.oldNumber, line.newNumber])).toEqual([
      ['context', 1, 1],
      ['removed', 2, null],
      ['added', null, 2],
      ['context', 3, 3],
      ['note', null, null],
    ]);
    expect(diff).toMatchObject({ additions: 1, deletions: 1, binary: false });
  });

  it('reconhece arquivos binários', () => {
    expect(parseUnifiedDiff('Binary files a/x.png and b/x.png differ').binary).toBe(true);
  });
});
