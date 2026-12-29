export interface DiffLine {
  kind: 'meta' | 'hunk' | 'add' | 'del' | 'context';
  text: string;
  oldLine?: number;
  newLine?: number;
}

export function parseUnifiedDiff(diff: string): DiffLine[] {
  const lines = diff.replace(/\r\n/g, '\n').split('\n');
  const result: DiffLine[] = [];
  let oldNum = 0;
  let newNum = 0;

  for (const line of lines) {
    if (
      line.startsWith('diff --git ') ||
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ')
    ) {
      result.push({ kind: 'meta', text: line });
      continue;
    }

    const hunkMatch = line.match(/^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
    if (hunkMatch) {
      oldNum = Number(hunkMatch[1]);
      newNum = Number(hunkMatch[2]);
      result.push({ kind: 'hunk', text: line });
      continue;
    }

    if (line.startsWith('+')) {
      result.push({ kind: 'add', text: line, newLine: newNum });
      newNum += 1;
      continue;
    }

    if (line.startsWith('-')) {
      result.push({ kind: 'del', text: line, oldLine: oldNum });
      oldNum += 1;
      continue;
    }

    result.push({
      kind: 'context',
      text: line,
      oldLine: oldNum > 0 ? oldNum : undefined,
      newLine: newNum > 0 ? newNum : undefined
    });
    if (oldNum > 0) oldNum += 1;
    if (newNum > 0) newNum += 1;
  }

  return result;
}
