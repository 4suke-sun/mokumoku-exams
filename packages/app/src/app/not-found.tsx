import { EmptyState } from "@/components/empty-state.tsx";

export default function NotFound() {
  return (
    <EmptyState
      headingLevel={1}
      title="ページが見つかりません"
      description="アドレスが間違っているか、ページが移動したようです。トップから探してください。"
      action={{ label: "トップへ戻る", href: "/" }}
    />
  );
}
