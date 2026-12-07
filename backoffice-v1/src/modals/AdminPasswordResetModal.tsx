import { useState } from 'react';
import type { AdminAccount, ApiClient } from '../api';
import { Field, Modal } from '../components/Modal';
import { ADMIN_PASSWORD_HINT, isValidAdminPassword } from '../format';
import { useSubmit } from './useSubmit';

interface AdminPasswordResetModalProps {
  api: ApiClient;
  account: AdminAccount;
  onClose: () => void;
  onDone: (message: string) => void;
}

/** 다른 관리자의 비밀번호를 새로 정한다. 대상 관리자의 기존 로그인 세션은 만료된다. */
export function AdminPasswordResetModal({ api, account, onClose, onDone }: AdminPasswordResetModalProps) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const { submitting, error, run } = useSubmit();

  const passwordError = password && !isValidAdminPassword(password) ? `${ADMIN_PASSWORD_HINT}로 입력해 주세요.` : null;
  const confirmError = confirm && confirm !== password ? '비밀번호와 일치하지 않습니다.' : null;
  const valid = isValidAdminPassword(password) && confirm === password;

  const submit = () =>
    run(async () => {
      await api.post(`/admin/admins/${account.adminId}/password`, { password });
      onDone(`${account.loginId} 계정의 비밀번호를 재설정했습니다. 새 비밀번호를 본인에게 따로 전달해 주세요.`);
    });

  return (
    <Modal
      title="비밀번호 재설정"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="button" onClick={onClose}>
            취소
          </button>
          <button type="button" className="button button-danger" disabled={!valid || submitting} onClick={submit}>
            재설정
          </button>
        </>
      }
    >
      <p className="modal-text">
        <strong>
          {account.name}({account.loginId})
        </strong>
        의 비밀번호를 새로 정합니다.
      </p>
      <Field label="새 비밀번호" required error={passwordError} hint={ADMIN_PASSWORD_HINT}>
        <input type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />
      </Field>
      <Field label="새 비밀번호 확인" required error={confirmError}>
        <input type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} />
      </Field>
      {error && <p className="form-error">{error}</p>}
      <p className="modal-subtext">재설정하면 이 관리자가 로그인해 있던 모든 기기에서 로그아웃됩니다.</p>
    </Modal>
  );
}
