import { Redirect, useLocalSearchParams } from "expo-router";

/** Keep old deep links pointed at the single, chapter-aware Writing Studio. */
export default function LegacyWriterRoute() {
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;

  if (!id || id === "new") return <Redirect href="/drafts" />;

  return <Redirect href={{ pathname: "/write", params: { id } } as any} />;
}
