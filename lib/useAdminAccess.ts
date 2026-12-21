import { useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { useRouter } from "expo-router";
import { auth, db } from "@/lib/firebase";

export type AdminAccessState = "checking" | "allowed" | "denied" | "error";

export function useAdminAccess(): AdminAccessState {
  const router = useRouter();
  const [state, setState] = useState<AdminAccessState>("checking");

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        if (active) setState("denied");
        router.replace("/login" as any);
        return;
      }
      try {
        const profile = await getDoc(doc(db, "users", user.uid));
        const allowed = profile.exists() && profile.data().isAdmin === true;
        if (active) setState(allowed ? "allowed" : "denied");
        if (!allowed) router.replace("/(tabs)" as any);
      } catch {
        if (active) setState("error");
      }
    });
    return () => { active = false; unsubscribe(); };
  }, [router]);

  return state;
}
