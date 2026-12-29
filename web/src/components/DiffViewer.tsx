import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, FileCode2 } from 'lucide-react';
import { parseUnifiedDiff } from '../lib/diffParser';
import type { DiffStats } from '../types/approval';

interface DiffViewerProps {
  diff: string;
  stats: DiffStats;
  edited?: boolean;
}

export function DiffViewer({ diff, stats, edited = false }: DiffViewerProps) {
  const lines = useMemo(() => parseUnifiedDiff(diff), [diff]);
  const [expanded, setExpanded] = useState(lines.length <= 24);
  const visibleLines = expanded ? lines : lines.slice(0, 14);
  const hasMore = lines.length > 14;

  return (
    <section className="diff-card" aria-label="Diff summary">
      <div className="diff-card__header">
        <div className="diff-card__title">
          <FileCode2 size={14} />
          <span>{edited ? 'Edited Patch' : 'Diff Summary'}</span>
        </div>
        <div className="diff-stats">
          <span className="diff-stats__files">{stats.filesChanged}f</span>
          <span className="diff-stats__add">+{stats.additions}</span>
          <span className="diff-stats__del">-{stats.deletions}</span>
        </div>
      </div>

      <div className="diff-scroll">
        <pre className="diff-pre">
          {visibleLines.map((line, index) => (
            <div key={index} className={`diff-line diff-line--${line.kind}`}>
              <span className="diff-gutter">
                {line.oldLine ?? line.newLine ?? ''}
              </span>
              <span className="diff-code">{line.text || ' '}</span>
            </div>
          ))}
        </pre>
      </div>

      {hasMore && (
        <button
          type="button"
          className="diff-toggle"
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? (
            <>
              <ChevronUp size={14} /> Show compact diff
            </>
          ) : (
            <>
              <ChevronDown size={14} /> Show all {lines.length} lines
            </>
          )}
        </button>
      )}
    </section>
  );
}
