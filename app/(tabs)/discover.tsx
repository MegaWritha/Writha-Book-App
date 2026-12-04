import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";

type EventCategory = "book_club" | "research" | "class" | "reading";
type LearningEvent = {
  id: string;
  title: string;
  description: string;
  category: EventCategory;
  hostId: string;
  hostName: string;
  startsAt: Timestamp;
  durationMinutes: number;
  bookOrTopic: string;
  groupId?: string;
  groupName?: string;
  resourceUrl: string;
  attendees: string[];
  status: "scheduled" | "cancelled";
};

const CATEGORIES: { id: "all" | EventCategory; label: string; icon: string }[] = [
  { id: "all", label: "All", icon: "apps-outline" },
  { id: "book_club", label: "Book clubs", icon: "book-outline" },
  { id: "research", label: "Research", icon: "flask-outline" },
  { id: "class", label: "Classes", icon: "school-outline" },
  { id: "reading", label: "Reading", icon: "library-outline" },
];

const CATEGORY_LABEL: Record<EventCategory, string> = {
  book_club: "BOOK CLUB",
  research: "RESEARCH SESSION",
  class: "CLASS",
  reading: "GROUP READING",
};

const formatEventDate = (date: Date) =>
  date.toLocaleString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

const formatLocalDateTimeInput = (date: Date) => {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const defaultEventStartDate = () => {
  const initial = new Date();
  initial.setDate(initial.getDate() + 1);
  initial.setHours(18, 0, 0, 0);
  return initial;
};

export default function DiscoverScreen({ embedded = false }: { embedded?: boolean } = {}) {
  const { isDark } = useTheme();
  const THEME = getScreenTheme(isDark);
  const styles = useMemo(() => createStyles(THEME), [isDark]);
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { eventId } = useLocalSearchParams<{ eventId?: string }>();
  const user = auth.currentUser;
  const [events, setEvents] = useState<LearningEvent[]>([]);
  const [myGroups, setMyGroups] = useState<{ id: string; name: string }[]>([]);
  const [savedEventIds, setSavedEventIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeCategory, setActiveCategory] = useState<"all" | EventCategory>("all");
  const [search, setSearch] = useState("");
  const [selectedEvent, setSelectedEvent] = useState<LearningEvent | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [updatingEventId, setUpdatingEventId] = useState<string | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [datePickerMode, setDatePickerMode] = useState<"date" | "time" | "datetime">("datetime");
  const [privateAccess, setPrivateAccess] = useState<{ eventId: string; joinUrl: string } | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<EventCategory>("book_club");
  const [bookOrTopic, setBookOrTopic] = useState("");
  const [linkedGroup, setLinkedGroup] = useState<{ id: string; name: string } | null>(null);
  const [joinUrl, setJoinUrl] = useState("");
  const [resourceUrl, setResourceUrl] = useState("");
  const [startsAt, setStartsAt] = useState(defaultEventStartDate);
  const [webDateTime, setWebDateTime] = useState(() => formatLocalDateTimeInput(defaultEventStartDate()));

  useEffect(() => {
    const eventsQuery = query(
      collection(db, "learningEvents"),
      where("startsAt", ">=", Timestamp.fromMillis(Date.now() - 2 * 60 * 60 * 1000)),
      orderBy("startsAt", "asc"),
      limit(100)
    );
    return onSnapshot(
      eventsQuery,
      (snapshot) => {
        const now = Date.now();
        const next = snapshot.docs
          .map((entry) => ({ id: entry.id, ...entry.data() } as LearningEvent))
          .filter((event) => !["cancelled", "removed"].includes(event.status) && event.startsAt?.toMillis?.() >= now - 2 * 60 * 60 * 1000);
        setEvents(next);
        setLoading(false);
      },
      (error) => {
        console.error("Could not load learning events:", error);
        setLoading(false);
      }
    );
  }, []);

  useEffect(() => {
    if (!user) {
      setSavedEventIds([]);
      return;
    }
    return onSnapshot(collection(db, "users", user.uid, "library"), (snapshot) => {
      setSavedEventIds(
        snapshot.docs
          .filter((entry) => entry.data().type === "learning_event")
          .map((entry) => String(entry.data().eventId || ""))
          .filter(Boolean)
      );
    });
  }, [user?.uid]);

  useEffect(() => {
    if (!user) {
      setMyGroups([]);
      return;
    }
    return onSnapshot(
      query(collection(db, "groups"), where("members", "array-contains", user.uid), limit(50)),
      (snapshot) => setMyGroups(snapshot.docs
        .map((entry) => ({ id: entry.id, ...entry.data() }))
        .filter((group: any) => group.privacy === "public")
        .map((group: any) => ({ id: group.id, name: String(group.name || "Study group") }))),
      (error) => console.error("Could not load your public groups:", error)
    );
  }, [user?.uid]);

  useEffect(() => {
    if (!eventId || loading) return;
    const match = events.find((event) => event.id === eventId);
    if (match) setSelectedEvent(match);
  }, [eventId, events, loading]);

  useEffect(() => {
    if (!selectedEvent) return;
    const updated = events.find((event) => event.id === selectedEvent.id);
    if (updated && updated !== selectedEvent) setSelectedEvent(updated);
  }, [events, selectedEvent]);

  useEffect(() => {
    if (!selectedEvent || !user) {
      setPrivateAccess(null);
      return;
    }
    const mayJoin = selectedEvent.hostId === user.uid || selectedEvent.attendees?.includes(user.uid);
    if (!mayJoin) {
      setPrivateAccess(null);
      return;
    }
    getDoc(doc(db, "learningEvents", selectedEvent.id, "privateDetails", "meeting"))
      .then((snapshot) => {
        setPrivateAccess(snapshot.exists()
          ? { eventId: selectedEvent.id, joinUrl: String(snapshot.data().joinUrl || "") }
          : null);
      })
      .catch((error) => {
        console.error("Could not load private event details:", error);
        setPrivateAccess(null);
      });
  }, [selectedEvent?.id, selectedEvent?.hostId, selectedEvent?.attendees, user?.uid]);

  const visibleEvents = events.filter((event) => {
    const matchesCategory = activeCategory === "all" || event.category === activeCategory;
    const searchText = search.trim().toLowerCase();
    const matchesSearch =
      !searchText ||
      event.title?.toLowerCase().includes(searchText) ||
      event.bookOrTopic?.toLowerCase().includes(searchText) ||
      event.description?.toLowerCase().includes(searchText) ||
      event.hostName?.toLowerCase().includes(searchText);
    return matchesCategory && matchesSearch;
  });

  const resetCreateForm = () => {
    setEditingEventId(null);
    setTitle("");
    setDescription("");
    setCategory("book_club");
    setBookOrTopic("");
    setLinkedGroup(null);
    setJoinUrl("");
    setResourceUrl("");
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(18, 0, 0, 0);
    setStartsAt(tomorrow);
    setWebDateTime(formatLocalDateTimeInput(tomorrow));
  };

  const handleCreate = async () => {
    if (!user) {
      Alert.alert("Sign in required", "Sign in to host a learning activity.");
      return;
    }
    if (title.trim().length < 4) {
      Alert.alert("Add a title", "Give your activity a title with at least four characters.");
      return;
    }
    if (description.trim().length < 12) {
      Alert.alert("Add a description", "Describe what people will learn or discuss.");
      return;
    }
    const eventStart = Platform.OS === "web" ? new Date(webDateTime) : startsAt;
    if (Number.isNaN(eventStart.getTime()) || eventStart.getTime() <= Date.now()) {
      Alert.alert("Choose a future time", "Learning activities need to start in the future.");
      return;
    }
    if (joinUrl.trim() && !/^https?:\/\//i.test(joinUrl.trim())) {
      Alert.alert("Check the meeting link", "Use a complete link beginning with https:// or http://.");
      return;
    }
    if (resourceUrl.trim() && !/^https?:\/\//i.test(resourceUrl.trim())) {
      Alert.alert("Check the resource link", "Use a complete link beginning with https:// or http://.");
      return;
    }

    setCreating(true);
    try {
      const profile = await getDoc(doc(db, "users", user.uid));
      const profileData = profile.data() || {};
      const hostName =
        profileData.displayName ||
        [profileData.firstName, profileData.lastName].filter(Boolean).join(" ") ||
        profileData.username ||
        user.displayName ||
        "Writha host";
      const eventRef = editingEventId ? doc(db, "learningEvents", editingEventId) : doc(collection(db, "learningEvents"));
      const eventData = {
        title: title.trim(),
        description: description.trim(),
        category,
        hostId: user.uid,
        hostName,
        startsAt: Timestamp.fromDate(eventStart),
        durationMinutes: 60,
        bookOrTopic: bookOrTopic.trim(),
        ...(linkedGroup ? { groupId: linkedGroup.id, groupName: linkedGroup.name } : {}),
        resourceUrl: resourceUrl.trim(),
        updatedAt: serverTimestamp(),
      };
      if (editingEventId) {
        await updateDoc(eventRef, eventData);
        const meetingRef = doc(db, "learningEvents", eventRef.id, "privateDetails", "meeting");
        if (joinUrl.trim()) {
          await setDoc(meetingRef, {
            joinUrl: joinUrl.trim(),
            hostId: user.uid,
            updatedAt: serverTimestamp(),
          }, { merge: true });
        } else {
          await deleteDoc(meetingRef);
        }
      } else {
        const batch = writeBatch(db);
        batch.set(eventRef, {
          ...eventData,
          attendees: [user.uid],
          likedBy: [],
          likesCount: 0,
          status: "scheduled",
          visibility: "public",
          createdAt: serverTimestamp(),
        });
        if (joinUrl.trim()) batch.set(doc(db, "learningEvents", eventRef.id, "privateDetails", "meeting"), {
          joinUrl: joinUrl.trim(),
          hostId: user.uid,
          createdAt: serverTimestamp(),
        });
        await batch.commit();
        void notifyFollowers(eventRef.id, title.trim());
      }
      setShowCreate(false);
      resetCreateForm();
      setSelectedEvent(null);
      if (Platform.OS === "web") window.alert(editingEventId ? "Activity updated." : "Activity published. Your followers have been notified.");
      else Alert.alert(editingEventId ? "Activity updated" : "Activity published", editingEventId ? "Your changes are live." : "Readers can now discover and RSVP to your activity.");
    } catch (error) {
      console.error("Could not create learning event:", error);
      Alert.alert("Could not publish", "Please check your connection and try again.");
    } finally {
      setCreating(false);
    }
  };

  const notifyFollowers = async (eventId: string, eventTitle: string) => {
    if (!user) return;
    try {
      const followerDocs = await getDocs(collection(db, "users", user.uid, "followers"));
      for (let start = 0; start < followerDocs.docs.length; start += 400) {
        const followerUsers = await Promise.all(followerDocs.docs.slice(start, start + 400).map((follower) => getDoc(doc(db, "users", follower.id))));
        const batch = writeBatch(db);
        followerDocs.docs.slice(start, start + 400).forEach((follower, index) => {
          const prefs = followerUsers[index]?.data();
          if (prefs?.notifications === false || prefs?.eventNotifications === false || prefs?.followerUpdates === false) return;
          const notificationRef = doc(collection(db, "users", follower.id, "notifications"));
          batch.set(notificationRef, {
            type: "event_published",
            eventId,
            fromUserId: user.uid,
            fromUserName: user.displayName || "A reader",
            message: `${user.displayName || "A reader"} posted a new activity: ${eventTitle}`,
            read: false,
            createdAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }
    } catch (error) {
      console.error("Activity was published, but follower notifications could not be sent:", error);
    }
  };

  const startEditingEvent = (event: LearningEvent) => {
    setEditingEventId(event.id);
    setTitle(event.title || "");
    setDescription(event.description || "");
    setCategory(event.category || "book_club");
    setBookOrTopic(event.bookOrTopic || "");
    setLinkedGroup(event.groupId ? { id: event.groupId, name: event.groupName || "Group" } : null);
    setResourceUrl(event.resourceUrl || "");
    setStartsAt(event.startsAt.toDate());
    setWebDateTime(formatLocalDateTimeInput(event.startsAt.toDate()));
    setJoinUrl(privateAccess?.eventId === event.id ? privateAccess.joinUrl : "");
    setSelectedEvent(null);
    setShowCreate(true);
  };

  const deleteActivity = (event: LearningEvent) => {
    const performDelete = async () => {
      try {
        await updateDoc(doc(db, "learningEvents", event.id), {
          status: "cancelled",
          cancelledAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        const recipients = (event.attendees || []).filter((attendeeId) => attendeeId !== user?.uid);
        const recipientProfiles = await Promise.all(recipients.map((attendeeId) => getDoc(doc(db, "users", attendeeId))));
        const batch = writeBatch(db);
        recipients.forEach((attendeeId, index) => {
          const preferences = recipientProfiles[index]?.data();
          if (preferences?.notifications === false || preferences?.eventNotifications === false) return;
          const notificationRef = doc(collection(db, "users", attendeeId, "notifications"));
          batch.set(notificationRef, {
            type: "event_rsvp", eventId: event.id, fromUserId: user?.uid,
            message: `The activity “${event.title}” was cancelled by its host.`,
            read: false, createdAt: serverTimestamp(),
          });
        });
        await batch.commit();
        setSelectedEvent(null);
      } catch (error) {
        console.error("Could not remove activity:", error);
        if (Platform.OS === "web") window.alert("Could not delete this activity. Please try again.");
        else Alert.alert("Could not delete", "Please try again.");
      }
    };
    const message = `Delete “${event.title}” from Writha? People who RSVP’d will be notified.`;
    if (Platform.OS === "web") {
      if (window.confirm(message)) void performDelete();
    } else {
      Alert.alert("Delete activity?", message, [
        { text: "Keep activity", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: () => void performDelete() },
      ]);
    }
  };

  const toggleRsvp = async (event: LearningEvent) => {
    if (!user) return;
    setUpdatingEventId(event.id);
    try {
      const eventRef = doc(db, "learningEvents", event.id);
      const wasGoing = event.attendees?.includes(user.uid) || false;
      const batch = writeBatch(db);
      if (wasGoing) {
        batch.update(eventRef, { attendees: arrayRemove(user.uid), updatedAt: serverTimestamp() });
      } else {
        batch.update(eventRef, { attendees: arrayUnion(user.uid), updatedAt: serverTimestamp() });
        if (event.hostId !== user.uid) {
          const notificationRef = doc(collection(db, "users", event.hostId, "notifications"));
          batch.set(notificationRef, {
            type: "event_rsvp",
            fromId: user.uid,
            fromUserId: user.uid,
            fromUsername: user.displayName || "A reader",
            eventId: event.id,
            message: `${user.displayName || "A reader"} RSVP’d to ${event.title}.`,
            read: false,
            createdAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
      if (wasGoing) {
        setPrivateAccess(null);
      } else {
        const access = await getDoc(doc(db, "learningEvents", event.id, "privateDetails", "meeting"));
        setPrivateAccess(access.exists() ? { eventId: event.id, joinUrl: String(access.data().joinUrl || "") } : null);
      }
    } catch (error) {
      console.error("Could not update RSVP:", error);
      Alert.alert("RSVP not updated", "Please try again.");
    } finally {
      setUpdatingEventId(null);
    }
  };

  const toggleSave = async (event: LearningEvent) => {
    if (!user) return;
    setUpdatingEventId(event.id);
    try {
      const libraryRef = doc(db, "users", user.uid, "library", `learning_event_${event.id}`);
      if (savedEventIds.includes(event.id)) {
        await deleteDoc(libraryRef);
      } else {
        await setDoc(libraryRef, {
          type: "learning_event",
          eventId: event.id,
          title: event.title,
          eventCategory: event.category,
          bookOrTopic: event.bookOrTopic || "",
          hostName: event.hostName,
          startsAt: event.startsAt,
          resourceUrl: event.resourceUrl || "",
          saved: true,
          lastRead: serverTimestamp(),
          addedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      console.error("Could not save activity:", error);
      Alert.alert("Could not save", "Please try again.");
    } finally {
      setUpdatingEventId(null);
    }
  };

  const openExternalLink = async (url: string) => {
    if (!url) return;
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert("Could not open link", "Check the link and try again.");
    }
  };

  const renderEvent = ({ item }: { item: LearningEvent }) => {
    const attendeeCount = item.attendees?.length || 0;
    const isGoing = !!user && item.attendees?.includes(user.uid);
    const isSaved = savedEventIds.includes(item.id);
    return (
      <View style={styles.eventCard}>
        <TouchableOpacity onPress={() => setSelectedEvent(item)} activeOpacity={0.85}>
        <View style={styles.eventCardTop}>
          <View style={styles.categoryTag}>
            <Text style={styles.categoryTagText}>{CATEGORY_LABEL[item.category] || "LEARNING"}</Text>
          </View>
          {item.hostId === user?.uid && <Text style={styles.hostTag}>YOUR EVENT</Text>}
        </View>
        <Text style={styles.eventTitle} numberOfLines={2}>{item.title}</Text>
        <Text style={styles.eventDescription} numberOfLines={3}>{item.description}</Text>
        <View style={styles.eventMetaRow}>
          <Ionicons name="calendar-outline" size={15} color={THEME.accent} />
          <Text style={styles.eventMetaText}>{formatEventDate(item.startsAt.toDate())}</Text>
        </View>
        <View style={styles.eventMetaRow}>
          <Ionicons name="person-outline" size={15} color={THEME.purple} />
          <Text style={styles.eventMetaText}>Hosted by {item.hostName || "Writha reader"}</Text>
        </View>
        {!!item.bookOrTopic && (
          <View style={styles.topicPill}>
            <Ionicons name="bookmark-outline" size={13} color={THEME.purple} />
            <Text style={styles.topicText} numberOfLines={1}>{item.bookOrTopic}</Text>
          </View>
        )}
        {!!item.groupName && (
          <View style={styles.topicPill}>
            <Ionicons name="people-outline" size={13} color={THEME.purple} />
            <Text style={styles.topicText} numberOfLines={1}>{item.groupName}</Text>
          </View>
        )}
        </TouchableOpacity>
        <View style={styles.eventFooter}>
          <Text style={styles.attendeeCount}>{attendeeCount} going</Text>
          <View style={styles.eventFooterActions}>
            <TouchableOpacity
              style={styles.saveIconButton}
              onPress={() => void toggleSave(item)}
              accessibilityRole="button"
              accessibilityLabel={isSaved ? "Remove from Library" : "Save to Library"}
            >
              <Ionicons name={isSaved ? "bookmark" : "bookmark-outline"} size={17} color={THEME.accent} />
            </TouchableOpacity>
            <TouchableOpacity style={[styles.rsvpButton, isGoing && styles.rsvpButtonActive]} onPress={() => setSelectedEvent(item)}>
              <Text style={[styles.rsvpButtonText, isGoing && styles.rsvpButtonTextActive]}>
                {isGoing ? "Going" : "Details"}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    );
  };

  const datePicker = showDatePicker ? (
    <DateTimePicker
      value={startsAt}
      mode="datetime"
      display={Platform.OS === "ios" ? "spinner" : "default"}
      onChange={(event, date) => {
        if (event.type === "dismissed") setShowDatePicker(false);
        else if (date) {
          setStartsAt(date);
          if (Platform.OS !== "ios") setShowDatePicker(false);
        }
      }}
    />
  ) : null;

  return (
    <View style={[styles.screen, !embedded && { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <View>
          <Text style={styles.kicker}>WRITHA · LEARN TOGETHER</Text>
          <Text style={styles.heading}>Discover</Text>
        </View>
        <TouchableOpacity style={styles.hostButton} onPress={() => setShowCreate(true)} accessibilityRole="button">
          <Ionicons name="add" size={18} color={THEME.accentText} />
          <Text style={styles.hostButtonText}>Host</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.introCard}>
        <View style={styles.introIcon}><Ionicons name="sparkles-outline" size={20} color={THEME.accent} /></View>
        <View style={styles.introCopy}>
          <Text style={styles.introTitle}>A place to learn together</Text>
          <Text style={styles.introText}>Join a book club, study research, or learn from a class.</Text>
        </View>
      </View>

      <View style={styles.searchBox}>
        <Ionicons name="search-outline" size={17} color={THEME.textMuted} />
        <TextInput
          style={styles.searchInput}
          value={search}
          onChangeText={setSearch}
          placeholder="Search topics, books or hosts"
          placeholderTextColor={THEME.textMuted}
          autoCapitalize="none"
        />
        {!!search && <TouchableOpacity onPress={() => setSearch("")}><Ionicons name="close-circle" size={17} color={THEME.textMuted} /></TouchableOpacity>}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
        {CATEGORIES.map((filter) => (
          <TouchableOpacity
            key={filter.id}
            style={[styles.filterButton, activeCategory === filter.id && styles.filterButtonActive]}
            onPress={() => setActiveCategory(filter.id)}
          >
            <Ionicons name={filter.icon as any} size={15} color={activeCategory === filter.id ? THEME.accentText : THEME.textMuted} />
            <Text style={[styles.filterText, activeCategory === filter.id && styles.filterTextActive]}>{filter.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {loading ? (
        <View style={styles.loading}><ActivityIndicator color={THEME.accent} size="large" /></View>
      ) : visibleEvents.length === 0 ? (
        <ScrollView contentContainerStyle={styles.emptyWrap}>
          <View style={styles.emptyIcon}><Ionicons name="calendar-outline" size={32} color={THEME.purple} /></View>
          <Text style={styles.emptyTitle}>Nothing scheduled yet</Text>
          <Text style={styles.emptyText}>Host the first book club, class, or research session for your community.</Text>
          <TouchableOpacity style={styles.hostButton} onPress={() => setShowCreate(true)}>
            <Ionicons name="add" size={18} color={THEME.accentText} />
            <Text style={styles.hostButtonText}>Host an activity</Text>
          </TouchableOpacity>
        </ScrollView>
      ) : (
        <FlatList
          data={visibleEvents}
          keyExtractor={(item) => item.id}
          renderItem={renderEvent}
          contentContainerStyle={styles.eventList}
          showsVerticalScrollIndicator={false}
        />
      )}

      <Modal visible={!!selectedEvent} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setSelectedEvent(null)}>
        {selectedEvent && (
          <View style={[styles.modalScreen, { paddingTop: insets.top }]}>
            <View style={styles.modalHeader}>
              <TouchableOpacity style={styles.iconButton} onPress={() => setSelectedEvent(null)}>
                <Ionicons name="close" size={21} color={THEME.text} />
              </TouchableOpacity>
              <Text style={styles.modalHeaderTitle}>Activity details</Text>
              <View style={{ width: 40 }} />
            </View>
            <ScrollView contentContainerStyle={styles.detailBody}>
              <View style={styles.categoryTag}><Text style={styles.categoryTagText}>{CATEGORY_LABEL[selectedEvent.category] || "LEARNING"}</Text></View>
              <Text style={styles.detailTitle}>{selectedEvent.title}</Text>
              <Text style={styles.detailHost}>Hosted by {selectedEvent.hostName}</Text>
              <View style={styles.detailInfoRow}><Ionicons name="calendar-outline" size={18} color={THEME.accent} /><Text style={styles.detailInfoText}>{formatEventDate(selectedEvent.startsAt.toDate())}</Text></View>
              <View style={styles.detailInfoRow}><Ionicons name="time-outline" size={18} color={THEME.accent} /><Text style={styles.detailInfoText}>{selectedEvent.durationMinutes || 60} minutes</Text></View>
              {!!selectedEvent.bookOrTopic && (
                <View style={styles.linkedTopic}>
                  <Text style={styles.smallLabel}>BOOK OR TOPIC</Text>
                  <Text style={styles.linkedTopicText}>{selectedEvent.bookOrTopic}</Text>
                </View>
              )}
              {!!selectedEvent.groupName && (
                <TouchableOpacity
                  style={styles.groupSpaceLink}
                  onPress={() => router.push(`/group/${selectedEvent.groupId}` as any)}
                >
                  <Ionicons name="people-outline" size={17} color={THEME.purple} />
                  <View style={styles.groupSpaceCopy}>
                    <Text style={styles.groupSpaceTitle}>{selectedEvent.groupName}</Text>
                    <Text style={styles.groupSpaceSubtitle}>Open its discussion space</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={17} color={THEME.textMuted} />
                </TouchableOpacity>
              )}
              <Text style={styles.smallLabel}>ABOUT THIS ACTIVITY</Text>
              <Text style={styles.detailDescription}>{selectedEvent.description}</Text>
              <Text style={styles.detailAttendees}>{selectedEvent.attendees?.length || 0} people going</Text>
              {selectedEvent.hostId === user?.uid && (
                <View style={styles.hostNote}>
                  <Ionicons name="information-circle-outline" size={18} color={THEME.purple} />
                  <Text style={styles.hostNoteText}>Your activity is listed in Discover for the Writha community.</Text>
                </View>
              )}
            </ScrollView>
            <View style={styles.detailActions}>
              {selectedEvent.hostId === user?.uid ? (
                <>
                  <TouchableOpacity style={styles.primaryAction} onPress={() => startEditingEvent(selectedEvent)}>
                    <Ionicons name="pencil-outline" size={17} color={THEME.accentText} />
                    <Text style={styles.primaryActionText}>Edit activity</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.deleteEventAction} onPress={() => deleteActivity(selectedEvent)}>
                    <Ionicons name="trash-outline" size={17} color={THEME.red} />
                    <Text style={styles.deleteEventActionText}>Delete activity</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <TouchableOpacity style={styles.secondaryAction} onPress={() => void toggleSave(selectedEvent)}>
                    <Ionicons name={savedEventIds.includes(selectedEvent.id) ? "bookmark" : "bookmark-outline"} size={18} color={THEME.purple} />
                    <Text style={styles.secondaryActionText}>{savedEventIds.includes(selectedEvent.id) ? "Saved" : "Save to Library"}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.primaryAction} onPress={() => void toggleRsvp(selectedEvent)} disabled={updatingEventId === selectedEvent.id}>
                    {updatingEventId === selectedEvent.id ? <ActivityIndicator color={THEME.accentText} /> : <Text style={styles.primaryActionText}>{selectedEvent.attendees?.includes(user?.uid || "") ? "Cancel RSVP" : "I’m going"}</Text>}
                  </TouchableOpacity>
                </>
              )}
              {!!privateAccess?.joinUrl && privateAccess.eventId === selectedEvent.id && (selectedEvent.hostId === user?.uid || selectedEvent.attendees?.includes(user?.uid || "")) && (
                <TouchableOpacity style={styles.joinLink} onPress={() => void openExternalLink(privateAccess.joinUrl)}>
                  <Ionicons name="videocam-outline" size={17} color={THEME.purple} />
                  <Text style={styles.joinLinkText}>Open host’s online room</Text>
                </TouchableOpacity>
              )}
              {!!selectedEvent.resourceUrl && (
                <TouchableOpacity style={styles.joinLink} onPress={() => void openExternalLink(selectedEvent.resourceUrl)}>
                  <Ionicons name="document-text-outline" size={17} color={THEME.purple} />
                  <Text style={styles.joinLinkText}>Open shared resource</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        )}
      </Modal>

      <Modal visible={showCreate} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowCreate(false)}>
        <View style={[styles.modalScreen, { paddingTop: insets.top }]}>
          <View style={styles.modalHeader}>
            <TouchableOpacity style={styles.iconButton} onPress={() => setShowCreate(false)}><Ionicons name="close" size={21} color={THEME.text} /></TouchableOpacity>
            <Text style={styles.modalHeaderTitle}>{editingEventId ? "Edit activity" : "Host an activity"}</Text>
            <View style={{ width: 40 }} />
          </View>
          <ScrollView contentContainerStyle={styles.formBody} keyboardShouldPersistTaps="handled">
            <Text style={styles.formIntro}>Bring readers together around a book, a question, or a subject you can teach.</Text>
            <Text style={styles.formLabel}>ACTIVITY TYPE</Text>
            <View style={styles.categoryChoices}>
              {CATEGORIES.filter((entry) => entry.id !== "all").map((entry) => (
                <TouchableOpacity key={entry.id} style={[styles.categoryChoice, category === entry.id && styles.categoryChoiceActive]} onPress={() => setCategory(entry.id as EventCategory)}>
                  <Text style={[styles.categoryChoiceText, category === entry.id && styles.categoryChoiceTextActive]}>{entry.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={styles.formLabel}>TITLE</Text>
            <TextInput style={styles.formInput} value={title} onChangeText={setTitle} placeholder="e.g. The Writha weekend book club" placeholderTextColor={THEME.textMuted} maxLength={100} />
            <Text style={styles.formLabel}>WHAT WILL PEOPLE DO?</Text>
            <TextInput style={[styles.formInput, styles.multilineInput]} value={description} onChangeText={setDescription} placeholder="Share the reading plan, questions, or learning goals." placeholderTextColor={THEME.textMuted} multiline maxLength={1200} />
            <Text style={styles.formLabel}>BOOK OR RESEARCH TOPIC</Text>
            <TextInput style={styles.formInput} value={bookOrTopic} onChangeText={setBookOrTopic} placeholder="A book title, author, or topic" placeholderTextColor={THEME.textMuted} maxLength={140} />
            {myGroups.length > 0 && (
              <>
                <Text style={styles.formLabel}>RELATED GROUP SPACE (OPTIONAL)</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.groupChoices}>
                  <TouchableOpacity style={[styles.categoryChoice, !linkedGroup && styles.categoryChoiceActive]} onPress={() => setLinkedGroup(null)}>
                    <Text style={[styles.categoryChoiceText, !linkedGroup && styles.categoryChoiceTextActive]}>No group</Text>
                  </TouchableOpacity>
                  {myGroups.map((group) => (
                    <TouchableOpacity key={group.id} style={[styles.categoryChoice, linkedGroup?.id === group.id && styles.categoryChoiceActive]} onPress={() => setLinkedGroup(group)}>
                      <Text style={[styles.categoryChoiceText, linkedGroup?.id === group.id && styles.categoryChoiceTextActive]}>{group.name}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </>
            )}
            <Text style={styles.formLabel}>STARTS</Text>
            {Platform.OS === "web" ? (
              <TextInput style={styles.formInput} value={webDateTime} onChangeText={setWebDateTime} placeholder="YYYY-MM-DDTHH:mm" placeholderTextColor={THEME.textMuted} />
            ) : (
              <>
                <View style={styles.dateButtons}>
                  <TouchableOpacity style={styles.dateButton} onPress={() => { setDatePickerMode(Platform.OS === "ios" ? "datetime" : "date"); setShowDatePicker(true); }}>
                    <Ionicons name="calendar-outline" size={18} color={THEME.accent} />
                    <Text style={styles.dateButtonText}>{startsAt.toLocaleDateString()}</Text>
                    <Ionicons name="chevron-down" size={16} color={THEME.textMuted} />
                  </TouchableOpacity>
                  {Platform.OS !== "ios" && (
                    <TouchableOpacity style={styles.dateButton} onPress={() => { setDatePickerMode("time"); setShowDatePicker(true); }}>
                      <Ionicons name="time-outline" size={18} color={THEME.accent} />
                      <Text style={styles.dateButtonText}>{startsAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</Text>
                      <Ionicons name="chevron-down" size={16} color={THEME.textMuted} />
                    </TouchableOpacity>
                  )}
                </View>
                {datePicker}
              </>
            )}
            {Platform.OS === "web" && <Text style={styles.helperText}>Enter the date and time in your local timezone.</Text>}
            <Text style={styles.formLabel}>ONLINE MEETING LINK</Text>
            <TextInput style={styles.formInput} value={joinUrl} onChangeText={setJoinUrl} placeholder="Optional Zoom, Meet, or Teams link" placeholderTextColor={THEME.textMuted} autoCapitalize="none" keyboardType="url" />
            <Text style={styles.formLabel}>RESOURCE LINK</Text>
            <TextInput style={styles.formInput} value={resourceUrl} onChangeText={setResourceUrl} placeholder="Optional reading or research material" placeholderTextColor={THEME.textMuted} autoCapitalize="none" keyboardType="url" />
            <View style={styles.publicNote}>
              <Ionicons name="globe-outline" size={17} color={THEME.purple} />
              <Text style={styles.publicNoteText}>This activity will be visible to signed-in Writha readers. Only people who RSVP can see the meeting link.</Text>
            </View>
            <TouchableOpacity style={[styles.publishEventButton, creating && { opacity: 0.7 }]} onPress={() => void handleCreate()} disabled={creating}>
              {creating ? <ActivityIndicator color={THEME.accentText} /> : <><Ionicons name={editingEventId ? "save-outline" : "calendar"} size={18} color={THEME.accentText} /><Text style={styles.publishEventButtonText}>{editingEventId ? "Save changes" : "Publish activity"}</Text></>}
            </TouchableOpacity>
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const createStyles = (THEME: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: THEME.bg },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 20, paddingVertical: 16 },
  kicker: { color: THEME.purple, fontSize: 9, fontWeight: "900", letterSpacing: 2 },
  heading: { color: THEME.text, fontSize: 28, fontWeight: "900", marginTop: 3 },
  hostButton: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: THEME.accent, paddingHorizontal: 15, paddingVertical: 11, borderRadius: 13 },
  hostButtonText: { color: THEME.accentText, fontSize: 12, fontWeight: "900" },
  introCard: { flexDirection: "row", gap: 12, alignItems: "center", marginHorizontal: 16, marginBottom: 14, borderRadius: 18, backgroundColor: THEME.ui, borderWidth: 1, borderColor: THEME.border, padding: 15 },
  introIcon: { width: 42, height: 42, borderRadius: 14, backgroundColor: THEME.accentDim, alignItems: "center", justifyContent: "center" },
  introCopy: { flex: 1 },
  introTitle: { color: THEME.text, fontSize: 14, fontWeight: "800" },
  introText: { color: THEME.textMuted, fontSize: 11, lineHeight: 16, marginTop: 3 },
  searchBox: { flexDirection: "row", alignItems: "center", gap: 9, backgroundColor: THEME.ui, marginHorizontal: 16, borderRadius: 13, borderWidth: 1, borderColor: THEME.border, paddingHorizontal: 13, height: 44 },
  searchInput: { flex: 1, color: THEME.text, fontSize: 13 },
  filters: { paddingHorizontal: 16, gap: 8, paddingVertical: 13 },
  filterButton: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: THEME.ui, borderWidth: 1, borderColor: THEME.border, borderRadius: 20, paddingHorizontal: 13, paddingVertical: 8 },
  filterButtonActive: { backgroundColor: THEME.accent, borderColor: THEME.accent },
  filterText: { color: THEME.textMuted, fontSize: 11, fontWeight: "700" },
  filterTextActive: { color: THEME.accentText, fontWeight: "900" },
  eventList: { paddingHorizontal: 16, paddingBottom: 100 },
  eventCard: { backgroundColor: THEME.ui, borderRadius: 20, borderWidth: 1, borderColor: THEME.border, padding: 16, marginBottom: 12 },
  eventCardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  categoryTag: { alignSelf: "flex-start", backgroundColor: THEME.purpleDim, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 8 },
  categoryTagText: { color: THEME.purple, fontSize: 9, fontWeight: "900", letterSpacing: 0.6 },
  hostTag: { color: THEME.accent, fontSize: 9, fontWeight: "900" },
  eventTitle: { color: THEME.text, fontSize: 17, lineHeight: 22, fontWeight: "900", marginTop: 12 },
  eventDescription: { color: THEME.textMuted, fontSize: 12, lineHeight: 18, marginTop: 6 },
  eventMetaRow: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 11 },
  eventMetaText: { color: THEME.text, fontSize: 11, fontWeight: "600" },
  topicPill: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", maxWidth: "100%", backgroundColor: THEME.ui2, paddingHorizontal: 9, paddingVertical: 6, borderRadius: 10, marginTop: 11 },
  topicText: { color: THEME.text, fontSize: 10, fontWeight: "700" },
  eventFooter: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: THEME.border },
  attendeeCount: { color: THEME.textMuted, fontSize: 11, fontWeight: "700" },
  eventFooterActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  saveIconButton: { padding: 7, borderRadius: 10, backgroundColor: THEME.ui2 },
  rsvpButton: { borderWidth: 1, borderColor: THEME.accent, borderRadius: 10, paddingHorizontal: 13, paddingVertical: 7 },
  rsvpButtonActive: { backgroundColor: THEME.accent },
  rsvpButtonText: { color: THEME.accent, fontSize: 11, fontWeight: "800" },
  rsvpButtonTextActive: { color: THEME.accentText },
  loading: { flex: 1, alignItems: "center", justifyContent: "center" },
  emptyWrap: { alignItems: "center", paddingHorizontal: 36, paddingTop: 55, paddingBottom: 100 },
  emptyIcon: { width: 68, height: 68, borderRadius: 22, backgroundColor: THEME.purpleDim, alignItems: "center", justifyContent: "center", marginBottom: 16 },
  emptyTitle: { color: THEME.text, fontSize: 19, fontWeight: "900", textAlign: "center" },
  emptyText: { color: THEME.textMuted, fontSize: 13, lineHeight: 20, textAlign: "center", marginTop: 7, marginBottom: 18 },
  modalScreen: { flex: 1, backgroundColor: THEME.bg },
  modalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 18, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: THEME.border },
  iconButton: { width: 40, height: 40, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: THEME.ui },
  modalHeaderTitle: { color: THEME.text, fontSize: 16, fontWeight: "900" },
  detailBody: { padding: 20, paddingBottom: 25 },
  detailTitle: { color: THEME.text, fontSize: 25, lineHeight: 31, fontWeight: "900", marginTop: 14 },
  detailHost: { color: THEME.textMuted, fontSize: 13, marginTop: 7, marginBottom: 18 },
  detailInfoRow: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 12 },
  detailInfoText: { color: THEME.text, fontSize: 13, fontWeight: "700" },
  smallLabel: { color: THEME.purple, fontSize: 10, fontWeight: "900", letterSpacing: 1, marginTop: 16 },
  linkedTopic: { borderRadius: 14, backgroundColor: THEME.ui, borderWidth: 1, borderColor: THEME.border, padding: 13, marginTop: 7 },
  linkedTopicText: { color: THEME.text, fontSize: 14, fontWeight: "800", marginTop: 5 },
  groupSpaceLink: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: THEME.ui, borderWidth: 1, borderColor: THEME.border, padding: 12, borderRadius: 13, marginTop: 16 },
  groupSpaceCopy: { flex: 1 },
  groupSpaceTitle: { color: THEME.text, fontSize: 12, fontWeight: "800" },
  groupSpaceSubtitle: { color: THEME.textMuted, fontSize: 10, marginTop: 3 },
  detailDescription: { color: THEME.text, fontSize: 14, lineHeight: 23, marginTop: 8 },
  detailAttendees: { color: THEME.textMuted, fontSize: 12, marginTop: 18 },
  hostNote: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: THEME.purpleDim, padding: 12, borderRadius: 13, marginTop: 18 },
  hostNoteText: { color: THEME.text, fontSize: 12, flex: 1, lineHeight: 17 },
  detailActions: { borderTopWidth: 1, borderTopColor: THEME.border, padding: 16, gap: 9, paddingBottom: 22 },
  primaryAction: { alignItems: "center", justifyContent: "center", minHeight: 46, borderRadius: 13, backgroundColor: THEME.accent, paddingHorizontal: 16 },
  primaryActionText: { color: THEME.accentText, fontWeight: "900", fontSize: 13 },
  deleteEventAction: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 42, borderRadius: 13, backgroundColor: THEME.red + "18" },
  deleteEventActionText: { color: THEME.red, fontWeight: "800", fontSize: 12 },
  secondaryAction: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 42, borderRadius: 13, backgroundColor: THEME.purpleDim },
  secondaryActionText: { color: THEME.purple, fontWeight: "800", fontSize: 12 },
  joinLink: { flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 7, padding: 10 },
  joinLinkText: { color: THEME.purple, fontSize: 12, fontWeight: "800" },
  formBody: { padding: 20, paddingBottom: 40 },
  formIntro: { color: THEME.textMuted, fontSize: 13, lineHeight: 19, marginBottom: 20 },
  formLabel: { color: THEME.purple, fontSize: 10, fontWeight: "900", letterSpacing: 1, marginTop: 16, marginBottom: 8 },
  formInput: { minHeight: 46, borderRadius: 13, borderWidth: 1, borderColor: THEME.border, backgroundColor: THEME.ui, paddingHorizontal: 13, color: THEME.text, fontSize: 13 },
  multilineInput: { minHeight: 100, paddingTop: 12, textAlignVertical: "top" },
  categoryChoices: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  groupChoices: { flexDirection: "row", gap: 8 },
  categoryChoice: { paddingHorizontal: 11, paddingVertical: 8, borderRadius: 11, backgroundColor: THEME.ui, borderWidth: 1, borderColor: THEME.border },
  categoryChoiceActive: { backgroundColor: THEME.accent, borderColor: THEME.accent },
  categoryChoiceText: { color: THEME.textMuted, fontSize: 10, fontWeight: "700" },
  categoryChoiceTextActive: { color: THEME.accentText, fontWeight: "900" },
  dateButtons: { flexDirection: "row", gap: 8 },
  dateButton: { flex: 1, minHeight: 46, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 13, borderWidth: 1, borderColor: THEME.border, backgroundColor: THEME.ui, paddingHorizontal: 13 },
  dateButtonText: { flex: 1, color: THEME.text, fontSize: 13, fontWeight: "700" },
  helperText: { color: THEME.textMuted, fontSize: 10, marginTop: 6 },
  publicNote: { flexDirection: "row", alignItems: "flex-start", gap: 9, backgroundColor: THEME.purpleDim, padding: 12, borderRadius: 13, marginTop: 18 },
  publicNoteText: { flex: 1, color: THEME.text, fontSize: 11, lineHeight: 16 },
  publishEventButton: { flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 8, backgroundColor: THEME.accent, minHeight: 48, borderRadius: 14, marginTop: 20 },
  publishEventButtonText: { color: THEME.accentText, fontSize: 13, fontWeight: "900" },
});
