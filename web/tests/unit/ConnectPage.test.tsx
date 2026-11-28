import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/App';

describe('接続設定の画面', () => {
  it('CONNECT-SETTINGS-1 起動すると接続設定の画面が出る', () => {
    // why: 最初に開く画面で、Azure DevOps への接続を確かめてもらうため
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: '接続設定' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '接続設定' })).toHaveAttribute('aria-current', 'page');
  });
});
