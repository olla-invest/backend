import { useState } from 'react';
import type { AdminAccount, AdminRole, ApiClient } from '../api';
import { Field, Modal } from '../components/Modal';
import { ADMIN_PASSWORD_HINT, isValidAdminPassword, isValidLoginId, ROLE_DESCRIPTIONS, ROLE_LABELS, ROLE_OPTIONS } from '../format';
import { useSubmit } from './useSubmit';

interface AdminFormModalProps {
  api: ApiClient;
  /** 없으면 새 계정 생성, 있으면 이름·역할·사용 여부 수정 */
  account?: AdminAccount;
  /** 본인 계정이면 역할·사용 여부를 바꿀 수 없다. */
  isSelf?: boolean;
  onClose: () => void;
  onDone: (message: string) => void;
}

export function AdminFormModal({ api, account, isSelf = false, onClose, onDone }: AdminFormModalProps) {
  const editing = account !== undefined;
  const [loginId, setLoginId] = useState(account?.loginId ?? '');
  const [name, setName] = useState(account?.name ?? '');
  const [role, setRole] = useState<AdminRole>(account?.role ?? 'VIEWER');
  const [isActive, setIsActive] = useState(account?.isActive ?? true);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const { submitting, error, run } = useSubmit();

  const loginIdError = !editing && loginId && !isValidLoginId(loginId) ? '영문·숫자·._- 로 4~50자' : null;
  const passwordError = password && !isValidAdminPassword(password) ? `${ADMIN_PASSWORD_HINT}로 입력해 주세요.` : null;
  const confirmError = confirm && confirm !== password ? '비밀번호와 일치하지 않습니다.' : null;

  const changed =
    editing && (name.trim() !== account.name || role !== account.role || isActive !== account.isActive);
  const valid = editing
    ? name.trim().length > 0 && changed
    : isValidLoginId(loginId) && name.trim().length > 0 && isValidAdminPassword(password) && confirm === password;

  const submit = () =>
    run(async () => {
      if (editing) {
        const body: Record<string, unknown> = {};
        if (name.trim() !== account.name) body.name = name.trim();
        if (role !== account.role) body.role = role;
        if (isActive !== account.isActive) body.isActive = isActive;
        await api.patch(`/admin/admins/${account.adminId}`, body);
        onDone(`${account.loginId} 계정 정보를 변경했습니다.`);
        return;
      }
      await api.post('/admin/admins', { loginId: loginId.trim(), name: name.trim(), role, password });
      onDone(`${loginId.trim()} 계정을 만들었습니다. 초기 비밀번호를 본인에게 따로 전달해 주세요.`);
    });

  return (
    <Modal
      title={editing ? '관리자 정보 수정' : '관리자 계정 추가'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="button" onClick={onClose}>
            취소
          </button>
          <button type="button" className="button button-primary" disabled={!valid || submitting} onClick={submit}>
            {editing ? '저장' : '추가'}
          </button>
        </>
      }
    >
      <Field label="로그인 ID" required={!editing} error={loginIdError} hint={editing ? '로그인 ID는 바꿀 수 없습니다.' : undefined}>
        <input value={loginId} disabled={editing} maxLength={50} autoComplete="off" onChange={(event) => setLoginId(event.target.value)} />
      </Field>
      <Field label="이름" required>
        <input value={name} maxLength={50} onChange={(event) => setName(event.target.value)} />
      </Field>
      <Field label="역할" required hint={isSelf ? '본인 계정의 역할은 바꿀 수 없습니다.' : ROLE_DESCRIPTIONS[role]}>
        <select value={role} disabled={isSelf} onChange={(event) => setRole(event.target.value as AdminRole)}>
          {ROLE_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {ROLE_LABELS[option]}
            </option>
          ))}
        </select>
      </Field>
      {editing ? (
        <Field
          label="사용 여부"
          hint={isSelf ? '본인 계정은 사용 중지할 수 없습니다.' : '사용 중지하면 즉시 로그아웃되고 다시 로그인할 수 없습니다.'}
        >
          <select value={isActive ? 'true' : 'false'} disabled={isSelf} onChange={(event) => setIsActive(event.target.value === 'true')}>
            <option value="true">사용</option>
            <option value="false">사용 중지</option>
          </select>
        </Field>
      ) : (
        <>
          <Field label="초기 비밀번호" required error={passwordError} hint={ADMIN_PASSWORD_HINT}>
            <input type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </Field>
          <Field label="초기 비밀번호 확인" required error={confirmError}>
            <input type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} />
          </Field>
        </>
      )}
      {error && <p className="form-error">{error}</p>}
    </Modal>
  );
}
