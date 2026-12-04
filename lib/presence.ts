import { db, auth } from "./firebase";
import { doc, setDoc, updateDoc, serverTimestamp } from "firebase/firestore";
import { AppState, AppStateStatus } from "react-native";

export const initPresence = () => {
  const userId = auth.currentUser?.uid;
  if (!userId) return;

  const userRef = doc(db, "users", userId);
  const publicProfileRef = doc(db, "publicProfiles", userId);

  const setPresence = async (isOnline: boolean) => {
    const lastSeen = serverTimestamp();
    await updateDoc(userRef, { isOnline, lastSeen });
    await setDoc(publicProfileRef, { uid: userId, isOnline, updatedAt: lastSeen }, { merge: true });
  };

  const handleAppStateChange = async (nextAppState: AppStateStatus) => {
    await setPresence(nextAppState === "active");
  };

  void setPresence(true);
  const subscription = AppState.addEventListener("change", handleAppStateChange);

  return () => {
    subscription.remove();
    void setPresence(false);
  };
};
