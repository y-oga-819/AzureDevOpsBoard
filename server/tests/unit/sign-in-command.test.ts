import { describe, expect, it } from 'vitest';
import { signInCommand } from '../../src/domain/connection/sign-in-command.js';

describe('Azure CLI にログインするコマンドを組み立てる', () => {
  it('SIGN-IN-COMMAND-1 テナントが分かれば、テナント ID を入れたコマンドにする', () => {
    // why: 利用者がテナント ID を調べずに、コピーして貼るだけでログインできるようにするため
    expect(signInCommand('72f988bf-86f1-41af-91ab-2d7cd011db47')).toBe(
      'az login --tenant 72f988bf-86f1-41af-91ab-2d7cd011db47 --allow-no-subscriptions',
    );
  });

  it('SIGN-IN-COMMAND-2 テナントが分からなければ、テナント ID を書き換える形のコマンドにする', () => {
    // why: テナントを付けずにログインすると、自分のホームのテナントに入り、組織のテナントのトークンが取れないことがあるため
    expect(signInCommand(null)).toBe('az login --tenant <テナントID> --allow-no-subscriptions');
  });

  it.each([
    { id: 'SIGN-IN-COMMAND-3 テナント ID が GUID の形でなければ、分からないときと同じにする', テナント: 'x; rm -rf ~' },
    {
      id: 'SIGN-IN-COMMAND-4 テナント ID が全部 0 の GUID なら、分からないときと同じにする',
      テナント: '00000000-0000-0000-0000-000000000000',
    },
  ])('$id', ({ テナント }) => {
    // why: テナント ID は DevOps の応答から取り、利用者がターミナルに貼るコマンドに入るので、GUID の形以外を入れないため。全部 0 は Microsoft アカウントの組織で、ログインに使えないため
    expect(signInCommand(テナント)).toBe('az login --tenant <テナントID> --allow-no-subscriptions');
  });
});
