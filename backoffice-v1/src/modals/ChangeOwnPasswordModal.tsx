import { useState } from 'react';
import { useAuth } from '../auth';
import { Field, Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { ADMIN_PASSWORD_HINT, isValidAdminPassword } from '../format';
import { useSubmit } from './useSubmit';

/** 본인 비밀번호 변경. 바꾸면 기존 로그인 세션이 만료되므로 바로 로그아웃한다. */
export function ChangeOwnPasswordModal({ onClose }: { onClose: () => void }) {
  const { api, logout } = useAuth();
  const toast = useToast();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const { submitting, error, run } = useSubmit();

  const newError = newPassword && !isValidAdminPassword(newPassword) ? ADMIN_PASSWORD_HINT + '로 입력해 주세요.' : null;
  const confirmError = confirm && confirm !== newPassword ? '새 비밀번호와 일치하지 않습니다.' : null;
  const valid = currentPassword.length > 0 && isValidAdminPassword(newPassword) && confirm === newPassword;

  const submit = () =>
    run(async () => {
      await api.patch('/admin/auth/password', { currentPassword, newPassword });
      toast('비밀번호를 변경했습니다. 새 비밀번호로 다시 로그인해 주세요.');
      logout();
    });

  return (
    <Modal
      title="내 비밀번호 변경"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="button" onClick={onClose}>
            취소
          </button>
          <button type="button" className="button button-primary" disabled={!valid || submitting} onClick={submit}>
            변경
          </button>
        </>
      }
    >
      <form
        className="modal-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) submit();
        }}
      >
        <Field label="현재 비밀번호" required>
          <input
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
          />
        </Field>
        <Field label="새 비밀번호" required error={newError} hint={ADMIN_PASSWORD_HINT}>
          <input
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
          />
        </Field>
        <Field label="새 비밀번호 확인" required error={confirmError}>
          <input type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} />
        </Field>
        <button type="submit" hidden />
      </form>
      {error && <p className="form-error">{error}</p>}
      <p className="modal-subtext">변경하면 지금 로그인한 모든 기기에서 로그아웃됩니다.</p>
    </Modal>
  );
}
