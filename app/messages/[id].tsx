import { Redirect, useLocalSearchParams } from "expo-router";

/** Keep old message links on the single supported chat implementation. */
export default function LegacyMessageRedirect() {
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const userId = Array.isArray(id) ? id[0] : id;

  if (!userId) return <Redirect href="/(tabs)/friends" />;
  return <Redirect href={{ pathname: "/chat/[id]", params: { id: userId } }} />;
}
