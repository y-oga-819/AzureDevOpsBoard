import type { ReactNode } from 'react';

/**
 * DevOps の画面を新しいタブで開くリンク(計画 devops-links の D5)。URL はサーバーが組み立てたものをそのまま使い、画面では組み立てない。
 * 開いた先からこの画面を触れないよう、noopener と noreferrer を付ける
 */
export function DevOpsLink({ url, className, children }: { url: string; className?: string; children: ReactNode }) {
  return (
    <a
      className={className === undefined ? 'devops-link' : `devops-link ${className}`}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </a>
  );
}
