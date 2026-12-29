import { Fragment, type ReactNode } from 'react';
import {
  parseMarkdown,
  safeImageHref,
  type MarkdownBlock,
  type MarkdownInline,
} from '@gdg/shared/markdown';
import { CodeHighlight } from './CodeHighlight';

export function MarkdownContent({
  value,
  className,
}: {
  value: string;
  className?: string;
}) {
  return (
    <div className={className ?? 'markdown-content'}>
      {parseMarkdown(value).map((block, index) => renderBlock(block, index))}
    </div>
  );
}

function renderBlock(block: MarkdownBlock, key: number): ReactNode {
  if (block.type === 'rule') return <hr key={key} />;
  if (block.type === 'code')
    return (
      <div className="markdown-code" key={key}>
        {block.language && (
          <div className="markdown-code-language">{block.language}</div>
        )}
        <pre>
          <CodeHighlight code={block.value} language={block.language} />
        </pre>
      </div>
    );
  if (block.type === 'list') {
    const Tag = block.ordered ? 'ol' : 'ul';
    return (
      <Tag key={key}>
        {block.items.map((item, index) => (
          <li key={index}>{renderInline(item)}</li>
        ))}
      </Tag>
    );
  }
  const children = renderInline(block.children);
  if (block.type === 'quote')
    return <blockquote key={key}>{children}</blockquote>;
  if (block.type === 'heading') {
    const Tag = `h${block.level ?? 2}` as
      'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
    return <Tag key={key}>{children}</Tag>;
  }
  return <p key={key}>{children}</p>;
}

function renderInline(nodes: MarkdownInline[]): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text':
        return <Fragment key={index}>{node.value}</Fragment>;
      case 'code':
        return <code key={index}>{node.value}</code>;
      case 'break':
        return <br key={index} />;
      case 'strong':
        return <strong key={index}>{renderInline(node.children)}</strong>;
      case 'emphasis':
        return <em key={index}>{renderInline(node.children)}</em>;
      case 'strike':
        return <del key={index}>{renderInline(node.children)}</del>;
      case 'link':
        return (
          <a
            key={index}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
          >
            {renderInline(node.children)}
          </a>
        );
      case 'image': {
        const src = safeImageHref(node.href);
        return src ? (
          <img
            key={index}
            src={src}
            alt={node.alt}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="md-image"
          />
        ) : (
          <span
            key={index}
            className="md-image-broken"
            role="img"
            aria-label="Image can't be shown"
          >
            ⚠ Image can't be shown — use Insert image
          </span>
        );
      }
    }
  });
}
