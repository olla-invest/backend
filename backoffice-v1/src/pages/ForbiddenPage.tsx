/** 메뉴는 숨기지만 주소로 직접 들어온 경우를 위한 안내 (서버도 403 으로 막는다). */
export function ForbiddenPage({ title }: { title: string }) {
  return (
    <div className="page">
      <h1 className="page-title">{title}</h1>
      <section className="placeholder-card">
        <p>최고 관리자만 이용할 수 있는 메뉴입니다.</p>
      </section>
    </div>
  );
}
