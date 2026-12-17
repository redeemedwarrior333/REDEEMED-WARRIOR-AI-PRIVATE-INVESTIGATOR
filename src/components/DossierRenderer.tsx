import type { ReactNode } from 'react';

function renderInlineFormatting(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={`b_${keyIdx++}`} className="font-semibold text-[#F8FAFC]">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={`c_${keyIdx++}`}
          className="px-1.5 py-0.5 rounded bg-[#121722] border border-slate-800 font-mono text-[11px] text-[#D4A853]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(token);
      if (linkMatch) {
        nodes.push(
          <a
            key={`a_${keyIdx++}`}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#D4A853] underline underline-offset-2 hover:text-[#E0B96B]"
          >
            {linkMatch[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export function DossierRenderer({ markdown }: { markdown: string }) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const elements: ReactNode[] = [];
  let listItems: string[] = [];
  let orderedItems: string[] = [];
  let keyCounter = 0;

  const flushLists = () => {
    if (listItems.length > 0) {
      elements.push(
        <ul key={`ul_${keyCounter++}`} className="space-y-1.5 pl-4 list-disc marker:text-[#D4A853]">
          {listItems.map((item, idx) => (
            <li key={idx} className="text-xs text-slate-300 leading-relaxed">
              {renderInlineFormatting(item)}
            </li>
          ))}
        </ul>,
      );
      listItems = [];
    }
    if (orderedItems.length > 0) {
      elements.push(
        <ol key={`ol_${keyCounter++}`} className="space-y-1.5 pl-4 list-decimal marker:text-[#D4A853]">
          {orderedItems.map((item, idx) => (
            <li key={idx} className="text-xs text-slate-300 leading-relaxed">
              {renderInlineFormatting(item)}
            </li>
          ))}
        </ol>,
      );
      orderedItems = [];
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushLists();
      continue;
    }

    if (trimmed.startsWith('### ')) {
      flushLists();
      elements.push(
        <h4
          key={`h3_${keyCounter++}`}
          className="text-xs font-semibold text-[#D4A853] pt-2 tracking-wide"
        >
          {renderInlineFormatting(trimmed.slice(4))}
        </h4>,
      );
      continue;
    }

    if (trimmed.startsWith('## ') || trimmed.startsWith('# ')) {
      flushLists();
      const titleText = trimmed.startsWith('## ') ? trimmed.slice(3) : trimmed.slice(2);
      elements.push(
        <h3
          key={`h2_${keyCounter++}`}
          className="text-sm font-bold text-[#F8FAFC] pt-3 pb-1 border-b border-slate-800/80"
        >
          {renderInlineFormatting(titleText)}
        </h3>,
      );
      continue;
    }

    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      if (orderedItems.length > 0) flushLists();
      listItems.push(trimmed.slice(2));
      continue;
    }

    const orderedMatch = /^\d+\.\s+(.*)$/.exec(trimmed);
    if (orderedMatch) {
      if (listItems.length > 0) flushLists();
      orderedItems.push(orderedMatch[1]);
      continue;
    }

    if (trimmed.startsWith('> ')) {
      flushLists();
      elements.push(
        <div
          key={`bq_${keyCounter++}`}
          className="p-3 rounded-lg bg-[#121722] border border-slate-800 text-xs text-slate-300 italic"
        >
          {renderInlineFormatting(trimmed.slice(2))}
        </div>,
      );
      continue;
    }

    flushLists();
    elements.push(
      <p key={`p_${keyCounter++}`} className="text-xs text-slate-300 leading-relaxed">
        {renderInlineFormatting(trimmed)}
      </p>,
    );
  }

  flushLists();

  return <div className="space-y-2.5">{elements}</div>;
}
