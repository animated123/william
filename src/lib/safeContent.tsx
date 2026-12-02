import React from 'react';
import { sanitizeHref } from './security';

const ALLOWED_BLOCK_TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'hr', 'div'
]);

const ALLOWED_INLINE_TAGS = new Set([
  'strong', 'b', 'em', 'i', 'u', 'span', 'br', 'a', 'code'
]);

function renderNode(node: ChildNode, key: React.Key): React.ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent;
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  // Drop dangerous or active tags completely
  if (
    tag === 'script' ||
    tag === 'style' ||
    tag === 'iframe' ||
    tag === 'object' ||
    tag === 'embed' ||
    tag === 'svg' ||
    tag === 'img' ||
    tag === 'form' ||
    tag === 'input'
  ) {
    return null;
  }

  const children = Array.from(el.childNodes).map((child, idx) => renderNode(child, idx));

  if (tag === 'br') {
    return <br key={key} />;
  }
  if (tag === 'hr') {
    return <hr key={key} className="my-6 border-gray-200" />;
  }
  if (tag === 'a') {
    const safeUrl = sanitizeHref(el.getAttribute('href'));
    if (!safeUrl) {
      return <span key={key}>{children}</span>;
    }
    const isExternal = safeUrl.startsWith('http://') || safeUrl.startsWith('https://');
    return (
      <a
        key={key}
        href={safeUrl}
        target={isExternal ? '_blank' : undefined}
        rel={isExternal ? 'noopener noreferrer' : undefined}
        className="text-brand-blue underline hover:text-brand-gold transition-colors"
      >
        {children}
      </a>
    );
  }

  if (ALLOWED_BLOCK_TAGS.has(tag) || ALLOWED_INLINE_TAGS.has(tag)) {
    const TagName = tag as keyof React.JSX.IntrinsicElements;
    return <TagName key={key}>{children}</TagName>;
  }

  // Fallback for unknown safe container tags: render children as text span
  return <span key={key}>{children}</span>;
}

export const SafeArticleContent: React.FC<{ content: string; className?: string }> = ({
  content,
  className = ''
}) => {
  if (!content) return null;

  const looksLikeHtml = /<[a-z][\s\S]*>/i.test(content);

  if (!looksLikeHtml) {
    return (
      <div className={className}>
        {content.split(/\n{2,}/).map((para, idx) => (
          <p key={idx} className="mb-4 whitespace-pre-line">
            {para.trim()}
          </p>
        ))}
      </div>
    );
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(content, 'text/html');
  const nodes = Array.from(doc.body.childNodes).map((node, idx) => renderNode(node, idx));

  return <div className={className}>{nodes}</div>;
};
